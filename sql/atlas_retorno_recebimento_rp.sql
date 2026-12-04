-- Retorno de recebimento confiável, gerado pelo banco e não por leitura de usuários no navegador.
CREATE FUNCTION atlas_private.rp_notificar_recebimento(p_id bigint)
RETURNS integer LANGUAGE plpgsql SET search_path TO 'pg_catalog','pg_temp' AS $$
DECLARE r public.atlas_patrimonio_remessas%ROWTYPE; v_tipo text; v_titulo text; v_msg text; v_qtd integer;
BEGIN
 SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.status NOT IN ('RECEBIDA','RECEBIDA_DIVERGENCIA') OR r.recebido_por_id IS NULL OR r.recebido_em IS NULL THEN RETURN 0; END IF;
 v_tipo:=CASE WHEN r.status='RECEBIDA_DIVERGENCIA' THEN 'PATRIMONIO_TRANSFERENCIA_DIVERGENCIA' ELSE 'PATRIMONIO_TRANSFERENCIA_RECEBIDA' END;
 v_titulo:=CASE WHEN r.status='RECEBIDA_DIVERGENCIA' THEN 'Divergência no recebimento patrimonial' ELSE 'Transferência patrimonial recebida' END;
 v_msg:='Remessa '||r.codigo||' (RP-'||r.id||'): '||CASE WHEN r.status='RECEBIDA_DIVERGENCIA' THEN 'divergência registrada' ELSE 'recebimento confirmado' END||' por '||coalesce(r.recebido_por_nome,'responsável')||' em '||coalesce(r.obra_destino_nome,'obra de destino')||'.';
 INSERT INTO public.notificacoes(usuario_destino_id,usuario_destino,empresa_id,obra_id,obra_origem_id,obra_destino_id,tipo,titulo,mensagem,link,referencia_tabela,referencia_id,lida)
 SELECT u.id,u.usuario,r.empresa_id,r.obra_origem_id,r.obra_origem_id,r.obra_destino_id,v_tipo,v_titulo,v_msg,
 'atlas.html?m=expedicao&acao=romaneio-rp&remessa='||r.id,'atlas_patrimonio_remessas',r.id,false
 FROM public.usuarios_sistema u
 CROSS JOIN LATERAL (SELECT atlas_private.rp_piloto_permissoes(u.permissoes) perms) p
 WHERE u.id=r.enviado_por_id AND u.id<>r.recebido_por_id AND u.empresa_id=r.empresa_id AND u.ativo IS TRUE AND u.auth_user_id IS NOT NULL AND u.auth_status='ATIVO'
 AND 'RECEBER_NOTIFICACOES'=ANY(p.perms)
 AND ('NOTIF_PATRIMONIO'=ANY(p.perms) OR 'NOTIF_PATRIMONIO_MOVIMENTACAO'=ANY(p.perms) OR NOT EXISTS(
   SELECT 1 FROM unnest(p.perms) t WHERE t ~ '^NOTIF_(PATRIMONIO|EXPEDICAO|ESTOQUE|INVENTARIO)($|_)'))
 AND ((u.id=1 AND u.owner_sistema IS TRUE) OR EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id IN (r.obra_origem_id,r.obra_destino_id)))
 AND NOT EXISTS(SELECT 1 FROM public.notificacoes n WHERE n.usuario_destino_id=u.id AND n.tipo=v_tipo AND
   ((n.referencia_tabela='atlas_patrimonio_remessas' AND n.referencia_id=r.id) OR position(r.codigo in coalesce(n.mensagem,''))>0));
 GET DIAGNOSTICS v_qtd=ROW_COUNT;
 RETURN v_qtd;
END $$;
REVOKE ALL ON FUNCTION atlas_private.rp_notificar_recebimento(bigint) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.atlas_receber_transferencia_patrimonial(p_remessa_id bigint, p_recebido_por_id bigint, p_recebido_por_nome text, p_condicao text, p_observacao_recebimento text, p_localizacao_destino text, p_status_destino text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_remessa public.atlas_patrimonio_remessas%rowtype;
  v_item record;
  v_total integer:=0;
  v_condicao text:=upper(coalesce(nullif(trim(p_condicao),''),'BOA'));
  v_status_destino text:=upper(coalesce(nullif(trim(p_status_destino),''),'ESTOQUE'));
  v_local text;
  v_uid bigint; v_nome text;
begin
  select * into v_remessa
    from public.atlas_patrimonio_remessas
   where id=p_remessa_id
   for update;

  if not found then raise exception 'Transferência % não encontrada.',p_remessa_id; end if;
  if coalesce(v_remessa.status,'')<>'EM_TRANSITO' then
    raise exception 'A transferência % não está EM_TRANSITO.',coalesce(v_remessa.codigo,p_remessa_id::text);
  end if;

  v_uid:=atlas_private.rp_recebedor_autorizado(p_remessa_id);
  if v_uid is null or p_recebido_por_id is distinct from v_uid then
    raise exception 'Recebimento não autorizado. Confira o acesso à obra de destino e a permissão para receber a própria remessa.' using errcode='42501';
  end if;
  select nome into v_nome from public.usuarios_sistema where id=v_uid;
  p_recebido_por_id:=v_uid; p_recebido_por_nome:=v_nome;
  if v_condicao not in ('BOA','DIVERGENCIA') then v_condicao:='DIVERGENCIA'; end if;
  if v_condicao='DIVERGENCIA' and coalesce(trim(p_observacao_recebimento),'')='' then
    raise exception 'Descreva a divergência encontrada.';
  end if;
  if v_status_destino not in ('ESTOQUE','EM_USO','MANUTENCAO') then v_status_destino:='ESTOQUE'; end if;

  -- Divergência segue a regra da Expedição: registra a conferência,
  -- mas não muda obra/status do patrimônio até a ocorrência ser resolvida.
  if v_condicao='DIVERGENCIA' then
    update public.atlas_patrimonio_remessas
       set status='RECEBIDA_DIVERGENCIA',
           condicao_recebimento='DIVERGENCIA',
           observacao_recebimento=nullif(trim(p_observacao_recebimento),''),
           recebido_por_id=p_recebido_por_id,
           recebido_por_nome=nullif(trim(p_recebido_por_nome),''),
           recebido_em=now()
     where id=p_remessa_id;
    PERFORM atlas_private.rp_notificar_recebimento(p_remessa_id);
    return 0;
  end if;

  v_local:=coalesce(nullif(trim(p_localizacao_destino),''),nullif(v_remessa.obra_destino_nome,''));

  for v_item in
    select * from public.atlas_patrimonio_remessa_itens
     where remessa_id=p_remessa_id
     order by id
  loop
    update public.patrimonio
       set obra_id=v_remessa.obra_destino_id,
           status=v_status_destino,
           localizacao=coalesce(v_local,localizacao)
     where id=v_item.patrimonio_id AND obra_id=v_remessa.obra_origem_id
       AND empresa_id=v_remessa.empresa_id AND ativo IS TRUE AND status='EM_TRANSITO';

    IF NOT FOUND THEN RAISE EXCEPTION 'Patrimônio fora da origem ou indisponível para recebimento.'; END IF;
    UPDATE public.atlas_patrimonio_remessa_itens
       SET recebido=true,recebido_em=now(),localizacao_destino=v_local,
           recebido_por_id=v_uid,recebido_por_nome=v_nome,status_recebimento=v_status_destino
     WHERE id=v_item.id;
    INSERT INTO public.movimentacoes(patrimonio_id,empresa_id,obra_origem_id,obra_destino_id,tipo,status_anterior,status_novo,observacao,usuario,data_movimentacao)
     VALUES(v_item.patrimonio_id,v_remessa.empresa_id,v_remessa.obra_origem_id,v_remessa.obra_destino_id,
       'REMESSA_PATRIMONIAL_RECEBIMENTO','EM_TRANSITO',v_status_destino,'Remessa '||v_remessa.codigo,v_nome,now() AT TIME ZONE 'America/Cuiaba');
    v_total:=v_total+1;
  end loop;

  update public.atlas_patrimonio_remessas
     set status='RECEBIDA',
         condicao_recebimento='BOA',
         observacao_recebimento=nullif(trim(p_observacao_recebimento),''),
         recebido_por_id=p_recebido_por_id,
         recebido_por_nome=nullif(trim(p_recebido_por_nome),''),
         recebido_em=now()
   where id=p_remessa_id;

  PERFORM atlas_private.rp_notificar_recebimento(p_remessa_id);
  return v_total;
end;
$function$;

CREATE OR REPLACE FUNCTION public.atlas_receber_remessa_patrimonial(p_remessa_id bigint, p_recebido_por_id bigint, p_recebido_por_nome text, p_localizacao_destino text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_rem public.atlas_patrimonio_remessas%rowtype;
  v_item public.atlas_patrimonio_remessa_itens%rowtype;
  v_status_final text;
  v_total integer := 0;
  v_uid bigint;
begin
  select * into v_rem
    from public.atlas_patrimonio_remessas
   where id = p_remessa_id
   for update;

  if not found then raise exception 'Remessa não encontrada.'; end if;
  if v_rem.status <> 'EM_TRANSITO' then raise exception 'Esta remessa não está em trânsito.'; end if;

  v_uid:=atlas_private.rp_recebedor_autorizado(p_remessa_id);
  if v_uid is null or p_recebido_por_id is distinct from v_uid then
    raise exception 'Recebimento não autorizado. Confira o acesso à obra de destino e a permissão para receber a própria remessa.' using errcode='42501';
  end if;
  select nome into p_recebido_por_nome from public.usuarios_sistema where id=v_uid;
  p_recebido_por_id:=v_uid;
  for v_item in
    select * from public.atlas_patrimonio_remessa_itens
     where remessa_id = p_remessa_id and recebido = false
     for update
  loop
    v_status_final := case
      when upper(coalesce(v_rem.status_destino,'')) in ('ESTOQUE','EM_USO') then upper(v_rem.status_destino)
      when upper(coalesce(v_item.status_origem,'')) = 'EM_TRANSITO' then 'EM_USO'
      else coalesce(v_item.status_origem,'EM_USO')
    end;

    update public.patrimonio
       set obra_id = v_rem.obra_destino_id,
           empresa_id = coalesce(v_rem.empresa_id, empresa_id),
           localizacao = coalesce(v_rem.obra_destino_nome, localizacao),
           status = v_status_final,
           endereco_estoque = coalesce(nullif(p_localizacao_destino,''), endereco_estoque)
     where id = v_item.patrimonio_id AND obra_id=v_rem.obra_origem_id
       AND empresa_id=v_rem.empresa_id AND ativo IS TRUE AND status='EM_TRANSITO';

    IF NOT FOUND THEN RAISE EXCEPTION 'Patrimônio fora da origem ou indisponível para recebimento.'; END IF;

    update public.atlas_patrimonio_remessa_itens
       set recebido = true,
           status_recebimento = v_status_final,
           localizacao_destino = nullif(p_localizacao_destino,''),
           recebido_por_id = p_recebido_por_id,
           recebido_por_nome = p_recebido_por_nome,
           recebido_em = now()
     where id = v_item.id;

    insert into public.movimentacoes (
      patrimonio_id, empresa_id, obra_origem_id, obra_destino_id,
      tipo, status_anterior, status_novo, observacao, usuario, data_movimentacao
    ) values (
      v_item.patrimonio_id, v_rem.empresa_id, v_rem.obra_origem_id, v_rem.obra_destino_id,
      'REMESSA_PATRIMONIAL_RECEBIMENTO', 'EM_TRANSITO', v_status_final,
      'Remessa ' || v_rem.codigo || coalesce(' - Localização: ' || nullif(p_localizacao_destino,''), ''),
      coalesce(nullif(p_recebido_por_nome,''),'Usuário não identificado'),
      (now() at time zone 'America/Cuiaba')
    );

    v_total := v_total + 1;
  end loop;

  update public.atlas_patrimonio_remessas
     set status = 'RECEBIDA',
         recebido_por_id = p_recebido_por_id,
         recebido_por_nome = p_recebido_por_nome,
         recebido_em = now(),
         updated_at = now()
   where id = p_remessa_id;

  PERFORM atlas_private.rp_notificar_recebimento(p_remessa_id);
  return v_total;
end;
$function$;
