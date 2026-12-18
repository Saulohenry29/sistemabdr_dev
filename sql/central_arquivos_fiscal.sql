-- BDR Gestão | Central de Arquivos fiscal (RP)
-- ⚠️ RISCO: altera constraints e funções fiscais. NÃO executar sem autorização.
-- Revisado contra o schema consultado em 18/12/2026. Fazer backup das definições
-- e testar em banco isolado. Não publica arquivos antigos nem apaga binários.
-- A ativação é separada e começa DESLIGADA. O escopo só inclui empresa 17,
-- remessas entre obras 22 e 33. Esta versão não habilita remessas reais.
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE TABLE IF NOT EXISTS atlas_private.rp_arquivos_config (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  habilitado boolean NOT NULL DEFAULT false
);
INSERT INTO atlas_private.rp_arquivos_config(id,habilitado)
VALUES(true,false) ON CONFLICT(id) DO NOTHING;
ALTER TABLE atlas_private.rp_arquivos_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON atlas_private.rp_arquivos_config FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION atlas_private.rp_arquivos_escopo(p_empresa bigint,p_origem bigint,p_destino bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT coalesce(p_empresa=17 AND p_origem IN (22,33) AND p_destino IN (22,33)
    AND p_origem<>p_destino AND (SELECT habilitado FROM atlas_private.rp_arquivos_config WHERE id=true),false)
$$;
REVOKE ALL ON FUNCTION atlas_private.rp_arquivos_escopo(bigint,bigint,bigint) FROM PUBLIC,anon,authenticated,service_role;

-- Referências são metadados internos: sem caminho arbitrário, URL ou conteúdo.
CREATE OR REPLACE FUNCTION atlas_private.rp_arquivo_ref_valida(p_ref jsonb,p_tipo text,p_limite integer)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE original integer; armazenado integer;
BEGIN
  IF p_ref IS NULL OR jsonb_typeof(p_ref)<>'object' THEN RETURN false; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_ref))<>5 OR
     p_ref->>'tipo' IS DISTINCT FROM p_tipo OR
     coalesce(p_ref->>'hash','') !~ '^[a-f0-9]{64}$' OR
     coalesce(p_ref->>'codec','') NOT IN ('original','gzip') OR
     coalesce(p_ref->>'tamanhoOriginal','') !~ '^[1-9][0-9]{0,7}$' OR
     coalesce(p_ref->>'tamanhoArmazenado','') !~ '^[1-9][0-9]{0,7}$' THEN RETURN false;
  END IF;
  original:=(p_ref->>'tamanhoOriginal')::integer;
  armazenado:=(p_ref->>'tamanhoArmazenado')::integer;
  RETURN original<=p_limite AND
    ((p_ref->>'codec'='original' AND armazenado=original) OR
     (p_ref->>'codec'='gzip' AND armazenado<original));
END $$;
REVOKE ALL ON FUNCTION atlas_private.rp_arquivo_ref_valida(jsonb,text,integer) FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE atlas_private.rp_fiscal_piloto
  ADD COLUMN IF NOT EXISTS ambiente_arquivos text,
  ADD COLUMN IF NOT EXISTS pdf_ref jsonb,
  ADD COLUMN IF NOT EXISTS xml_ref jsonb;
ALTER TABLE atlas_private.rp_fiscal_piloto
  DROP CONSTRAINT rp_piloto_documentos_ck,
  DROP CONSTRAINT rp_piloto_pdf_teste_ck;
ALTER TABLE atlas_private.rp_fiscal_piloto
  ADD CONSTRAINT rp_piloto_documentos_ck CHECK (
    decisao<>'NFE_EMITIDA' OR
    (numero_nfe IS NOT NULL AND serie_nfe IS NOT NULL AND chave_nfe IS NOT NULL
      AND ((ambiente_arquivos IS NULL AND xml_nfe IS NOT NULL AND pdf_danfe IS NOT NULL)
        OR (ambiente_arquivos IS NOT NULL AND pdf_ref IS NOT NULL)))),
  ADD CONSTRAINT rp_piloto_pdf_teste_ck CHECK (
    decisao<>'PDF_TESTE' OR
    ((pdf_danfe IS NOT NULL OR pdf_ref IS NOT NULL) AND xml_nfe IS NULL AND xml_ref IS NULL
     AND numero_nfe IS NULL AND serie_nfe IS NULL AND chave_nfe IS NULL AND hash_aprovacao IS NOT NULL)),
  ADD CONSTRAINT rp_arquivos_referencias_ck CHECK (
    CASE WHEN ambiente_arquivos IS NULL THEN pdf_ref IS NULL AND xml_ref IS NULL
    ELSE ambiente_arquivos='dev' AND decisao IN ('NFE_EMITIDA','PDF_TESTE')
      AND pdf_danfe IS NULL AND xml_nfe IS NULL
      AND atlas_private.rp_arquivo_ref_valida(pdf_ref,'DANFE',10485760)
      AND (xml_ref IS NULL OR atlas_private.rp_arquivo_ref_valida(xml_ref,'XML',2097152))
    END);

-- Registro de intenção prévio ao HD. Permite reenvio idempotente e auditoria
-- sem excluir arquivos físicos quando a resposta do banco for incerta.
CREATE TABLE atlas_private.rp_arquivo_operacoes (
  remessa_id bigint NOT NULL REFERENCES atlas_private.rp_fiscal_piloto(remessa_id),
  operacao text NOT NULL CHECK(operacao ~ '^[a-f0-9]{64}$'),
  fiscal_id bigint NOT NULL REFERENCES public.usuarios_sistema(id),
  empresa_id bigint NOT NULL,
  hash_remessa text NOT NULL,
  dados jsonb NOT NULL,
  criado_em timestamptz NOT NULL DEFAULT now(),
  confirmado_em timestamptz,
  PRIMARY KEY(remessa_id,operacao)
);
ALTER TABLE atlas_private.rp_arquivo_operacoes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON atlas_private.rp_arquivo_operacoes FROM PUBLIC,anon,authenticated,service_role;

-- A leitura reaproveita a permissão existente por obra, reforçando vínculo
-- ativo/empresa. O OWNER id 1 mantém a visão global prevista no sistema.
CREATE OR REPLACE FUNCTION public.atlas_rp_arquivos_contexto(p_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
DECLARE uid bigint; u public.usuarios_sistema%ROWTYPE;
  r public.atlas_patrimonio_remessas%ROWTYPE; f atlas_private.rp_fiscal_piloto%ROWTYPE;
  pode boolean;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Acesso seguro obrigatório.' USING ERRCODE='42501'; END IF;
  BEGIN uid:=public.atlas_romaneio_autorizar_funcionario('RP',p_id);
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'Acesso fiscal não autorizado.' USING ERRCODE='42501'; END;
  SELECT * INTO u FROM public.usuarios_sistema WHERE id=uid AND auth_user_id=auth.uid() AND ativo IS TRUE AND auth_status='ATIVO';
  IF NOT FOUND THEN RAISE EXCEPTION 'Usuário inativo.' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id;
  IF NOT FOUND OR (u.empresa_id IS DISTINCT FROM r.empresa_id AND NOT (u.id=1 AND u.owner_sistema IS TRUE)) THEN
    RAISE EXCEPTION 'Empresa não autorizada.' USING ERRCODE='42501'; END IF;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Remessa não autorizada.' USING ERRCODE='42501'; END IF;
  pode:=atlas_private.rp_arquivos_escopo(r.empresa_id,r.obra_origem_id,r.obra_destino_id)
    AND coalesce(atlas_private.rp_piloto_fiscal(uid,r.empresa_id,r.obra_origem_id),false)
    AND ((r.status='AGUARDANDO_NFE' AND f.decisao='EXIGE_NFE') OR f.ambiente_arquivos='dev');
  RETURN jsonb_build_object('empresa_id',r.empresa_id,'pode_vincular',coalesce(pode,false),
    'ambiente',coalesce(f.ambiente_arquivos,CASE WHEN pode THEN 'dev' END),
    'hash_atual',CASE WHEN pode THEN coalesce(CASE WHEN f.ambiente_arquivos IS NOT NULL THEN f.hash_aprovacao END,atlas_private.rp_piloto_hash(p_id)) END,
    'pdf',f.pdf_ref,'xml',f.xml_ref);
END $$;
REVOKE ALL ON FUNCTION public.atlas_rp_arquivos_contexto(bigint) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.atlas_rp_arquivos_contexto(bigint) TO authenticated;

-- Confirmação exclusivamente da API, depois do fsync e da releitura SHA-256.
-- A credencial service_role é usada exclusivamente no servidor. Usuários,
-- inclusive OWNER autenticado, NÃO têm EXECUTE nesta função.
-- A API verifica o XML com parser estrito e confirma a referência.
-- Nenhum PDF, XML, texto fiscal completo ou Base64 é recebido por esta RPC.
CREATE OR REPLACE FUNCTION public.atlas_rp_arquivos_registrar(
  p_id bigint,p_actor uuid,p_hash text,p_dados jsonb,p_etapa text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u public.usuarios_sistema%ROWTYPE; r public.atlas_patrimonio_remessas%ROWTYPE;
  f atlas_private.rp_fiscal_piloto%ROWTYPE; op atlas_private.rp_arquivo_operacoes%ROWTYPE;
  v_operacao text; pdf jsonb; xr jsonb; acao text; numero text; serie text; chave text;
  soma integer:=0; peso integer:=2; dv integer; i integer;
BEGIN
  IF coalesce(auth.jwt()->>'role','')<>'service_role' OR p_actor IS NULL THEN
    RAISE EXCEPTION 'Confirmação exclusiva da API.' USING ERRCODE='42501'; END IF;
  SELECT * INTO u FROM public.usuarios_sistema WHERE auth_user_id=p_actor AND ativo IS TRUE AND auth_status='ATIVO';
  IF NOT FOUND THEN RAISE EXCEPTION 'Fiscal inativo.' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR u.empresa_id IS DISTINCT FROM r.empresa_id OR
     NOT atlas_private.rp_arquivos_escopo(r.empresa_id,r.obra_origem_id,r.obra_destino_id) OR
     NOT coalesce(atlas_private.rp_piloto_fiscal(u.id,r.empresa_id,r.obra_origem_id),false) THEN
    RAISE EXCEPTION 'Fiscal fora do escopo autorizado.' USING ERRCODE='42501'; END IF;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Remessa fora do piloto.' USING ERRCODE='42501'; END IF;
  IF p_dados IS NULL OR jsonb_typeof(p_dados)<>'object' THEN RAISE EXCEPTION 'Registro inválido.' USING ERRCODE='22023'; END IF;
  IF p_etapa IS NULL OR p_etapa NOT IN ('PREPARAR','CONFIRMAR') OR
     p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR
     p_dados->'confirmado' IS DISTINCT FROM 'true'::jsonb OR
     (SELECT count(*) FROM jsonb_object_keys(p_dados))<>7 THEN RAISE EXCEPTION 'Registro inválido.' USING ERRCODE='22023'; END IF;
  acao:=p_dados->>'acao'; numero:=p_dados->>'numero'; serie:=p_dados->>'serie'; chave:=p_dados->>'chave';
  pdf:=p_dados->'pdf'; xr:=nullif(p_dados->'xml','null'::jsonb);
  IF NOT atlas_private.rp_arquivo_ref_valida(pdf,'DANFE',10485760) OR
     (xr IS NOT NULL AND NOT atlas_private.rp_arquivo_ref_valida(xr,'XML',2097152)) THEN
    RAISE EXCEPTION 'Referência inválida.' USING ERRCODE='22023'; END IF;
  IF acao='PDF_TESTE' THEN
    -- Defesa independente da configuração futura: teste nunca libera obra real.
    IF r.empresa_id IS DISTINCT FROM 17 OR r.obra_origem_id IS NULL OR r.obra_destino_id IS NULL OR
       r.obra_origem_id NOT IN (22,33) OR r.obra_destino_id NOT IN (22,33) OR r.obra_origem_id=r.obra_destino_id THEN
      RAISE EXCEPTION 'PDF de teste restrito ao laboratório.' USING ERRCODE='42501'; END IF;
    IF xr IS NOT NULL OR numero IS NOT NULL OR serie IS NOT NULL OR chave IS NOT NULL THEN
      RAISE EXCEPTION 'Documento de teste não representa NF-e.' USING ERRCODE='22023'; END IF;
  ELSIF acao='VINCULAR' THEN
    IF coalesce(numero,'') !~ '^[1-9][0-9]{0,8}$' OR coalesce(serie,'') !~ '^(0|[1-9][0-9]{0,2})$' OR coalesce(chave,'') !~ '^[0-9]{44}$' THEN
      RAISE EXCEPTION 'Número, série ou chave inválidos.' USING ERRCODE='22023'; END IF;
    IF substring(chave,21,2)<>'55' OR substring(chave,23,3)::integer<>serie::integer OR substring(chave,26,9)::integer<>numero::integer THEN
      RAISE EXCEPTION 'Chave divergente.' USING ERRCODE='22023'; END IF;
    FOR i IN REVERSE 43..1 LOOP
      soma:=soma+substring(chave,i,1)::integer*peso;
      peso:=CASE WHEN peso=9 THEN 2 ELSE peso+1 END;
    END LOOP;
    dv:=11-(soma%11); IF dv>=10 THEN dv:=0; END IF;
    IF dv<>substring(chave,44,1)::integer THEN RAISE EXCEPTION 'Dígito verificador inválido.' USING ERRCODE='22023'; END IF;
  ELSE RAISE EXCEPTION 'Ação inválida.' USING ERRCODE='22023'; END IF;
  v_operacao:=encode(sha256(convert_to(jsonb_build_array(p_id,u.id,p_hash,p_dados)::text,'UTF8')),'hex');
  SELECT * INTO op FROM atlas_private.rp_arquivo_operacoes o WHERE o.remessa_id=p_id AND o.operacao=v_operacao;
  IF FOUND AND op.confirmado_em IS NOT NULL THEN
    IF f.ambiente_arquivos='dev' AND f.pdf_ref=pdf AND f.xml_ref IS NOT DISTINCT FROM xr THEN
      RETURN jsonb_build_object('confirmada',true); END IF;
    RAISE EXCEPTION 'Operação não corresponde à remessa atual.' USING ERRCODE='40001';
  END IF;
  IF r.status IS DISTINCT FROM 'AGUARDANDO_NFE' OR f.decisao IS DISTINCT FROM 'EXIGE_NFE' OR
     p_hash IS DISTINCT FROM atlas_private.rp_piloto_hash(p_id) THEN
    RAISE EXCEPTION 'Remessa alterada ou já liberada.' USING ERRCODE='40001'; END IF;
  IF p_etapa='PREPARAR' THEN
    INSERT INTO atlas_private.rp_arquivo_operacoes(remessa_id,operacao,fiscal_id,empresa_id,hash_remessa,dados)
      VALUES(p_id,v_operacao,u.id,r.empresa_id,p_hash,p_dados)
      ON CONFLICT DO NOTHING;
    RETURN jsonb_build_object('confirmada',false);
  END IF;
  IF op.remessa_id IS NULL OR op.fiscal_id<>u.id OR op.hash_remessa<>p_hash OR op.dados IS DISTINCT FROM p_dados THEN
    RAISE EXCEPTION 'Intenção de armazenamento não localizada.' USING ERRCODE='40001'; END IF;

  UPDATE atlas_private.rp_fiscal_piloto SET
    decisao=CASE WHEN acao='PDF_TESTE' THEN 'PDF_TESTE' ELSE 'NFE_EMITIDA' END,
    fiscal_id=u.id,fiscal_nome=u.nome,decidido_em=now(),hash_aprovacao=p_hash,
    numero_nfe=numero,serie_nfe=serie,chave_nfe=chave,
    ambiente_arquivos='dev',pdf_ref=pdf,xml_ref=xr
    WHERE remessa_id=p_id;
  UPDATE public.atlas_patrimonio_remessas SET status='AGUARDANDO_EXPEDICAO',updated_at=now() WHERE id=p_id;
  IF atlas_private.rp_piloto_notificar(p_id,'LIBERADO')=0 THEN
    RAISE EXCEPTION 'Não foi possível notificar o solicitante ativo; liberação não gravada.'; END IF;
  UPDATE public.notificacoes SET lida=true
    WHERE referencia_tabela='atlas_patrimonio_remessas' AND referencia_id=p_id
      AND tipo='ROMANEIO_PATRIMONIAL_ANALISE_FISCAL' AND lida IS NOT TRUE;
  UPDATE atlas_private.rp_arquivo_operacoes o SET confirmado_em=now()
    WHERE o.remessa_id=p_id AND o.operacao=v_operacao;
  RETURN jsonb_build_object('confirmada',true);
END $$;
REVOKE ALL ON FUNCTION public.atlas_rp_arquivos_registrar(bigint,uuid,text,jsonb,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.atlas_rp_arquivos_registrar(bigint,uuid,text,jsonb,text) TO service_role;

-- Auditoria de entregas autorizadas, sem armazenar o conteúdo.
CREATE TABLE atlas_private.rp_arquivo_leituras (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  remessa_id bigint NOT NULL REFERENCES atlas_private.rp_fiscal_piloto(remessa_id),
  usuario_id bigint NOT NULL REFERENCES public.usuarios_sistema(id),
  tipo text NOT NULL CHECK(tipo IN ('DANFE','XML')),
  hash text NOT NULL CHECK(hash ~ '^[a-f0-9]{64}$'),
  autorizado_em timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX rp_arquivo_leituras_remessa_idx ON atlas_private.rp_arquivo_leituras(remessa_id);
ALTER TABLE atlas_private.rp_arquivo_leituras ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON atlas_private.rp_arquivo_leituras FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.atlas_rp_arquivos_auditar_leitura(p_actor uuid,p_id bigint,p_tipo text,p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u public.usuarios_sistema%ROWTYPE; r public.atlas_patrimonio_remessas%ROWTYPE;
  f atlas_private.rp_fiscal_piloto%ROWTYPE; ref jsonb;
BEGIN
  IF coalesce(auth.jwt()->>'role','')<>'service_role' OR p_actor IS NULL THEN RAISE EXCEPTION 'Operação exclusiva da API.' USING ERRCODE='42501'; END IF;
  SELECT * INTO u FROM public.usuarios_sistema WHERE auth_user_id=p_actor AND ativo IS TRUE AND auth_status='ATIVO';
  IF NOT FOUND THEN RAISE EXCEPTION 'Usuário inativo.' USING ERRCODE='42501'; END IF;
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Remessa não autorizada.' USING ERRCODE='42501'; END IF;
  IF NOT (u.id=1 AND u.owner_sistema IS TRUE) THEN
    IF u.empresa_id IS DISTINCT FROM r.empresa_id OR NOT (
      coalesce(atlas_private.rp_piloto_fiscal(u.id,r.empresa_id,r.obra_origem_id),false) OR
      EXISTS(SELECT 1 FROM public.usuario_obras WHERE usuario_id=u.id AND obra_id IN (r.obra_origem_id,r.obra_destino_id))
    ) THEN RAISE EXCEPTION 'Remessa não autorizada.' USING ERRCODE='42501'; END IF;
  END IF;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id;
  IF NOT FOUND OR f.ambiente_arquivos IS DISTINCT FROM 'dev' OR f.decisao NOT IN ('NFE_EMITIDA','PDF_TESTE') THEN
    RAISE EXCEPTION 'Documento não autorizado.' USING ERRCODE='42501'; END IF;
  ref:=CASE p_tipo WHEN 'DANFE' THEN f.pdf_ref WHEN 'XML' THEN f.xml_ref ELSE NULL END;
  IF ref IS NULL OR ref->>'hash' IS DISTINCT FROM p_hash THEN RAISE EXCEPTION 'Documento não autorizado.' USING ERRCODE='42501'; END IF;
  INSERT INTO atlas_private.rp_arquivo_leituras(remessa_id,usuario_id,tipo,hash) VALUES(p_id,u.id,p_tipo,p_hash);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.atlas_rp_arquivos_auditar_leitura(uuid,bigint,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.atlas_rp_arquivos_auditar_leitura(uuid,bigint,text,text) TO service_role;

-- As definições abaixo foram obtidas por leitura do banco existente e
-- preservam todas as demais regras de decisão e recuperação legada.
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
  IF u.auth_status IS DISTINCT FROM 'ATIVO' OR (u.empresa_id IS DISTINCT FROM r.empresa_id AND NOT (u.id=1 AND u.owner_sistema IS TRUE)) THEN RAISE EXCEPTION 'Acesso fiscal não autorizado.' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('decisao',f.decisao,'fiscal_nome',f.fiscal_nome,'decidido_em',f.decidido_em,
    'numero_nfe',f.numero_nfe,'serie_nfe',f.serie_nfe,'chave_nfe',f.chave_nfe,'tem_pdf',(f.pdf_danfe IS NOT NULL OR f.pdf_ref IS NOT NULL),
    'ambiente_arquivos',f.ambiente_arquivos,'conferencia_manual',f.ambiente_arquivos IS NOT NULL AND f.xml_ref IS NULL AND f.decisao='NFE_EMITIDA',
    'central_fiscal_habilitada',atlas_private.rp_arquivos_escopo(r.empresa_id,r.obra_origem_id,r.obra_destino_id),
    'tem_xml',(f.xml_nfe IS NOT NULL OR f.xml_ref IS NOT NULL),'saida_em',f.saida_em,
    'permite_pdf_teste',coalesce(r.empresa_id=17 AND r.obra_origem_id IN (22,33) AND r.obra_destino_id IN (22,33) AND r.obra_origem_id<>r.obra_destino_id,false),
    'remessa',jsonb_build_object('id',r.id,'codigo',r.codigo,'empresa_id',r.empresa_id,'obra_origem_id',r.obra_origem_id,'obra_destino_id',r.obra_destino_id,'obra_origem_nome',r.obra_origem_nome,'obra_destino_nome',r.obra_destino_nome,'status',r.status,'enviado_em',r.enviado_em,'created_at',r.created_at,'enviado_por_nome',r.enviado_por_nome,'motorista',r.motorista,'veiculo',r.veiculo,'placa',r.placa),
    'itens_remessa',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'patrimonio_id',i.patrimonio_id,'codigo_qr',i.codigo_qr,'nome_bem',i.nome_bem) ORDER BY i.id) FROM public.atlas_patrimonio_remessa_itens i WHERE i.remessa_id=p_id),'[]'::jsonb),
    'dados_itens',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',p.id,'codigo_qr',p.codigo_qr,'nome_bem',p.nome_bem,'marca',p.marca,'modelo',p.modelo,
      'numero_serie',p.numero_serie,'chassi',p.chassi,'placa',p.placa,'renavam',p.renavam,
      'codigo_insumo',to_jsonb(p)->>'codigo_insumo','ncm',p.ncm,'numero_nfe',p.numero_nfe,
      'valor_bem',p.valor_bem,'valor_aquisicao',p.valor_aquisicao) ORDER BY i.id)
      FROM public.atlas_patrimonio_remessa_itens i JOIN public.patrimonio p ON p.id=i.patrimonio_id WHERE i.remessa_id=p_id),'[]'::jsonb),
    'pode_decidir',atlas_private.rp_piloto_fiscal(uid,r.empresa_id,r.obra_origem_id) AND r.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE'),
    'pode_saida',((uid=1 AND u.owner_sistema IS TRUE) OR ('PATRIMONIO_MOVIMENTAR'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
      AND EXISTS(SELECT 1 FROM public.usuario_obras WHERE usuario_id=uid AND obra_id=r.obra_origem_id))) AND r.status='AGUARDANDO_EXPEDICAO');
END $function$
;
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
  IF p_acao IN ('VINCULAR','PDF_TESTE') AND atlas_private.rp_arquivos_escopo(r.empresa_id,r.obra_origem_id,r.obra_destino_id) THEN RAISE EXCEPTION 'Envie os documentos pela Central de Arquivos.' USING ERRCODE='42501'; END IF;
  IF r.status NOT IN ('ANALISE_FISCAL','AGUARDANDO_NFE') THEN RAISE EXCEPTION 'Análise fiscal já encerrada.'; END IF;
  SELECT nome INTO nome_u FROM public.usuarios_sistema WHERE id=uid;
  IF p_acao='EXIGIR' THEN
    UPDATE atlas_private.rp_fiscal_piloto SET decisao='EXIGE_NFE',fiscal_id=uid,fiscal_nome=nome_u,decidido_em=now() WHERE remessa_id=p_id;
    UPDATE public.atlas_patrimonio_remessas SET status='AGUARDANDO_NFE',updated_at=now() WHERE id=p_id;
  ELSIF p_acao IN ('DISPENSAR','VINCULAR','PDF_TESTE') THEN
    IF p_acao='PDF_TESTE' THEN
      IF r.empresa_id IS DISTINCT FROM 17 OR r.obra_origem_id IS NULL OR r.obra_destino_id IS NULL OR r.obra_origem_id NOT IN (22,33) OR r.obra_destino_id NOT IN (22,33) OR r.obra_origem_id=r.obra_destino_id THEN
        RAISE EXCEPTION 'PDF sem XML permitido somente nas remessas entre SATH e Laboratório Atlas.' USING ERRCODE='42501';
      END IF;
      IF f.decisao<>'EXIGE_NFE' OR p_xml IS NOT NULL THEN RAISE EXCEPTION 'Fluxo de PDF de teste inválido.'; END IF;
      IF p_pdf IS NULL OR length(p_pdf)>2800000 THEN RAISE EXCEPTION 'Selecione um PDF de até 2 MB.'; END IF;
      pdf:=decode(p_pdf,'base64');
      IF octet_length(pdf)>2000000 OR substring(pdf from 1 for 5)<>convert_to('%PDF-','UTF8') THEN RAISE EXCEPTION 'PDF inválido ou muito grande.'; END IF;
    ELSIF p_acao='VINCULAR' THEN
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
    UPDATE atlas_private.rp_fiscal_piloto SET decisao=CASE WHEN p_acao='DISPENSAR' THEN 'DISPENSADA' WHEN p_acao='PDF_TESTE' THEN 'PDF_TESTE' ELSE 'NFE_EMITIDA' END,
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
END $function$
;
CREATE OR REPLACE FUNCTION public.atlas_rp_piloto_arquivo(p_id bigint, p_tipo text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE f atlas_private.rp_fiscal_piloto%ROWTYPE; uid bigint; autorizado boolean;
BEGIN
  uid:=public.atlas_romaneio_autorizar_funcionario('RP',p_id);
  SELECT EXISTS(SELECT 1 FROM public.usuarios_sistema u JOIN public.atlas_patrimonio_remessas r ON r.id=p_id
    WHERE u.id=uid AND u.auth_user_id=auth.uid() AND u.ativo IS TRUE AND u.auth_status='ATIVO'
      AND (u.empresa_id=r.empresa_id OR (u.id=1 AND u.owner_sistema IS TRUE))) INTO autorizado;
  IF NOT autorizado THEN RAISE EXCEPTION 'Acesso fiscal não autorizado.' USING ERRCODE='42501'; END IF;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id;
  IF NOT FOUND OR f.decisao NOT IN ('NFE_EMITIDA','PDF_TESTE') THEN RAISE EXCEPTION 'NF-e não vinculada.'; END IF;
  IF f.ambiente_arquivos IS NOT NULL THEN RAISE EXCEPTION 'Documento na Central de Arquivos. Atualize o sistema.' USING ERRCODE='42501'; END IF;
  IF p_tipo='PDF' THEN RETURN encode(f.pdf_danfe,'base64');
  ELSIF p_tipo='XML' AND f.xml_nfe IS NOT NULL THEN RETURN f.xml_nfe; END IF;
  RAISE EXCEPTION 'Formato inválido.';
END $function$
;

COMMIT;
-- Após autorização, somente depois de implantar e testar a API DEV:
-- UPDATE atlas_private.rp_arquivos_config SET habilitado=true WHERE id=true;
-- Desativação de novos vínculos (não apaga nem impede leitura na Central):
-- UPDATE atlas_private.rp_arquivos_config SET habilitado=false WHERE id=true;
