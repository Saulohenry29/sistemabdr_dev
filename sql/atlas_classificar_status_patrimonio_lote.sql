-- Atlas: classificação manual em lote, sem criar remessa ou ordem de manutenção.
-- Mantém auditoria, acesso por obra e proteção de processos abertos.
begin;
create or replace function public.atlas_classificar_status_patrimonio_lote(
  p_itens jsonb, p_obra_id bigint, p_status_novo text, p_observacao text
) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  v_usuario public.usuarios_sistema%rowtype;
  v_permissoes text[];
  p_ids bigint[];
  v_total integer;
  v_mudancas integer;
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
  if p_itens is null or pg_catalog.jsonb_typeof(p_itens)<>'array' then raise exception 'Seleção inválida.'; end if;
  v_total:=pg_catalog.jsonb_array_length(p_itens);
  if v_total not between 1 and 1000 then raise exception 'Selecione de 1 a 1.000 patrimônios.'; end if;
  select pg_catalog.array_agg(i.id) into p_ids from pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text);
  if pg_catalog.array_position(p_ids,null) is not null
     or (select count(distinct x) from pg_catalog.unnest(p_ids) x)<>v_total
     or exists(select 1 from pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) where i.status is null or i.status not in ('ESTOQUE','EM_USO','MANUTENCAO'))
     or p_status_novo is null or p_status_novo not in ('ESTOQUE','EM_USO','MANUTENCAO')
  then raise exception 'Seleção ou status inválido.'; end if;
  select count(*) into v_mudancas from pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) where i.status<>p_status_novo;
  if v_mudancas=0 then raise exception 'Todos os itens já estão no status escolhido.'; end if;
  if pg_catalog.length(pg_catalog.btrim(coalesce(p_observacao,''))) not between 5 and 500
  then raise exception 'Informe uma justificativa de 5 a 500 caracteres.'; end if;

  -- Bloqueia os registros em ordem determinística e revalida o estado atual.
  perform p.id from public.patrimonio p where p.id=any(p_ids) order by p.id for update;
  select count(*) into v_validos from public.patrimonio p
   join pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) on i.id=p.id and i.status=p.status
   where p.obra_id=p_obra_id and p.ativo is true;
  if v_validos<>v_total then raise exception 'A seleção mudou ou contém patrimônio não permitido. Atualize a lista.'; end if;

  -- Apenas itens que realmente mudam são verificados; nunca cria/cancela vínculos.
  select pg_catalog.array_agg(i.id) into p_ids from pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) where i.status<>p_status_novo;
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
    from pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text)
    where p.id=i.id and p.id=any(p_ids) and p.obra_id=p_obra_id and p.ativo is true and p.status=i.status
    returning p.id,p.empresa_id,p.obra_id,i.status as status_anterior
  ), historicos as (
    insert into public.movimentacoes(patrimonio_id,empresa_id,obra_origem_id,obra_destino_id,tipo,status_anterior,status_novo,observacao,usuario,data_movimentacao)
    select a.id,a.empresa_id,a.obra_id,a.obra_id,'ALTERACAO_STATUS',a.status_anterior,p_status_novo,
      '[LOTE] '||pg_catalog.btrim(p_observacao),coalesce(v_usuario.nome,v_usuario.usuario,'Usuário')||' (ID '||v_usuario.id||')',
      pg_catalog.timezone('America/Cuiaba',pg_catalog.now())
    from alterados a returning id
  )
  select (select count(*) from alterados),(select count(*) from historicos) into v_alterados,v_historicos;
  if v_alterados<>v_mudancas or v_historicos<>v_mudancas then raise exception 'Alteração incompleta. Operação revertida.'; end if;
  return v_alterados;
end;
$$;
revoke all on function public.atlas_classificar_status_patrimonio_lote(jsonb,bigint,text,text) from public,anon,authenticated;
grant execute on function public.atlas_classificar_status_patrimonio_lote(jsonb,bigint,text,text) to authenticated;
commit;
