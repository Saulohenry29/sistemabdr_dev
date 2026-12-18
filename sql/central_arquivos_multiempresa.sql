CREATE OR REPLACE FUNCTION atlas_private.rp_arquivos_escopo(
    p_empresa bigint,
    p_origem bigint,
    p_destino bigint
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog','pg_temp'
AS $function$
SELECT coalesce(
    p_empresa > 0
    AND p_origem <> p_destino
    AND EXISTS (
        SELECT 1 FROM public.obras
        WHERE id = p_origem
          AND empresa_id = p_empresa
          AND ativo IS TRUE
    )
    AND EXISTS (
        SELECT 1 FROM public.obras
        WHERE id = p_destino
          AND empresa_id = p_empresa
          AND ativo IS TRUE
    )
    AND (
        SELECT habilitado
        FROM atlas_private.rp_arquivos_config
        WHERE id = true
    ),
    false
)
$function$;

CREATE OR REPLACE FUNCTION atlas_private.rp_piloto_fiscal(
    p_id bigint,
    p_empresa bigint,
    p_origem bigint
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path TO 'pg_catalog','pg_temp'
AS $function$
SELECT atlas_private.fiscal_escopo_permite(
    p_id,p_empresa,p_origem
)
$function$;
