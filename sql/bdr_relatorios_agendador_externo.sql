CREATE FUNCTION public.bdr_relatorios_agendador_externo(
    p_executar boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
    n integer := 0;
    prox timestamptz;
BEGIN
    IF current_user <> 'service_role' THEN
        RAISE EXCEPTION 'Acesso restrito'
            USING ERRCODE='42501';
    END IF;

    IF p_executar AND EXISTS (
        SELECT 1
        FROM bdr_relatorios_privado.agendamentos
        WHERE status='ATIVO'
          AND proximo_envio<=now()
          AND coalesce(tentar_em,proximo_envio)<=now()
    ) THEN
        n:=bdr_relatorios_privado.executar_agendamentos();
    END IF;

    SELECT min(greatest(
        proximo_envio,
        coalesce(tentar_em,proximo_envio)
    ))
    INTO prox
    FROM bdr_relatorios_privado.agendamentos
    WHERE status='ATIVO';

    RETURN jsonb_build_object(
        'processados',n,
        'proximo',prox,
        'agora',now()
    );
END;
$$;

REVOKE ALL ON FUNCTION
public.bdr_relatorios_agendador_externo(boolean)
FROM PUBLIC,anon,authenticated;

GRANT EXECUTE ON FUNCTION
public.bdr_relatorios_agendador_externo(boolean)
TO service_role;

GRANT USAGE ON SCHEMA
bdr_relatorios_privado TO service_role;

GRANT SELECT (status,proximo_envio,tentar_em)
ON bdr_relatorios_privado.agendamentos
TO service_role;

GRANT EXECUTE ON FUNCTION
bdr_relatorios_privado.executar_agendamentos()
TO service_role;
