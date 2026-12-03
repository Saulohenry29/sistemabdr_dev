ALTER TABLE public.atlas_patrimonio_remessas DROP CONSTRAINT atlas_pat_remessa_status_ck;
ALTER TABLE public.atlas_patrimonio_remessas ADD CONSTRAINT atlas_pat_remessa_status_ck CHECK (
 status IN ('EM_TRANSITO','RECEBIDA','RECEBIDA_DIVERGENCIA','CANCELADA') OR
 (status IN ('ANALISE_FISCAL','AGUARDANDO_NFE','AGUARDANDO_EXPEDICAO') AND empresa_id=17
 AND ((obra_origem_id IN (22,33))=(obra_destino_id IN (22,33))))
);

CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_fiscal(p_id bigint, p_empresa bigint, p_origem bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 SELECT p_empresa=17 AND atlas_private.fiscal_escopo_permite(p_id,p_empresa,p_origem)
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
        AND EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id=r.obra_destino_id)
      END)
    AND NOT EXISTS(SELECT 1 FROM public.notificacoes n WHERE n.usuario_destino_id=u.id AND n.tipo=v_tipo
      AND n.referencia_tabela='atlas_patrimonio_remessas' AND n.referencia_id=p_id);
  GET DIAGNOSTICS v_qtd=ROW_COUNT;
  RETURN v_qtd;
END $function$;

CREATE OR REPLACE FUNCTION public.atlas_rp_piloto_criar(p_dados jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE o bigint:=(p_dados->>'p_obra_origem_id')::bigint; d bigint:=(p_dados->>'p_obra_destino_id')::bigint;
  uid bigint; emp bigint; nome_o text; nome_d text; nome_u text; rid bigint; qtd integer;
  pat public.patrimonio%ROWTYPE; ids bigint[]; codigo text:=btrim(p_dados->>'p_codigo'); placa text:=upper(btrim(p_dados->>'p_placa'));
BEGIN
  IF o IS NULL OR d IS NULL OR o=d THEN RAISE EXCEPTION 'Origem e destino inválidos.'; END IF;
  IF (o IN (22,33)) IS DISTINCT FROM (d IN (22,33)) THEN RAISE EXCEPTION 'Transferências entre obras de teste e operação real não são permitidas.'; END IF;
  uid:=atlas_private.rp_piloto_operador(o);
  IF NOT (uid=1 OR EXISTS(SELECT 1 FROM public.usuario_obras WHERE usuario_id=uid AND obra_id=d)
    OR EXISTS(SELECT 1 FROM public.usuarios_sistema u WHERE u.id=uid AND ('EXPEDICAO_OBRA_'||d)=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))))
    THEN RAISE EXCEPTION 'Destino não autorizado.'; END IF;
  SELECT empresa_id,nome INTO emp,nome_o FROM public.obras WHERE id=o AND ativo IS TRUE;
  SELECT nome INTO nome_d FROM public.obras WHERE id=d AND empresa_id=emp AND ativo IS TRUE;
  IF emp IS DISTINCT FROM 17 OR NOT EXISTS(SELECT 1 FROM public.usuarios_sistema WHERE id=uid AND empresa_id=emp AND auth_status='ATIVO') THEN RAISE EXCEPTION 'Empresa de origem ou acesso seguro inválido.'; END IF;
  SELECT nome INTO nome_u FROM public.usuarios_sistema WHERE id=uid;
  IF emp IS NULL OR nome_d IS NULL OR codigo IS NULL OR codigo !~ '^RP-[0-9]{8}-[0-9]{6}$'
    OR placa IS NULL OR placa !~ '^[A-Z]{3}-?[0-9][A-Z0-9][0-9]{2}$' OR nullif(btrim(p_dados->>'p_motorista'),'') IS NULL
    THEN RAISE EXCEPTION 'Confira o código, as obras e os dados do transporte.'; END IF;
  IF jsonb_typeof(p_dados->'p_itens') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Selecione os patrimônios.'; END IF;
  qtd:=jsonb_array_length(p_dados->'p_itens');
  IF qtd NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Selecione de 1 a 1000 patrimônios.'; END IF;
  SELECT array_agg(DISTINCT (x->>'patrimonio_id')::bigint ORDER BY (x->>'patrimonio_id')::bigint)
    INTO ids FROM jsonb_array_elements(p_dados->'p_itens') x;
  IF cardinality(ids)<>qtd OR array_position(ids,NULL::bigint) IS NOT NULL THEN RAISE EXCEPTION 'Itens duplicados ou inválidos.'; END IF;
  PERFORM 1 FROM public.patrimonio WHERE id=ANY(ids) ORDER BY id FOR UPDATE;
  IF (SELECT count(*) FROM public.patrimonio WHERE id=ANY(ids) AND obra_id=o AND empresa_id=emp AND ativo IS TRUE AND status IN ('ESTOQUE','EM_USO'))<>qtd
    THEN RAISE EXCEPTION 'Há patrimônio indisponível, reservado ou fora da origem/empresa.'; END IF;
  INSERT INTO public.atlas_patrimonio_remessas(codigo,empresa_id,obra_origem_id,obra_destino_id,obra_origem_nome,obra_destino_nome,status,
    enviado_por_id,enviado_por_nome,motorista,veiculo,placa,observacao,total_itens)
    VALUES(codigo,emp,o,d,nome_o,nome_d,'ANALISE_FISCAL',uid,nome_u,btrim(p_dados->>'p_motorista'),
      nullif(btrim(p_dados->>'p_veiculo'),''),placa,nullif(btrim(p_dados->>'p_observacao'),''),qtd) RETURNING id INTO rid;
  FOR pat IN SELECT * FROM public.patrimonio WHERE id=ANY(ids) ORDER BY id LOOP
    INSERT INTO public.atlas_patrimonio_remessa_itens(remessa_id,patrimonio_id,codigo_qr,nome_bem,status_origem)
      VALUES(rid,pat.id,pat.codigo_qr,pat.nome_bem,pat.status);
    UPDATE public.patrimonio SET status='RESERVADO' WHERE id=pat.id;
    INSERT INTO public.movimentacoes(patrimonio_id,empresa_id,obra_origem_id,obra_destino_id,tipo,status_anterior,status_novo,observacao,usuario,data_movimentacao)
      VALUES(pat.id,emp,o,d,'REMESSA_PATRIMONIAL_ANALISE_FISCAL',pat.status,'RESERVADO','Remessa '||codigo||' · Análise Fiscal',nome_u,now() AT TIME ZONE 'America/Cuiaba');
  END LOOP;
  INSERT INTO atlas_private.rp_fiscal_piloto(remessa_id) VALUES(rid);
  IF atlas_private.rp_piloto_notificar(rid,'FISCAL')=0 THEN
    RAISE EXCEPTION 'Nenhum fiscal ativo autorizado para a obra de origem. Configure a responsabilidade fiscal em Usuários. A transferência não foi criada.';
  END IF;
  RETURN rid;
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
    WHERE r.id=p_id AND r.empresa_id=17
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
END $function$;

CREATE OR REPLACE FUNCTION public.atlas_patrimonio_pagina(p_pagina integer DEFAULT 1, p_busca text DEFAULT ''::text, p_obra text DEFAULT ''::text, p_status text DEFAULT ''::text, p_tipo text DEFAULT ''::text, p_cadastrador text DEFAULT ''::text, p_antigo boolean DEFAULT false, p_inativos boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE
  v_usuario bigint := public.atlas_usuario_id();
  v_owner boolean;
  v_nome text;
  v_permissoes text;
  v_busca text;
  v_saida jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_usuario IS NULL THEN
    RAISE EXCEPTION 'Sessao segura obrigatoria.' USING ERRCODE='42501';
  END IF;
  SELECT (u.id=1 AND u.owner_sistema IS TRUE), btrim(coalesce(u.nome,'')),coalesce(u.permissoes,'')
    INTO v_owner,v_nome,v_permissoes FROM public.usuarios_sistema u
    WHERE u.id=v_usuario AND u.auth_user_id=auth.uid() AND u.ativo IS TRUE;
  IF NOT FOUND OR (NOT v_owner AND NOT EXISTS(
    SELECT 1 FROM regexp_split_to_table(upper(v_permissoes),'[,;|]') t WHERE btrim(t) IN ('PATRIMONIO_VER','PATRIMONIO')))
  THEN RAISE EXCEPTION 'Sem permissao para consultar patrimonio.' USING ERRCODE='42501'; END IF;
  IF p_inativos IS TRUE AND NOT v_owner THEN RAISE EXCEPTION 'Sem permissao para inativos.' USING ERRCODE='42501'; END IF;
  IF p_pagina IS NULL OR p_pagina< -1 OR p_pagina>100000 OR p_antigo IS NULL OR p_inativos IS NULL
    OR p_busca IS NULL OR length(p_busca)>500 OR p_obra IS NULL OR (p_obra<>'' AND p_obra !~ '^[1-9][0-9]{0,18}$')
    OR p_status IS NULL OR length(p_status)>100 OR p_tipo IS NULL OR length(p_tipo)>100 OR p_cadastrador IS NULL OR length(p_cadastrador)>200
  THEN RAISE EXCEPTION 'Filtros invalidos.' USING ERRCODE='22023'; END IF;
  v_busca := regexp_replace(lower(normalize(p_busca,NFD)),'[^a-z0-9]','','g');
  WITH base AS MATERIALIZED (
    SELECT p.* FROM public.patrimonio p
    WHERE (v_owner OR EXISTS (SELECT 1 FROM public.usuario_obras uo WHERE uo.usuario_id=v_usuario AND uo.obra_id=p.obra_id))
      AND (CASE WHEN p_inativos THEN p.ativo IS FALSE ELSE p.ativo <> false AND upper(btrim(coalesce(p.status,''))) <> 'INATIVO' END)
  ), remessas AS MATERIALIZED (
    SELECT DISTINCT ON (i.patrimonio_id) i.patrimonio_id,
      CASE WHEN r.status='AGUARDANDO_RETIRADA' THEN 'EM_TRANSFERENCIA' ELSE 'EM_TRANSITO' END AS status_contextual,
      jsonb_build_object('id',r.id,'status',r.status,'obra_origem_id',r.obra_origem_id,'obra_destino_id',r.obra_destino_id,'obra_nome',r.obra_nome,'codigo',r.codigo,
        'obra_origem_nome',coalesce(nullif(oo.nome,''),oo.codigo_obra),
        'obra_destino_nome',coalesce(nullif(r.obra_nome,''),nullif(od.nome,''),od.codigo_obra)) AS remessa
    FROM public.itens_retirada i JOIN base b ON b.id=i.patrimonio_id
    JOIN public.pedidos_retirada r ON r.id=i.pedido_id
    LEFT JOIN public.obras oo ON oo.id=r.obra_origem_id
    LEFT JOIN public.obras od ON od.id=r.obra_destino_id
    WHERE r.status IN ('AGUARDANDO_RETIRADA','EM_TRANSITO','AGUARDANDO_CONFERENCIA')
    ORDER BY i.patrimonio_id,i.id DESC
  ), rp_ativas AS MATERIALIZED (
    SELECT DISTINCT ON (i.patrimonio_id) i.patrimonio_id, rp.status AS rp_etapa
    FROM public.atlas_patrimonio_remessa_itens i JOIN base b ON b.id=i.patrimonio_id
    JOIN public.atlas_patrimonio_remessas rp ON rp.id=i.remessa_id
    WHERE b.status='RESERVADO' AND rp.obra_origem_id=b.obra_id
      AND rp.empresa_id=17
      AND rp.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE','AGUARDANDO_EXPEDICAO')
    ORDER BY i.patrimonio_id,rp.id DESC
  ), contexto AS MATERIALIZED (
    SELECT b.*,coalesce(r.status_contextual,b.status) AS status_exibido,r.remessa,rp.rp_etapa,
      CASE WHEN position(' ' in v_nome)>0 AND lower(btrim(coalesce(b.usuario_cadastro,'')))=lower(split_part(v_nome,' ',1)) THEN v_nome ELSE btrim(coalesce(b.usuario_cadastro,'')) END AS cadastrador
    FROM base b LEFT JOIN remessas r ON r.patrimonio_id=b.id
      LEFT JOIN rp_ativas rp ON rp.patrimonio_id=b.id
  ), termos AS (
    SELECT DISTINCT regexp_replace(lower(normalize(t,NFD)),'[^a-z0-9]','','g') AS termo
    FROM regexp_split_to_table(btrim(coalesce(p_busca,'')),'\s+') t
    WHERE regexp_replace(lower(normalize(t,NFD)),'[^a-z0-9]','','g')<>''
  ), filtrados AS MATERIALIZED (
    SELECT c.*,coalesce(busca.pontos,0) AS pontos, busca.rotulo
    FROM contexto c
    LEFT JOIN LATERAL (
      SELECT f.rotulo, CASE WHEN f.normalizado=v_busca THEN f.peso+30
        WHEN starts_with(f.normalizado,v_busca) THEN f.peso+20
        WHEN strpos(f.normalizado,v_busca)>0 THEN f.peso+10
        WHEN NOT EXISTS(SELECT 1 FROM termos t WHERE strpos(f.normalizado,t.termo)=0) THEN f.peso+5
        ELSE f.peso END AS pontos
      FROM (
        SELECT x.rotulo,x.peso,x.ordem,regexp_replace(lower(normalize(coalesce(x.valor,''),NFD)),'[^a-z0-9]','','g') normalizado
        FROM (VALUES
          ('Nome',100,1,c.nome_bem),('Código PAT',85,2,c.codigo_qr),('Código antigo',80,3,c.codigo_antigo),('Código',75,4,c.codigo_bem),
          ('Número de série',70,5,c.numero_serie),('Placa',70,6,c.placa),('Chassi',70,7,c.chassi),('NF-e',65,8,c.numero_nfe),
          ('CNPJ do fornecedor',85,9,c.fornecedor_cnpj),('Fornecedor',70,10,c.fornecedor),('Chave NF-e',90,11,c.chave_nfe),('NCM',60,12,c.ncm),
          ('Marca',55,13,c.marca),('Modelo',55,14,c.modelo),('Obra / setor',25,15,c.localizacao),('Cadastrador',20,16,c.usuario_cadastro),
          ('Outros dados',10,17,concat_ws(' ',c.tipo_item,c.tipo_outro,c.status_exibido,c.renavam,c.cor,c.combustivel,c.ano_fabricacao,c.ano_modelo,c.horimetro,c.quilometragem,c.estado_conservacao,c.observacao,c.origem_cadastro,c.valor_bem))
        ) x(rotulo,peso,ordem,valor)
      ) f
      WHERE v_busca<>'' AND EXISTS(SELECT 1 FROM termos t WHERE strpos(f.normalizado,t.termo)>0)
      ORDER BY pontos DESC,f.ordem LIMIT 1
    ) busca ON true
    WHERE (p_obra='' OR c.obra_id::text=p_obra)
      AND (p_status='' OR coalesce(c.rp_etapa,c.status_exibido)=p_status OR (p_status='RESERVADO' AND c.status='RESERVADO'))
      AND (p_tipo='' OR c.tipo_item=p_tipo)
      AND (p_cadastrador='' OR c.cadastrador=p_cadastrador)
      AND (NOT p_antigo OR btrim(coalesce(c.codigo_antigo,''))<>'')
      AND (v_busca='' OR NOT EXISTS(SELECT 1 FROM termos t WHERE NOT EXISTS (
        SELECT 1 FROM unnest(ARRAY[c.nome_bem,c.codigo_qr,c.codigo_antigo,c.codigo_bem,c.numero_serie,c.placa,c.chassi,c.numero_nfe,c.fornecedor_cnpj,c.fornecedor,c.chave_nfe,c.ncm,c.marca,c.modelo,c.localizacao,c.usuario_cadastro,
        concat_ws(' ',c.tipo_item,c.tipo_outro,c.status_exibido,c.renavam,c.cor,c.combustivel,c.ano_fabricacao,c.ano_modelo,c.horimetro,c.quilometragem,c.estado_conservacao,c.observacao,c.origem_cadastro,c.valor_bem)]) campo
        WHERE strpos(regexp_replace(lower(normalize(coalesce(campo,''),NFD)),'[^a-z0-9]','','g'),t.termo)>0)))
  ), pagina AS (
    SELECT * FROM filtrados ORDER BY pontos DESC,coalesce(data_cadastro,created_at) DESC NULLS LAST,id DESC
    -- Página zero: seleção integral, em uma única leitura consistente.
    OFFSET (greatest(p_pagina::bigint-1,0)*30)
    LIMIT (CASE WHEN p_pagina<=0 THEN 10000 ELSE 30 END)
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM filtrados),'total_geral',(SELECT count(*) FROM base),
    'pagina',p_pagina,'limite',CASE WHEN p_pagina<=0 THEN 10000 ELSE 30 END,
    'cadastradores',CASE WHEN p_pagina<=0 THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.cadastrador,n.obra_id) FROM (SELECT DISTINCT cadastrador,obra_id FROM contexto WHERE cadastrador<>'' AND obra_id IS NOT NULL) n),'[]'::jsonb) END,
    'itens',CASE WHEN p_pagina=-1 THEN '[]'::jsonb ELSE coalesce((SELECT jsonb_agg((to_jsonb(p) - ARRAY['status_exibido','remessa','cadastrador','pontos','rotulo','rp_etapa']) || jsonb_build_object('status',p.status_exibido,'__atlas_rp_status',p.rp_etapa,'__atlas_remessa',p.remessa,'__atlas_busca_rotulo',p.rotulo) ORDER BY pontos DESC,coalesce(data_cadastro,created_at) DESC NULLS LAST,id DESC) FROM pagina p),'[]'::jsonb) END) ||
    CASE WHEN p_pagina=-1 THEN jsonb_build_object(
      'formato','colunas_v1',
      'colunas',to_jsonb(ARRAY['id','nome_bem','descricao','marca','modelo','numero_serie','codigo_bem','etiqueta','tipo_item','valor_aquisicao','data_compra','fornecedor','departamento','localizacao','responsavel','status','created_at','codigo_qr','produto_id','empresa_id','localizacao_id','data_cadastro','triagem_id','placa','ano','cor','tipo_veiculo','horimetro','potencia','categoria','observacao','combustivel','ano_fabricacao','obra_id','sequencial','codigo_antigo','origem_cadastro','estado_conservacao','valor_bem','tipo_outro','usuario_cadastro','codigo_centro_custo','codigo_insumo','codigo_modelo','ano_modelo','chassi','ativo','quilometragem','endereco_estoque','renavam','ncm','numero_nfe','fornecedor_cnpj','data_emissao_nfe','chave_nfe','__atlas_rp_status','__atlas_remessa','__atlas_busca_rotulo']),
      'linhas',coalesce((SELECT jsonb_agg(jsonb_build_array(p."id",p."nome_bem",p."descricao",p."marca",p."modelo",p."numero_serie",p."codigo_bem",p."etiqueta",p."tipo_item",p."valor_aquisicao",p."data_compra",p."fornecedor",p."departamento",p."localizacao",p."responsavel",p.status_exibido,p."created_at",p."codigo_qr",p."produto_id",p."empresa_id",p."localizacao_id",p."data_cadastro",p."triagem_id",p."placa",p."ano",p."cor",p."tipo_veiculo",p."horimetro",p."potencia",p."categoria",p."observacao",p."combustivel",p."ano_fabricacao",p."obra_id",p."sequencial",p."codigo_antigo",p."origem_cadastro",p."estado_conservacao",p."valor_bem",p."tipo_outro",p."usuario_cadastro",p."codigo_centro_custo",p."codigo_insumo",p."codigo_modelo",p."ano_modelo",p."chassi",p."ativo",p."quilometragem",p."endereco_estoque",p."renavam",p."ncm",p."numero_nfe",p."fornecedor_cnpj",p."data_emissao_nfe",p."chave_nfe",p.rp_etapa,p.remessa,p.rotulo) ORDER BY pontos DESC,coalesce(data_cadastro,created_at) DESC NULLS LAST,id DESC) FROM pagina p),'[]'::jsonb)
    ) ELSE '{}'::jsonb END INTO v_saida;
  RETURN v_saida;
END;
$function$;

CREATE FUNCTION public.atlas_rp_fiscal_pendentes()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'codigo',r.codigo,'empresa_id',r.empresa_id,'obra_origem_id',r.obra_origem_id,'obra_destino_id',r.obra_destino_id,'obra_origem_nome',r.obra_origem_nome,'obra_destino_nome',r.obra_destino_nome,'status',r.status,'enviado_por_id',r.enviado_por_id,'enviado_por_nome',r.enviado_por_nome,'enviado_em',r.enviado_em,'created_at',r.created_at,'total_itens',r.total_itens) ORDER BY r.id DESC),'[]'::jsonb)
 FROM public.usuarios_sistema u JOIN public.atlas_patrimonio_remessas r ON r.empresa_id=u.empresa_id
 JOIN atlas_private.rp_fiscal_piloto f ON f.remessa_id=r.id
 WHERE auth.uid() IS NOT NULL AND u.auth_user_id=auth.uid() AND u.ativo IS TRUE AND u.auth_status='ATIVO'
 AND r.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE') AND atlas_private.rp_piloto_fiscal(u.id,r.empresa_id,r.obra_origem_id)
$$;
REVOKE ALL ON FUNCTION public.atlas_rp_fiscal_pendentes() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_rp_fiscal_pendentes() TO authenticated;
NOTIFY pgrst,'reload schema';
