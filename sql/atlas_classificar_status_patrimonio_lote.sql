CREATE OR REPLACE FUNCTION public.atlas_classificar_status_patrimonio_lote(p_itens jsonb, p_obra_id bigint, p_status_novo text, p_observacao text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_usuario public.usuarios_sistema%rowtype;
  v_permissoes text[];
  p_ids bigint[];
  v_total integer;
  v_mudancas integer;
  v_validos integer;
  v_alterados integer;
  v_historicos integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sessão autenticada obrigatória.'; END IF;
  SELECT * INTO STRICT v_usuario FROM public.usuarios_sistema
    WHERE auth_user_id=auth.uid() AND ativo IS TRUE;
  v_permissoes := pg_catalog.regexp_split_to_array(pg_catalog.upper(pg_catalog.btrim(coalesce(v_usuario.permissoes,''))), '[[:space:]]*,[[:space:]]*');
  IF NOT ((v_usuario.id=1 AND v_usuario.owner_sistema IS TRUE)
    OR coalesce(v_permissoes && ARRAY['PATRIMONIO_MOVIMENTAR','ALTERAR_STATUS','MOVIMENTAR_PATRIMONIO'],false)
    OR (pg_catalog.upper(coalesce(v_usuario.perfil,'')) IN ('MASTER','ADMIN') AND coalesce(pg_catalog.btrim(v_usuario.permissoes),'')=''))
  THEN RAISE EXCEPTION 'Sem permissão para movimentar patrimônio.'; END IF;
  IF p_obra_id IS NOT NULL AND NOT coalesce(public.atlas_tem_acesso_obra(p_obra_id),false)
  THEN RAISE EXCEPTION 'Sem acesso à obra informada.'; END IF;
  IF p_itens IS NULL OR pg_catalog.jsonb_typeof(p_itens)<>'array' THEN RAISE EXCEPTION 'Seleção inválida.'; END IF;
  v_total:=pg_catalog.jsonb_array_length(p_itens);
  IF v_total NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'Selecione de 1 a 1.000 patrimônios.'; END IF;
  SELECT pg_catalog.array_agg(i.id) INTO p_ids FROM pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text);
  IF pg_catalog.array_position(p_ids,NULL) IS NOT NULL
    OR (SELECT count(DISTINCT x) FROM pg_catalog.unnest(p_ids) x)<>v_total
    OR EXISTS(SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) WHERE i.status IS NULL OR i.status NOT IN ('ESTOQUE','EM_USO','MANUTENCAO'))
    OR p_status_novo IS NULL OR p_status_novo NOT IN ('ESTOQUE','EM_USO','MANUTENCAO','BAIXADO')
  THEN RAISE EXCEPTION 'Seleção ou status inválido.'; END IF;
  SELECT count(*) INTO v_mudancas FROM pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) WHERE i.status<>p_status_novo;
  IF v_mudancas=0 THEN RAISE EXCEPTION 'Todos os itens já estão no status escolhido.'; END IF;
  -- Clientes antigos continuam usando p_observacao. O novo cliente pode informar observação por item.
  IF EXISTS(SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text,observacao text,motivo_baixa text)
    WHERE i.status<>p_status_novo AND pg_catalog.length(pg_catalog.btrim(coalesce(i.observacao,p_observacao,''))) NOT BETWEEN 5 AND 500)
  THEN RAISE EXCEPTION 'Informe uma justificativa de 5 a 500 caracteres para cada patrimônio alterado.'; END IF;
  IF p_status_novo='BAIXADO' AND EXISTS(SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text,motivo_baixa text)
    WHERE i.status<>p_status_novo AND coalesce(i.motivo_baixa,'') NOT IN ('Descarte / Inservível','Sucata','Avaria sem recuperação','Perda','Extravio','Outro'))
  THEN RAISE EXCEPTION 'Informe um motivo de baixa válido para cada patrimônio.'; END IF;

  -- Revalida a seleção e bloqueia os registros em ordem determinística.
  PERFORM p.id FROM public.patrimonio p WHERE p.id=ANY(p_ids) ORDER BY p.id FOR UPDATE;
  SELECT count(*) INTO v_validos FROM public.patrimonio p
    JOIN pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) ON i.id=p.id AND i.status=p.status
    WHERE p.ativo IS TRUE
      AND p.obra_id IS NOT NULL
      AND coalesce(public.atlas_tem_acesso_obra(p.obra_id),false)
      AND (p_obra_id IS NULL OR p.obra_id=p_obra_id)
      AND EXISTS(SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_itens) x(id bigint,obra_id bigint)
        WHERE x.id=p.id AND (CASE WHEN p_obra_id IS NULL THEN x.obra_id=p.obra_id ELSE x.obra_id IS NULL OR x.obra_id=p.obra_id END));
  IF v_validos<>v_total THEN RAISE EXCEPTION 'A seleção mudou ou contém patrimônio não permitido. Atualize a lista.'; END IF;

  SELECT pg_catalog.array_agg(i.id) INTO p_ids FROM pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text) WHERE i.status<>p_status_novo;
  IF EXISTS (
    SELECT 1 FROM public.itens_retirada i JOIN public.pedidos_retirada r ON r.id=i.pedido_id
    WHERE i.patrimonio_id=ANY(p_ids) AND coalesce(i.status,'') NOT IN ('CANCELADO','CANCELADA')
      AND coalesce(r.status,'') NOT IN ('CANCELADO','CANCELADA','NEGADO','RECUSADO','ENTREGUE','RECEBIDO','RECEBIDO_COM_DIVERGENCIA')
  ) OR EXISTS (
    SELECT 1 FROM public.atlas_patrimonio_remessa_itens i JOIN public.atlas_patrimonio_remessas r ON r.id=i.remessa_id
    WHERE i.patrimonio_id=ANY(p_ids) AND coalesce(r.status,'') NOT IN ('CANCELADA','CANCELADO','RECEBIDA','RECEBIDA_DIVERGENCIA')
  ) OR EXISTS (
    SELECT 1 FROM public.manutencoes_patrimonio m WHERE m.patrimonio_id=ANY(p_ids)
      AND coalesce(m.status,'') NOT IN ('FECHADA','FINALIZADA','CANCELADA','CANCELADO','CONCLUIDA','CONCLUIDO','ENCERRADA','ENCERRADO','FINALIZADO','RECEBIDO')
  ) THEN RAISE EXCEPTION 'O lote contém patrimônio vinculado a transferência, expedição ou manutenção em aberto.'; END IF;

  WITH alterados AS (
    UPDATE public.patrimonio p SET status=p_status_novo
    FROM pg_catalog.jsonb_to_recordset(p_itens) i(id bigint,status text,observacao text,motivo_baixa text)
    WHERE p.id=i.id AND p.id=ANY(p_ids) AND (p_obra_id IS NULL OR p.obra_id=p_obra_id) AND coalesce(public.atlas_tem_acesso_obra(p.obra_id),false) AND p.ativo IS TRUE AND p.status=i.status
    RETURNING p.id,p.empresa_id,p.obra_id,i.status AS status_anterior,
      pg_catalog.btrim(coalesce(i.observacao,p_observacao,'')) AS justificativa,i.motivo_baixa
  ), historicos AS (
    INSERT INTO public.movimentacoes(patrimonio_id,empresa_id,obra_origem_id,obra_destino_id,tipo,status_anterior,status_novo,observacao,usuario,data_movimentacao)
    SELECT a.id,a.empresa_id,a.obra_id,a.obra_id,'ALTERACAO_STATUS',a.status_anterior,p_status_novo,
      CASE WHEN p_status_novo='BAIXADO' THEN '[LOTE] [BAIXA: '||a.motivo_baixa||'] ' ELSE '[LOTE] ' END||a.justificativa,
      coalesce(v_usuario.nome,v_usuario.usuario,'Usuário')||' (ID '||v_usuario.id||')',
      pg_catalog.timezone('America/Cuiaba',pg_catalog.now())
    FROM alterados a RETURNING id
  )
  SELECT (SELECT count(*) FROM alterados),(SELECT count(*) FROM historicos) INTO v_alterados,v_historicos;
  IF v_alterados<>v_mudancas OR v_historicos<>v_mudancas THEN RAISE EXCEPTION 'Alteração incompleta. Operação revertida.'; END IF;
  RETURN v_alterados;
END;
$function$;
