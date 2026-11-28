-- Atlas: alteração atômica de status patrimonial em lote.
-- Aplicar após validação em ambiente de teste. Não modifica registros ao instalar.
begin;
create or replace function public.atlas_alterar_status_patrimonio_lote(
  p_ids bigint[], p_obra_id bigint, p_status_anterior text, p_status_novo text, p_observacao text
) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_usuario public.usuarios_sistema%rowtype;
  v_permissoes text[];
  v_total integer;
  v_validos integer;
  v_alterados integer;
  v_historicos integer;
begin
  if auth.uid() is null then raise exception 'Sessão autenticada obrigatória.'; end if;
  select * into strict v_usuario from public.usuarios_sistema
   where auth_user_id=auth.uid() and ativo is true;
  v_permissoes := pg_catalog.regexp_split_to_array(pg_catalog.upper(pg_catalog.btrim(coalesce(v_usuario.permissoes,''))), '\s*,\s*');
  if not (v_usuario.owner_sistema is true
    or coalesce(v_permissoes && array['PATRIMONIO_MOVIMENTAR','ALTERAR_STATUS','MOVIMENTAR_PATRIMONIO'],false)
    or (pg_catalog.upper(coalesce(v_usuario.perfil,'')) in ('MASTER','ADMIN') and coalesce(pg_catalog.btrim(v_usuario.permissoes),'')=''))
  then raise exception 'Sem permissão para movimentar patrimônio.'; end if;
  if p_obra_id is null or not coalesce(public.atlas_tem_acesso_obra(p_obra_id),false)
  then raise exception 'Sem acesso à obra informada.'; end if;
  v_total := coalesce(pg_catalog.cardinality(p_ids),0);
  if v_total not between 1 and 1000 or pg_catalog.array_position(p_ids,null) is not null
    or (select count(distinct x) from pg_catalog.unnest(p_ids) x)<>v_total
  then raise exception 'Seleção inválida: informe de 1 a 1.000 IDs únicos.'; end if;
  if p_status_anterior is null or p_status_novo is null
    or p_status_anterior not in ('ESTOQUE','EM_USO') or p_status_novo not in ('ESTOQUE','EM_USO')
    or p_status_novo=p_status_anterior
  then raise exception 'Transição de status não permitida.'; end if;
  if pg_catalog.length(pg_catalog.btrim(coalesce(p_observacao,''))) not between 5 and 500
  then raise exception 'Informe uma justificativa de 5 a 500 caracteres.'; end if;

  -- Bloqueia os registros em ordem determinística e revalida o estado atual.
  perform p.id from public.patrimonio p where p.id=any(p_ids) order by p.id for update;
  select count(*) into v_validos from public.patrimonio p
   where p.id=any(p_ids) and p.obra_id=p_obra_id and p.ativo is true and p.status=p_status_anterior;
  if v_validos<>v_total then raise exception 'A seleção mudou ou contém patrimônio não permitido. Atualize a lista.'; end if;

  -- Qualquer remessa/pedido/manutenção não encerrado bloqueia todo o lote.
  if exists (
    select 1 from public.itens_retirada i join public.pedidos_retirada r on r.id=i.pedido_id
    where i.patrimonio_id=any(p_ids) and coalesce(i.status,'') not in ('CANCELADO','CANCELADA')
      and coalesce(r.status,'') not in ('CANCELADO','CANCELADA','NEGADO','RECUSADO','ENTREGUE','RECEBIDO','RECEBIDO_COM_DIVERGENCIA')
  ) or exists (
    select 1 from public.atlas_patrimonio_remessa_itens i join public.atlas_patrimonio_remessas r on r.id=i.remessa_id
    where i.patrimonio_id=any(p_ids) and coalesce(r.status,'') not in ('CANCELADA','CANCELADO','RECEBIDA','RECEBIDA_DIVERGENCIA')
  ) or exists (
    select 1 from public.manutencoes_patrimonio m where m.patrimonio_id=any(p_ids)
      and coalesce(m.status,'') not in ('FECHADA','FINALIZADA','CANCELADA','CANCELADO','CONCLUIDA','CONCLUIDO','ENCERRADA','ENCERRADO','FINALIZADO','RECEBIDO')
  ) then raise exception 'O lote contém patrimônio vinculado a transferência, expedição ou manutenção em aberto.'; end if;

  with alterados as (
    update public.patrimonio p set status=p_status_novo
    where p.id=any(p_ids) and p.obra_id=p_obra_id and p.ativo is true and p.status=p_status_anterior
    returning p.id,p.empresa_id,p.obra_id
  ), historicos as (
    insert into public.movimentacoes(patrimonio_id,empresa_id,obra_origem_id,obra_destino_id,tipo,status_anterior,status_novo,observacao,usuario,data_movimentacao)
    select a.id,a.empresa_id,a.obra_id,a.obra_id,'ALTERACAO_STATUS',p_status_anterior,p_status_novo,
      '[LOTE] '||pg_catalog.btrim(p_observacao),coalesce(v_usuario.nome,v_usuario.usuario,'Usuário')||' (ID '||v_usuario.id||')',
      pg_catalog.timezone('America/Cuiaba',pg_catalog.now())
    from alterados a returning id
  )
  select (select count(*) from alterados),(select count(*) from historicos) into v_alterados,v_historicos;
  if v_alterados<>v_total or v_historicos<>v_total then raise exception 'Alteração incompleta. Operação revertida.'; end if;
  return v_alterados;
end;
$$;
revoke all on function public.atlas_alterar_status_patrimonio_lote(bigint[],bigint,text,text,text) from public,anon,authenticated;
grant execute on function public.atlas_alterar_status_patrimonio_lote(bigint[],bigint,text,text,text) to authenticated;
commit;
