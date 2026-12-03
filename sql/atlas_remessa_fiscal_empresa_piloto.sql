CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_fiscal(p_id bigint, p_empresa bigint, p_origem bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.usuarios_sistema u WHERE u.id=p_id AND u.ativo IS TRUE AND
    ((u.id=1 AND u.owner_sistema IS TRUE) OR
      (p_empresa=17 AND p_origem IN (22,33) AND u.empresa_id=p_empresa AND u.auth_user_id IS NOT NULL AND u.auth_status='ATIVO'
       AND 'EXPEDICAO_FISCAL'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes)))))
$function$;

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
      THEN 'Abra o romaneio para baixar o DANFE (PDF) e entregar ao motorista.' ELSE 'Abra o romaneio com a aprovação fiscal registrada.' END||' Confirme a saída após as assinaturas.';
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

CREATE OR REPLACE FUNCTION public.atlas_romaneio_autorizar_funcionario(p_tipo text, p_id bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_uid bigint;
  v_orig bigint;
  v_dest bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Entre com acesso seguro do Supabase Auth.';
  END IF;
  SELECT u.id INTO v_uid
    FROM public.usuarios_sistema u
   WHERE u.auth_user_id = auth.uid() AND u.ativo IS TRUE
   LIMIT 1;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Usuário Atlas ativo não vinculado ao Supabase Auth.';
  END IF;

  IF p_tipo = 'RP' THEN
    SELECT r.obra_origem_id,r.obra_destino_id INTO v_orig,v_dest
      FROM public.atlas_patrimonio_remessas r WHERE r.id = p_id;
  ELSIF p_tipo = 'PED' THEN
    SELECT p.obra_origem_id,coalesce(p.obra_destino_id,p.obra_id) INTO v_orig,v_dest
      FROM public.pedidos_retirada p WHERE p.id = p_id;
  ELSE
    RAISE EXCEPTION 'Tipo de romaneio inválido.';
  END IF;
  IF v_orig IS NULL THEN RAISE EXCEPTION 'Romaneio sem origem válida.'; END IF;
  IF public.atlas_e_owner() IS TRUE THEN RETURN v_uid; END IF;
  -- Acesso fiscal somente ao documento piloto da empresa, nunca a outras operações.
  IF p_tipo='RP' AND EXISTS (
    SELECT 1 FROM public.atlas_patrimonio_remessas r JOIN atlas_private.rp_fiscal_piloto f ON f.remessa_id=r.id
    WHERE r.id=p_id AND r.empresa_id=17 AND r.obra_origem_id IN (22,33) AND r.obra_destino_id IN (22,33)
      AND atlas_private.rp_piloto_fiscal(v_uid,r.empresa_id,r.obra_origem_id)
  ) THEN RETURN v_uid; END IF;
  IF NOT (coalesce(public.atlas_tem_acesso_obra(v_orig),false)
       OR coalesce(public.atlas_tem_acesso_obra(v_dest),false)) THEN
    RAISE EXCEPTION 'Usuário não autorizado a consultar este romaneio.';
  END IF;
  RETURN v_uid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.atlas_rp_piloto_ler(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE uid bigint; f atlas_private.rp_fiscal_piloto%ROWTYPE; r public.atlas_patrimonio_remessas%ROWTYPE; u public.usuarios_sistema%ROWTYPE;
BEGIN
  uid:=public.atlas_romaneio_autorizar_funcionario('RP',p_id);
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id;
  SELECT * INTO u FROM public.usuarios_sistema WHERE id=uid;
  RETURN jsonb_build_object('decisao',f.decisao,'fiscal_nome',f.fiscal_nome,'decidido_em',f.decidido_em,
    'numero_nfe',f.numero_nfe,'serie_nfe',f.serie_nfe,'chave_nfe',f.chave_nfe,'tem_pdf',f.pdf_danfe IS NOT NULL,
    'tem_xml',f.xml_nfe IS NOT NULL,'saida_em',f.saida_em,
    'dados_itens',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',p.id,'codigo_qr',p.codigo_qr,'nome_bem',p.nome_bem,'marca',p.marca,'modelo',p.modelo,
      'numero_serie',p.numero_serie,'chassi',p.chassi,'placa',p.placa,'renavam',p.renavam,
      'codigo_insumo',to_jsonb(p)->>'codigo_insumo','ncm',p.ncm,'numero_nfe',p.numero_nfe,
      'valor_bem',p.valor_bem,'valor_aquisicao',p.valor_aquisicao) ORDER BY i.id)
      FROM public.atlas_patrimonio_remessa_itens i JOIN public.patrimonio p ON p.id=i.patrimonio_id WHERE i.remessa_id=p_id),'[]'::jsonb),
    'pode_decidir',atlas_private.rp_piloto_fiscal(uid,r.empresa_id,r.obra_origem_id) AND r.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE'),
    'pode_saida',((uid=1 AND u.owner_sistema IS TRUE) OR ('PATRIMONIO_MOVIMENTAR'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
      AND EXISTS(SELECT 1 FROM public.usuario_obras WHERE usuario_id=uid AND obra_id=r.obra_origem_id))) AND r.status='AGUARDANDO_EXPEDICAO');
END $function$;

CREATE OR REPLACE FUNCTION public.atlas_romaneio_partes(p_tipo text, p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
  v_tipo text := upper(btrim(coalesce(p_tipo,'')));
  v_autorizado bigint;
  v_origem_id bigint;
  v_destino_id bigint;
  v_origem jsonb;
  v_destino jsonb;
BEGIN
  -- Reaproveita a mesma autorização de consulta do documento e não abre a leitura geral das empresas.
  SELECT public.atlas_romaneio_autorizar_funcionario(v_tipo,p_id) INTO v_autorizado;
  IF v_autorizado IS NULL THEN RAISE EXCEPTION 'Romaneio não autorizado.'; END IF;
  IF v_tipo='RP' THEN
    SELECT obra_origem_id,obra_destino_id INTO v_origem_id,v_destino_id
      FROM public.atlas_patrimonio_remessas WHERE id=p_id;
  ELSIF v_tipo='PED' THEN
    SELECT obra_origem_id,coalesce(obra_destino_id,obra_id) INTO v_origem_id,v_destino_id
      FROM public.pedidos_retirada WHERE id=p_id;
  ELSE
    RAISE EXCEPTION 'Tipo de romaneio inválido.';
  END IF;
  IF v_origem_id IS NULL THEN RAISE EXCEPTION 'Remessa sem origem.'; END IF;
  SELECT jsonb_build_object(
           'obra_id',o.id,'nome_obra',o.nome,'codigo_obra',o.codigo_obra,
           'codigo_sienge',o.codigo_sienge,'tabela_insumo',o.tabela_insumo,
           'endereco_operacional',CASE WHEN v_tipo='RP' AND EXISTS(SELECT 1 FROM atlas_private.rp_fiscal_piloto f WHERE f.remessa_id=p_id) THEN o.endereco_operacional ELSE NULL END,
           'empresa',jsonb_build_object('id',e.id,'nome',e.nome,'codigo_empresa',e.codigo_empresa,
             'cnpj',e.cnpj,'endereco',e.endereco,'cidade',e.cidade,'estado',e.estado,
             'cep',e.cep,'telefone',e.telefone)
         ) INTO v_origem
    FROM public.obras o LEFT JOIN public.empresas e ON e.id=o.empresa_id
   WHERE o.id=v_origem_id;
  SELECT jsonb_build_object(
           'obra_id',o.id,'nome_obra',o.nome,'codigo_obra',o.codigo_obra,
           'codigo_sienge',o.codigo_sienge,'tabela_insumo',o.tabela_insumo,
           'endereco_operacional',CASE WHEN v_tipo='RP' AND EXISTS(SELECT 1 FROM atlas_private.rp_fiscal_piloto f WHERE f.remessa_id=p_id) THEN o.endereco_operacional ELSE NULL END,
           'empresa',jsonb_build_object('id',e.id,'nome',e.nome,'codigo_empresa',e.codigo_empresa,
             'cnpj',e.cnpj,'endereco',e.endereco,'cidade',e.cidade,'estado',e.estado,
             'cep',e.cep,'telefone',e.telefone)
         ) INTO v_destino
    FROM public.obras o LEFT JOIN public.empresas e ON e.id=o.empresa_id
   WHERE o.id=v_destino_id;
  RETURN jsonb_build_object('origem',v_origem,'destino',v_destino);
END;
$function$;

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
  ELSE RAISE EXCEPTION 'Decisão inválida.';
  END IF;
  RETURN public.atlas_rp_piloto_ler(p_id);
END $function$;
NOTIFY pgrst,'reload schema';
