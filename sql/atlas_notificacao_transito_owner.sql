CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_notificar(p_id bigint, p_etapa text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE r public.atlas_patrimonio_remessas%ROWTYPE; f atlas_private.rp_fiscal_piloto%ROWTYPE;
  v_tipo text; v_titulo text; v_msg text; v_link text; v_qtd integer;
BEGIN
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR r.empresa_id IS DISTINCT FROM 17 OR ((r.obra_origem_id IN (22,33)) IS DISTINCT FROM (r.obra_destino_id IN (22,33))) THEN RAISE EXCEPTION 'Remessa fora do escopo fiscal da empresa.'; END IF;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Controle fiscal inexistente.'; END IF;
  v_link := 'atlas.html?m=expedicao&acao=romaneio-rp&remessa='||p_id;
  CASE p_etapa
  WHEN 'FISCAL' THEN
    v_tipo:='ROMANEIO_PATRIMONIAL_ANALISE_FISCAL'; v_titulo:='Análise Fiscal · Romaneio patrimonial';
    v_msg:='Remessa '||r.codigo||' · '||r.obra_origem_nome||' → '||r.obra_destino_nome||'. Analise a necessidade de NF-e no romaneio.';
  WHEN 'LIBERADO' THEN
    v_tipo:='ROMANEIO_RP_LIBERADO';
    v_titulo:=CASE WHEN f.decisao='NFE_EMITIDA' THEN 'Transferência liberada · NF-e emitida' ELSE 'Transferência liberada · NF-e dispensada' END;
    v_msg:='Remessa '||r.codigo||' aprovada por '||f.fiscal_nome||'. '||CASE WHEN f.decisao='NFE_EMITIDA'
      THEN 'Abra o romaneio para baixar o DANFE (PDF) e entregar ao motorista.' ELSE 'Abra o romaneio com a aprovação fiscal registrada.' END||' Imprima os documentos necessários e confirme a saída quando o veículo partir.';
  WHEN 'TRANSITO' THEN
    v_tipo:='PATRIMONIO_TRANSFERENCIA_EM_TRANSITO'; v_titulo:='Remessa patrimonial em trânsito';
    v_msg:='Remessa '||r.codigo||' saiu de '||r.obra_origem_nome||' para '||r.obra_destino_nome||'. Confira os documentos.';
  ELSE RAISE EXCEPTION 'Etapa inválida.';
  END CASE;
  INSERT INTO public.notificacoes(usuario_destino_id,usuario_destino,empresa_id,obra_id,obra_origem_id,obra_destino_id,
    tipo,titulo,mensagem,link,referencia_tabela,referencia_id,lida)
  SELECT u.id,u.usuario,coalesce(u.empresa_id,r.empresa_id),CASE WHEN p_etapa='TRANSITO' THEN r.obra_destino_id ELSE r.obra_origem_id END,
    r.obra_origem_id,r.obra_destino_id,v_tipo,v_titulo,v_msg,v_link,'atlas_patrimonio_remessas',r.id,false
  FROM public.usuarios_sistema u
  WHERE u.ativo IS TRUE
    AND (CASE WHEN p_etapa='FISCAL' THEN
        u.empresa_id=r.empresa_id
        AND u.auth_user_id IS NOT NULL AND u.auth_status='ATIVO'
        AND 'EXPEDICAO_FISCAL'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
        AND atlas_private.rp_piloto_fiscal(u.id,r.empresa_id,r.obra_origem_id)
      WHEN p_etapa='LIBERADO' THEN u.id=r.enviado_por_id
      ELSE 'PATRIMONIO_MOVIMENTAR'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
        AND 'RECEBER_NOTIFICACOES'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
        AND (EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id=r.obra_destino_id)
          OR (u.id=1 AND u.owner_sistema IS TRUE AND u.empresa_id=r.empresa_id
              AND u.auth_user_id IS NOT NULL AND u.auth_status='ATIVO'))
      END)
    AND NOT EXISTS(SELECT 1 FROM public.notificacoes n WHERE n.usuario_destino_id=u.id AND n.tipo=v_tipo
      AND n.referencia_tabela='atlas_patrimonio_remessas' AND n.referencia_id=p_id);
  GET DIAGNOSTICS v_qtd=ROW_COUNT;
  RETURN v_qtd;
END $function$;
