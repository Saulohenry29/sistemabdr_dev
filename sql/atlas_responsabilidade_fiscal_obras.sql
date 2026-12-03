-- Responsabilidade fiscal é independente de Obras de atuação e Obras Expedição.
CREATE TABLE atlas_private.responsabilidade_fiscal (
 usuario_id bigint PRIMARY KEY REFERENCES public.usuarios_sistema(id) ON DELETE CASCADE,
 empresa_id bigint NOT NULL REFERENCES public.empresas(id),
 modo text NOT NULL CHECK(modo IN ('TODAS','SELECIONADAS')),
 obras bigint[] NOT NULL DEFAULT '{}'::bigint[],
 testes boolean NOT NULL DEFAULT false,
 atualizado_por bigint NOT NULL REFERENCES public.usuarios_sistema(id),
 atualizado_em timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE atlas_private.responsabilidade_fiscal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON atlas_private.responsabilidade_fiscal FROM PUBLIC,anon,authenticated;
-- Configuração inicial: OWNER recebe testes; fiscais exclusivamente de teste
-- não recebem operação. Demais fiscais: operação da empresa, sem testes.
INSERT INTO atlas_private.responsabilidade_fiscal(usuario_id,empresa_id,modo,obras,testes,atualizado_por)
SELECT u.id,u.empresa_id,CASE WHEN u.id<>1 AND EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id IN (22,33)) AND NOT EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id NOT IN (22,33)) THEN 'SELECIONADAS' ELSE 'TODAS' END,
 '{}'::bigint[],
 u.id=1 OR (EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id IN (22,33)) AND NOT EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id NOT IN (22,33))),1
FROM public.usuarios_sistema u WHERE u.empresa_id=17 AND u.ativo IS TRUE AND 'EXPEDICAO_FISCAL'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes));
CREATE FUNCTION atlas_private.fiscal_escopo_permite(p_id bigint,p_empresa bigint,p_origem bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog','pg_temp' AS $$
 SELECT EXISTS(
 SELECT 1 FROM public.usuarios_sistema u JOIN public.obras o ON o.id=p_origem AND o.empresa_id=p_empresa AND o.ativo IS TRUE
 LEFT JOIN atlas_private.responsabilidade_fiscal c ON c.usuario_id=u.id AND c.empresa_id=u.empresa_id
 WHERE u.id=p_id AND u.ativo IS TRUE AND u.empresa_id=p_empresa AND u.auth_user_id IS NOT NULL AND u.auth_status='ATIVO'
 AND 'EXPEDICAO_FISCAL'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
 AND (CASE WHEN p_origem IN (22,33) THEN coalesce(c.testes,false)
 ELSE coalesce(c.modo,'TODAS')='TODAS' OR p_origem=ANY(coalesce(c.obras,'{}'::bigint[])) END))
$$;
REVOKE ALL ON FUNCTION atlas_private.fiscal_escopo_permite(bigint,bigint,bigint) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_fiscal(p_id bigint,p_empresa bigint,p_origem bigint)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO 'pg_catalog','pg_temp' AS $$
 SELECT p_empresa=17 AND p_origem IN (22,33) AND atlas_private.fiscal_escopo_permite(p_id,p_empresa,p_origem)
$$;
-- As funções administrativas abaixo são restritas ao OWNER autenticado.
CREATE FUNCTION public.atlas_fiscal_escopo_ler(p_usuario_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $$
DECLARE u public.usuarios_sistema%ROWTYPE; c atlas_private.responsabilidade_fiscal%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.usuarios_sistema WHERE id=1 AND owner_sistema IS TRUE AND ativo IS TRUE AND auth_user_id=auth.uid() AND auth_status='ATIVO') THEN RAISE EXCEPTION 'Somente OWNER pode configurar responsabilidade fiscal.' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM public.usuarios_sistema WHERE id=p_usuario_id AND ativo IS TRUE AND empresa_id IS NOT NULL AND 'EXPEDICAO_FISCAL'=ANY(atlas_private.rp_piloto_permissoes(permissoes));
 IF NOT FOUND THEN RAISE EXCEPTION 'Salve primeiro a permissão Fiscal / Romaneio e NF-e.' USING ERRCODE='22023'; END IF;
 SELECT * INTO c FROM atlas_private.responsabilidade_fiscal WHERE usuario_id=u.id AND empresa_id=u.empresa_id;
 RETURN jsonb_build_object('usuario_id',u.id,'empresa_id',u.empresa_id,'modo',coalesce(c.modo,'TODAS'),'obras',coalesce(c.obras,'{}'::bigint[]),'testes',coalesce(c.testes,false),'atualizado_em',c.atualizado_em,
 'disponiveis',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'nome',o.nome,'codigo',o.codigo_obra) ORDER BY o.nome,o.id) FROM public.obras o WHERE o.empresa_id=u.empresa_id AND o.ativo IS TRUE AND o.id NOT IN (22,33)),'[]'::jsonb));
END $$;
CREATE FUNCTION public.atlas_fiscal_escopo_salvar(p_usuario_id bigint,p_modo text,p_obras bigint[],p_testes boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','pg_temp' AS $$
DECLARE v jsonb; e bigint; ids bigint[];
BEGIN
 v:=public.atlas_fiscal_escopo_ler(p_usuario_id);
 e:=(v->>'empresa_id')::bigint;
 IF p_modo IS NULL OR p_modo NOT IN ('TODAS','SELECIONADAS') OR p_obras IS NULL OR p_testes IS NULL OR cardinality(p_obras)>10000 OR array_position(p_obras,NULL) IS NOT NULL THEN RAISE EXCEPTION 'Configuração inválida.' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_obras) i WHERE NOT EXISTS(SELECT 1 FROM public.obras o WHERE o.id=i AND o.empresa_id=e AND o.ativo IS TRUE AND o.id NOT IN (22,33))) THEN RAISE EXCEPTION 'Obra fora da empresa ou de teste.' USING ERRCODE='22023'; END IF;
 IF p_testes AND NOT EXISTS(SELECT 1 FROM public.obras o WHERE o.empresa_id=e AND o.ativo IS TRUE AND o.id IN (22,33)) THEN RAISE EXCEPTION 'Empresa sem obras de teste.' USING ERRCODE='22023'; END IF;
 SELECT coalesce(array_agg(DISTINCT i ORDER BY i),'{}'::bigint[]) INTO ids FROM unnest(p_obras) i;
 IF p_modo='TODAS' THEN ids:='{}'::bigint[]; END IF;
 IF p_modo='SELECIONADAS' AND cardinality(ids)=0 AND NOT p_testes THEN RAISE EXCEPTION 'Selecione pelo menos uma obra ou habilite testes.' USING ERRCODE='22023'; END IF;
 INSERT INTO atlas_private.responsabilidade_fiscal(usuario_id,empresa_id,modo,obras,testes,atualizado_por) VALUES(p_usuario_id,e,p_modo,ids,p_testes,1)
 ON CONFLICT(usuario_id) DO UPDATE SET empresa_id=excluded.empresa_id,modo=excluded.modo,obras=excluded.obras,testes=excluded.testes,atualizado_por=1,atualizado_em=now();
 RETURN public.atlas_fiscal_escopo_ler(p_usuario_id);
END $$;
REVOKE ALL ON FUNCTION public.atlas_fiscal_escopo_ler(bigint),public.atlas_fiscal_escopo_salvar(bigint,text,bigint[],boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_fiscal_escopo_ler(bigint),public.atlas_fiscal_escopo_salvar(bigint,text,bigint[],boolean) TO authenticated;
NOTIFY pgrst,'reload schema';
