CREATE OR REPLACE FUNCTION public.atlas_rp_piloto_saida(p_id bigint)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE r public.atlas_patrimonio_remessas%ROWTYPE; f atlas_private.rp_fiscal_piloto%ROWTYPE; uid bigint; nome_u text;
BEGIN
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Remessa fora do piloto.'; END IF;
  uid:=atlas_private.rp_piloto_operador(r.obra_origem_id);
  IF r.status<>'AGUARDANDO_EXPEDICAO' OR f.decisao NOT IN ('DISPENSADA','NFE_EMITIDA') OR f.hash_aprovacao IS DISTINCT FROM atlas_private.rp_piloto_hash(p_id)
    THEN RAISE EXCEPTION 'Liberação fiscal ausente ou documento alterado.'; END IF;
  -- Assinaturas do transporte são opcionais no piloto. A confirmação autenticada
  -- registra a saída real; a aprovação fiscal e a integridade do documento continuam obrigatórias.
  PERFORM p.id FROM public.patrimonio p JOIN public.atlas_patrimonio_remessa_itens i ON i.patrimonio_id=p.id WHERE i.remessa_id=p_id ORDER BY p.id FOR UPDATE OF p;
  IF (SELECT count(*) FROM public.patrimonio p JOIN public.atlas_patrimonio_remessa_itens i ON i.patrimonio_id=p.id WHERE i.remessa_id=p_id AND p.status='RESERVADO' AND p.obra_id=r.obra_origem_id AND p.ativo IS TRUE)<>r.total_itens
    THEN RAISE EXCEPTION 'Reserva dos patrimônios divergente.'; END IF;
  SELECT nome INTO nome_u FROM public.usuarios_sistema WHERE id=uid;
  UPDATE atlas_private.rp_fiscal_piloto SET saida_em=now(),saida_por_id=uid WHERE remessa_id=p_id;
  UPDATE public.atlas_patrimonio_remessas SET status='EM_TRANSITO',enviado_em=now(),updated_at=now() WHERE id=p_id;
  UPDATE public.patrimonio p SET status='EM_TRANSITO' FROM public.atlas_patrimonio_remessa_itens i WHERE i.remessa_id=p_id AND i.patrimonio_id=p.id;
  INSERT INTO public.movimentacoes(patrimonio_id,empresa_id,obra_origem_id,obra_destino_id,tipo,status_anterior,status_novo,observacao,usuario,data_movimentacao)
    SELECT i.patrimonio_id,r.empresa_id,r.obra_origem_id,r.obra_destino_id,'REMESSA_PATRIMONIAL_ENVIO','RESERVADO','EM_TRANSITO','Remessa '||r.codigo||' · saída confirmada',nome_u,now() AT TIME ZONE 'America/Cuiaba'
    FROM public.atlas_patrimonio_remessa_itens i WHERE i.remessa_id=p_id;
  PERFORM atlas_private.rp_piloto_notificar(p_id,'TRANSITO');
  RETURN true;
END $function$;

CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_notificar(p_id bigint, p_etapa text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE r public.atlas_patrimonio_remessas%ROWTYPE; f atlas_private.rp_fiscal_piloto%ROWTYPE;
  v_tipo text; v_titulo text; v_msg text; v_link text; v_qtd integer;
BEGIN
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR r.obra_origem_id NOT IN (22,33) OR r.obra_destino_id NOT IN (22,33)
    THEN RAISE EXCEPTION 'Fora do piloto fiscal.'; END IF;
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
        AND EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id=r.obra_destino_id)
      END)
    AND NOT EXISTS(SELECT 1 FROM public.notificacoes n WHERE n.usuario_destino_id=u.id AND n.tipo=v_tipo
      AND n.referencia_tabela='atlas_patrimonio_remessas' AND n.referencia_id=p_id);
  GET DIAGNOSTICS v_qtd=ROW_COUNT;
  RETURN v_qtd;
END $function$;

CREATE OR REPLACE FUNCTION public.atlas_rp_piloto_decidir(p_id bigint, p_acao text, p_xml text DEFAULT NULL::text, p_pdf text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE uid bigint; r public.atlas_patrimonio_remessas%ROWTYPE; f atlas_private.rp_fiscal_piloto%ROWTYPE; nome_u text;
  doc xml; ns text[][]:=ARRAY[ARRAY['n','http://www.portalfiscal.inf.br/nfe']];
  numero text; serie text; chave text; chave_doc text; cstat text; pdf bytea;
BEGIN
  uid:=public.atlas_romaneio_autorizar_funcionario('RP',p_id);
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id FOR UPDATE;
  IF NOT FOUND OR NOT atlas_private.rp_piloto_fiscal(uid,r.empresa_id,r.obra_origem_id) THEN RAISE EXCEPTION 'Análise restrita ao fiscal autorizado da empresa.'; END IF;
  IF r.status NOT IN ('ANALISE_FISCAL','AGUARDANDO_NFE') THEN RAISE EXCEPTION 'Análise fiscal já encerrada.'; END IF;
  SELECT nome INTO nome_u FROM public.usuarios_sistema WHERE id=uid;
  IF p_acao='EXIGIR' THEN
    UPDATE atlas_private.rp_fiscal_piloto SET decisao='EXIGE_NFE',fiscal_id=uid,fiscal_nome=nome_u,decidido_em=now() WHERE remessa_id=p_id;
    UPDATE public.atlas_patrimonio_remessas SET status='AGUARDANDO_NFE',updated_at=now() WHERE id=p_id;
  ELSIF p_acao IN ('DISPENSAR','VINCULAR') THEN
    IF p_acao='VINCULAR' THEN
      IF f.decisao<>'EXIGE_NFE' THEN RAISE EXCEPTION 'Indique primeiro que a NF-e é necessária.'; END IF;
      IF p_xml IS NULL OR octet_length(p_xml)>1000000 OR p_xml ~* '<!DOCTYPE|<!ENTITY' OR p_pdf IS NULL OR length(p_pdf)>2800000 THEN
        RAISE EXCEPTION 'Importe XML de até 1 MB e DANFE PDF de até 2 MB.'; END IF;
      doc:=xmlparse(document p_xml);
      numero:=((xpath('/n:nfeProc/n:NFe/n:infNFe/n:ide/n:nNF/text()',doc,ns))[1])::text;
      serie:=((xpath('/n:nfeProc/n:NFe/n:infNFe/n:ide/n:serie/text()',doc,ns))[1])::text;
      chave:=((xpath('/n:nfeProc/n:protNFe/n:infProt/n:chNFe/text()',doc,ns))[1])::text;
      chave_doc:=((xpath('/n:nfeProc/n:NFe/n:infNFe/@Id',doc,ns))[1])::text;
      cstat:=((xpath('/n:nfeProc/n:protNFe/n:infProt/n:cStat/text()',doc,ns))[1])::text;
      IF numero IS NULL OR numero !~ '^[0-9]+$' OR serie IS NULL OR serie !~ '^[0-9]+$' OR chave IS NULL OR chave !~ '^[0-9]{44}$'
         OR chave_doc IS DISTINCT FROM ('NFe'||chave) OR cstat IS NULL OR cstat NOT IN ('100','150') THEN
        RAISE EXCEPTION 'XML não contém NF-e processada com chave e protocolo de autorização coerentes.'; END IF;
      IF substring(chave,23,3)::int IS DISTINCT FROM serie::int OR substring(chave,26,9)::bigint IS DISTINCT FROM numero::bigint THEN
        RAISE EXCEPTION 'Número ou série divergente da chave.'; END IF;
      pdf:=decode(p_pdf,'base64');
      IF octet_length(pdf)>2000000 OR substring(pdf from 1 for 5)<>convert_to('%PDF-','UTF8') THEN RAISE EXCEPTION 'DANFE PDF inválido ou muito grande.'; END IF;
    END IF;
    UPDATE atlas_private.rp_fiscal_piloto SET decisao=CASE WHEN p_acao='DISPENSAR' THEN 'DISPENSADA' ELSE 'NFE_EMITIDA' END,
      fiscal_id=uid,fiscal_nome=nome_u,decidido_em=now(),hash_aprovacao=atlas_private.rp_piloto_hash(p_id),
      numero_nfe=numero,serie_nfe=serie,chave_nfe=chave,xml_nfe=CASE WHEN p_acao='VINCULAR' THEN p_xml ELSE NULL END,pdf_danfe=pdf
      WHERE remessa_id=p_id;
    UPDATE public.atlas_patrimonio_remessas SET status='AGUARDANDO_EXPEDICAO',updated_at=now() WHERE id=p_id;
    IF atlas_private.rp_piloto_notificar(p_id,'LIBERADO')=0 THEN RAISE EXCEPTION 'Não foi possível notificar o solicitante ativo; liberação não gravada.'; END IF;
    -- A tarefa fiscal foi resolvida por um fiscal autorizado: encerra avisos dos demais sem apagá-los.
    UPDATE public.notificacoes SET lida=true
    WHERE referencia_tabela='atlas_patrimonio_remessas' AND referencia_id=p_id
      AND tipo='ROMANEIO_PATRIMONIAL_ANALISE_FISCAL' AND lida IS NOT TRUE;
  ELSE RAISE EXCEPTION 'Decisão inválida.';
  END IF;
  RETURN public.atlas_rp_piloto_ler(p_id);
END $function$;
-- Encerra somente tarefas de remessas piloto já aprovadas; preserva o histórico.
UPDATE public.notificacoes n SET lida=true FROM atlas_private.rp_fiscal_piloto f JOIN public.atlas_patrimonio_remessas r ON r.id=f.remessa_id WHERE n.referencia_tabela='atlas_patrimonio_remessas' AND n.referencia_id=r.id AND n.tipo='ROMANEIO_PATRIMONIAL_ANALISE_FISCAL' AND n.lida IS NOT TRUE AND f.decisao IN ('DISPENSADA','NFE_EMITIDA') AND r.status IN ('AGUARDANDO_EXPEDICAO','EM_TRANSITO','RECEBIDA','RECEBIDA_DIVERGENCIA');
