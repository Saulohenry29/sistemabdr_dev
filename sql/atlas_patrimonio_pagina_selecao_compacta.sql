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
      AND rp.obra_origem_id IN (22,33) AND rp.obra_destino_id IN (22,33)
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
