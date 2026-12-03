-- Autorização única, baseada no funcionário autenticado e nos vínculos de atuação.
CREATE FUNCTION atlas_private.rp_recebedor_autorizado(p_remessa_id bigint)
RETURNS bigint LANGUAGE sql STABLE SET search_path TO 'pg_catalog','pg_temp' AS $$
 SELECT u.id FROM public.usuarios_sistema u
 JOIN public.atlas_patrimonio_remessas r ON r.id=p_remessa_id
 JOIN public.obras o ON o.id=r.obra_destino_id AND o.empresa_id=r.empresa_id AND o.ativo IS TRUE
 WHERE auth.uid() IS NOT NULL AND u.auth_user_id=auth.uid() AND u.ativo IS TRUE AND u.auth_status='ATIVO'
 AND r.status='EM_TRANSITO' AND u.empresa_id=r.empresa_id
 AND ((u.id=1 AND u.owner_sistema IS TRUE) OR
      ('PATRIMONIO_MOVIMENTAR'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
       AND EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id=r.obra_destino_id)))
 AND (r.enviado_por_id IS DISTINCT FROM u.id OR 'EXPEDICAO_RECEBER_PROPRIA_REMESSA'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes)))
 LIMIT 1
$$;
REVOKE ALL ON FUNCTION atlas_private.rp_recebedor_autorizado(bigint) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION public.atlas_rp_recebimentos_autorizados()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $$
 SELECT coalesce(jsonb_agg(r.id ORDER BY r.id),'[]'::jsonb) FROM public.atlas_patrimonio_remessas r
 WHERE r.status='EM_TRANSITO' AND atlas_private.rp_recebedor_autorizado(r.id) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.atlas_rp_recebimentos_autorizados() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_rp_recebimentos_autorizados() TO authenticated;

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

  return v_total;
end;
$function$;

REVOKE ALL ON FUNCTION public.atlas_receber_transferencia_patrimonial(bigint,bigint,text,text,text,text,text),public.atlas_receber_remessa_patrimonial(bigint,bigint,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_receber_transferencia_patrimonial(bigint,bigint,text,text,text,text,text),public.atlas_receber_remessa_patrimonial(bigint,bigint,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_proteger_remessa()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE f atlas_private.rp_fiscal_piloto%ROWTYPE;
BEGIN
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=OLD.id;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Remessa piloto não pode ser excluída diretamente.'; END IF;
  IF (NEW.id,NEW.codigo,NEW.empresa_id,NEW.obra_origem_id,NEW.obra_destino_id,NEW.enviado_por_id,NEW.motorista,NEW.veiculo,NEW.placa,NEW.total_itens,NEW.enviado_por_nome,NEW.obra_origem_nome,NEW.obra_destino_nome,NEW.observacao,NEW.created_at)
    IS DISTINCT FROM (OLD.id,OLD.codigo,OLD.empresa_id,OLD.obra_origem_id,OLD.obra_destino_id,OLD.enviado_por_id,OLD.motorista,OLD.veiculo,OLD.placa,OLD.total_itens,OLD.enviado_por_nome,OLD.obra_origem_nome,OLD.obra_destino_nome,OLD.observacao,OLD.created_at)
    THEN RAISE EXCEPTION 'Documento piloto não pode ser alterado diretamente.'; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status='AGUARDANDO_NFE' AND OLD.status='ANALISE_FISCAL' AND f.decisao='EXIGE_NFE' THEN RETURN NEW;
    ELSIF NEW.status='AGUARDANDO_EXPEDICAO' AND OLD.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE') AND f.decisao IN ('DISPENSADA','NFE_EMITIDA') AND f.hash_aprovacao IS NOT NULL THEN RETURN NEW;
    ELSIF NEW.status='EM_TRANSITO' AND OLD.status='AGUARDANDO_EXPEDICAO' AND f.saida_em IS NOT NULL THEN RETURN NEW;
    ELSIF NEW.status IN ('RECEBIDA','RECEBIDA_DIVERGENCIA') AND OLD.status='EM_TRANSITO' THEN
      IF atlas_private.rp_recebedor_autorizado(OLD.id) IS NULL OR NEW.recebido_por_id IS DISTINCT FROM atlas_private.rp_recebedor_autorizado(OLD.id) THEN RAISE EXCEPTION 'Recebimento não autorizado para este funcionário.' USING ERRCODE='42501'; END IF;
      RETURN NEW;
    ELSE RAISE EXCEPTION 'Transição de status não autorizada no piloto fiscal.'; END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_proteger_reserva()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE st text; destino bigint; origem bigint; rid bigint;
BEGIN
  SELECT r.status,r.obra_destino_id,r.obra_origem_id,r.id INTO st,destino,origem,rid FROM public.atlas_patrimonio_remessa_itens i
    JOIN atlas_private.rp_fiscal_piloto f ON f.remessa_id=i.remessa_id JOIN public.atlas_patrimonio_remessas r ON r.id=f.remessa_id
    WHERE i.patrimonio_id=OLD.id AND r.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE','AGUARDANDO_EXPEDICAO','EM_TRANSITO') LIMIT 1;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Patrimônio vinculado a remessa piloto em andamento.'; END IF;
  IF (SELECT jsonb_object_agg(k,to_jsonb(NEW)->k) FROM unnest(ARRAY['codigo_qr','nome_bem','numero_serie','placa','ncm','numero_nfe','valor_bem','valor_aquisicao','marca','modelo','chassi','renavam','codigo_insumo']) AS t(k))
      IS DISTINCT FROM
     (SELECT jsonb_object_agg(k,to_jsonb(OLD)->k) FROM unnest(ARRAY['codigo_qr','nome_bem','numero_serie','placa','ncm','numero_nfe','valor_bem','valor_aquisicao','marca','modelo','chassi','renavam','codigo_insumo']) AS t(k))
    THEN RAISE EXCEPTION 'Dados do patrimônio congelados durante a remessa piloto.'; END IF;
  IF st<>'EM_TRANSITO' AND (NEW.status,NEW.obra_id,NEW.empresa_id,NEW.ativo) IS DISTINCT FROM (OLD.status,OLD.obra_id,OLD.empresa_id,OLD.ativo)
    THEN RAISE EXCEPTION 'Patrimônio reservado para análise fiscal/transporte.'; END IF;
  IF st='EM_TRANSITO' AND OLD.status='RESERVADO' AND NEW.status='EM_TRANSITO' AND NEW.obra_id=origem AND NEW.empresa_id=OLD.empresa_id AND NEW.ativo IS NOT DISTINCT FROM OLD.ativo THEN
    PERFORM atlas_private.rp_piloto_operador(origem); RETURN NEW;
  END IF;
  IF st='EM_TRANSITO' AND (NEW.status,NEW.obra_id,NEW.empresa_id,NEW.ativo) IS DISTINCT FROM (OLD.status,OLD.obra_id,OLD.empresa_id,OLD.ativo) THEN
    IF atlas_private.rp_recebedor_autorizado(rid) IS NULL THEN RAISE EXCEPTION 'Recebimento não autorizado.' USING ERRCODE='42501'; END IF;
    IF NEW.obra_id<>destino OR NEW.status NOT IN ('ESTOQUE','EM_USO','MANUTENCAO') OR NEW.ativo IS DISTINCT FROM OLD.ativo THEN RAISE EXCEPTION 'Recebimento fora do fluxo do piloto.'; END IF;
    -- O patrimônio acompanha a empresa da obra de destino.
    SELECT empresa_id INTO NEW.empresa_id FROM public.obras WHERE id=destino;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_proteger_item()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE rid bigint; st text; origem bigint; destino bigint;
BEGIN
  IF TG_OP='UPDATE' AND NEW.remessa_id IS DISTINCT FROM OLD.remessa_id AND EXISTS
      (SELECT 1 FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=NEW.remessa_id)
    THEN RAISE EXCEPTION 'Não é permitido mover itens para um romaneio piloto.'; END IF;
  rid:=CASE WHEN TG_OP='INSERT' THEN NEW.remessa_id ELSE OLD.remessa_id END;
  SELECT r.status,r.obra_origem_id,r.obra_destino_id INTO st,origem,destino FROM atlas_private.rp_fiscal_piloto f JOIN public.atlas_patrimonio_remessas r ON r.id=f.remessa_id WHERE f.remessa_id=rid;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Itens do romaneio piloto estão congelados.'; END IF;
  IF (NEW.id,NEW.remessa_id,NEW.patrimonio_id,NEW.codigo_qr,NEW.nome_bem,NEW.status_origem) IS DISTINCT FROM
    (OLD.id,OLD.remessa_id,OLD.patrimonio_id,OLD.codigo_qr,OLD.nome_bem,OLD.status_origem) THEN RAISE EXCEPTION 'Itens do romaneio piloto estão congelados.'; END IF;
  IF st<>'EM_TRANSITO' THEN RAISE EXCEPTION 'Recebimento indisponível antes da saída.'; END IF;
  IF atlas_private.rp_recebedor_autorizado(rid) IS NULL THEN RAISE EXCEPTION 'Recebimento não autorizado.' USING ERRCODE='42501'; END IF;
  RETURN NEW;
END $function$;

NOTIFY pgrst,'reload schema';
