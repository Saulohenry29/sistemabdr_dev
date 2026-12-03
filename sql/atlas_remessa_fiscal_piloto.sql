-- Atlas / remessa patrimonial: piloto fiscal entre SATH e Laboratório.
-- Instalação aditiva. Não altera remessas antigas nem substitui RPCs legadas.
-- Liberar outras obras exige revisão explícita das permissões e do recebimento.
ALTER TABLE public.atlas_patrimonio_remessas
  DROP CONSTRAINT atlas_pat_remessa_status_ck,
  ADD CONSTRAINT atlas_pat_remessa_status_ck CHECK (status IN
    ('EM_TRANSITO','RECEBIDA','RECEBIDA_DIVERGENCIA','CANCELADA')
    OR (status IN ('ANALISE_FISCAL','AGUARDANDO_NFE','AGUARDANDO_EXPEDICAO')
        AND obra_origem_id IN (22,33) AND obra_destino_id IN (22,33)));

CREATE TABLE atlas_private.rp_fiscal_piloto (
  remessa_id bigint PRIMARY KEY REFERENCES public.atlas_patrimonio_remessas(id),
  decisao text NOT NULL DEFAULT 'PENDENTE' CHECK (decisao IN ('PENDENTE','EXIGE_NFE','DISPENSADA','NFE_EMITIDA')),
  fiscal_id bigint REFERENCES public.usuarios_sistema(id),
  fiscal_nome text, decidido_em timestamptz, hash_aprovacao text,
  numero_nfe text, serie_nfe text, chave_nfe text, xml_nfe text, pdf_danfe bytea,
  saida_em timestamptz, saida_por_id bigint REFERENCES public.usuarios_sistema(id),
  CONSTRAINT rp_piloto_documentos_ck CHECK (decisao <> 'NFE_EMITIDA' OR
    (numero_nfe IS NOT NULL AND serie_nfe IS NOT NULL AND chave_nfe IS NOT NULL AND xml_nfe IS NOT NULL AND pdf_danfe IS NOT NULL))
);
ALTER TABLE atlas_private.rp_fiscal_piloto ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON atlas_private.rp_fiscal_piloto FROM PUBLIC, anon, authenticated;

CREATE FUNCTION atlas_private.rp_piloto_permissoes(p text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT regexp_split_to_array(upper(regexp_replace(coalesce(p,''),'[[:space:]]','','g')),'[,;|]')
$$;
CREATE FUNCTION atlas_private.rp_piloto_operador(p_obra bigint) RETURNS bigint
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE u public.usuarios_sistema%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Entre com acesso seguro.'; END IF;
  SELECT * INTO u FROM public.usuarios_sistema WHERE auth_user_id=auth.uid() AND ativo IS TRUE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Usuário não autorizado.'; END IF;
  IF u.id=1 AND u.owner_sistema IS TRUE THEN RETURN u.id; END IF;
  IF NOT ('PATRIMONIO_MOVIMENTAR'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes)))
     OR NOT EXISTS (SELECT 1 FROM public.usuario_obras WHERE usuario_id=u.id AND obra_id=p_obra)
  THEN RAISE EXCEPTION 'Sem permissão de movimentação na obra.'; END IF;
  RETURN u.id;
END $$;
CREATE FUNCTION atlas_private.rp_piloto_fiscal(p_id bigint,p_empresa bigint,p_origem bigint) RETURNS boolean
LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT EXISTS (SELECT 1 FROM public.usuarios_sistema u WHERE u.id=p_id AND u.ativo IS TRUE AND
    ((u.id=1 AND u.owner_sistema IS TRUE) OR
      (u.empresa_id=p_empresa AND 'EXPEDICAO_FISCAL'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
       AND EXISTS (SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id=p_origem))))
$$;
CREATE FUNCTION atlas_private.rp_piloto_hash(p_id bigint) RETURNS text
LANGUAGE sql STABLE SET search_path TO 'pg_catalog', 'pg_temp' AS $$
  SELECT encode(sha256(convert_to(public.atlas_romaneio_documento_hash('RP',p_id) || coalesce(
    (SELECT jsonb_agg(jsonb_build_array(item_id,valor_base,quantidade,aplicar_desconto) ORDER BY item_id)::text
     FROM public.atlas_romaneio_valores_fiscais WHERE documento_tipo='RP' AND documento_id=p_id),'[]'),'UTF8')),'hex')
$$;

-- Fila operacional: não retorna cadastro de usuários ao cliente.
-- Inclui o solicitante se ele também for responsável fiscal. Não é aviso da própria ação,
-- é uma nova tarefa. Trava da remessa e deduplicação garantem uma notificação por tarefa.
CREATE FUNCTION atlas_private.rp_piloto_notificar(p_id bigint,p_etapa text) RETURNS integer
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'pg_temp' AS $$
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
        AND 'EXPEDICAO_FISCAL'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
        AND 'RECEBER_NOTIFICACOES'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
        AND EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id=r.obra_origem_id)
      WHEN p_etapa='LIBERADO' THEN u.id=r.enviado_por_id
      ELSE 'PATRIMONIO_MOVIMENTAR'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
        AND 'RECEBER_NOTIFICACOES'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
        AND EXISTS(SELECT 1 FROM public.usuario_obras v WHERE v.usuario_id=u.id AND v.obra_id=r.obra_destino_id)
      END)
    AND NOT EXISTS(SELECT 1 FROM public.notificacoes n WHERE n.usuario_destino_id=u.id AND n.tipo=v_tipo
      AND n.referencia_tabela='atlas_patrimonio_remessas' AND n.referencia_id=p_id);
  GET DIAGNOSTICS v_qtd=ROW_COUNT;
  RETURN v_qtd;
END $$;

CREATE FUNCTION public.atlas_rp_piloto_criar(p_dados jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE o bigint:=(p_dados->>'p_obra_origem_id')::bigint; d bigint:=(p_dados->>'p_obra_destino_id')::bigint;
  uid bigint; emp bigint; nome_o text; nome_d text; nome_u text; rid bigint; qtd integer;
  pat public.patrimonio%ROWTYPE; ids bigint[]; codigo text:=btrim(p_dados->>'p_codigo'); placa text:=upper(btrim(p_dados->>'p_placa'));
BEGIN
  IF o IS NULL OR d IS NULL OR o=d OR o NOT IN (22,33) OR d NOT IN (22,33) THEN RAISE EXCEPTION 'Piloto restrito à SATH e ao Laboratório Atlas.'; END IF;
  uid:=atlas_private.rp_piloto_operador(o);
  IF NOT (uid=1 OR EXISTS(SELECT 1 FROM public.usuario_obras WHERE usuario_id=uid AND obra_id=d)
    OR EXISTS(SELECT 1 FROM public.usuarios_sistema u WHERE u.id=uid AND ('EXPEDICAO_OBRA_'||d)=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))))
    THEN RAISE EXCEPTION 'Destino não autorizado.'; END IF;
  SELECT empresa_id,nome INTO emp,nome_o FROM public.obras WHERE id=o AND ativo IS TRUE;
  SELECT nome INTO nome_d FROM public.obras WHERE id=d AND ativo IS TRUE;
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
    RAISE EXCEPTION 'Nenhum fiscal ativo da empresa de origem com acesso à obra e notificações habilitadas. A transferência não foi criada.';
  END IF;
  RETURN rid;
END $$;

CREATE FUNCTION public.atlas_rp_piloto_ler(p_id bigint) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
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
    'pode_decidir',atlas_private.rp_piloto_fiscal(uid,r.empresa_id,r.obra_origem_id) AND r.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE'),
    'pode_saida',((uid=1 AND u.owner_sistema IS TRUE) OR ('PATRIMONIO_MOVIMENTAR'=ANY(atlas_private.rp_piloto_permissoes(u.permissoes))
      AND EXISTS(SELECT 1 FROM public.usuario_obras WHERE usuario_id=uid AND obra_id=r.obra_origem_id))) AND r.status='AGUARDANDO_EXPEDICAO');
END $$;

CREATE FUNCTION public.atlas_rp_piloto_decidir(p_id bigint,p_acao text,p_xml text DEFAULT NULL,p_pdf text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE uid bigint; r public.atlas_patrimonio_remessas%ROWTYPE; f atlas_private.rp_fiscal_piloto%ROWTYPE; nome_u text;
  doc xml; ns text[][]:=ARRAY[ARRAY['n','http://www.portalfiscal.inf.br/nfe']];
  numero text; serie text; chave text; chave_doc text; cstat text; pdf bytea;
BEGIN
  uid:=public.atlas_romaneio_autorizar_funcionario('RP',p_id);
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id FOR UPDATE;
  IF NOT FOUND OR NOT atlas_private.rp_piloto_fiscal(uid,r.empresa_id,r.obra_origem_id) THEN RAISE EXCEPTION 'Análise restrita ao fiscal da empresa e obra de origem.'; END IF;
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
END $$;

CREATE FUNCTION public.atlas_rp_piloto_arquivo(p_id bigint,p_tipo text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE f atlas_private.rp_fiscal_piloto%ROWTYPE;
BEGIN
  PERFORM public.atlas_romaneio_autorizar_funcionario('RP',p_id);
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id;
  IF NOT FOUND OR f.decisao<>'NFE_EMITIDA' THEN RAISE EXCEPTION 'NF-e não vinculada.'; END IF;
  IF p_tipo='PDF' THEN RETURN encode(f.pdf_danfe,'base64');
  ELSIF p_tipo='XML' THEN RETURN f.xml_nfe; END IF;
  RAISE EXCEPTION 'Formato inválido.';
END $$;

CREATE FUNCTION public.atlas_rp_piloto_saida(p_id bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE r public.atlas_patrimonio_remessas%ROWTYPE; f atlas_private.rp_fiscal_piloto%ROWTYPE; uid bigint; h text; nome_u text;
BEGIN
  SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=p_id FOR UPDATE;
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Remessa fora do piloto.'; END IF;
  uid:=atlas_private.rp_piloto_operador(r.obra_origem_id);
  IF r.status<>'AGUARDANDO_EXPEDICAO' OR f.decisao NOT IN ('DISPENSADA','NFE_EMITIDA') OR f.hash_aprovacao IS DISTINCT FROM atlas_private.rp_piloto_hash(p_id)
    THEN RAISE EXCEPTION 'Liberação fiscal ausente ou documento alterado.'; END IF;
  h:=public.atlas_romaneio_documento_hash('RP',p_id);
  IF (SELECT count(DISTINCT papel) FROM public.atlas_romaneio_assinaturas WHERE documento_tipo='RP' AND documento_id=p_id AND documento_hash=h AND papel IN ('SAIDA','MOTORISTA'))<>2
    THEN RAISE EXCEPTION 'Colete as duas assinaturas válidas antes de confirmar a saída.'; END IF;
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
END $$;

-- Defesa adicional apenas para RPs do piloto. As demais linhas passam sem alteração.
CREATE FUNCTION atlas_private.rp_piloto_proteger_remessa() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE f atlas_private.rp_fiscal_piloto%ROWTYPE;
BEGIN
  SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=OLD.id;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Remessa piloto não pode ser excluída diretamente.'; END IF;
  IF (NEW.id,NEW.codigo,NEW.empresa_id,NEW.obra_origem_id,NEW.obra_destino_id,NEW.enviado_por_id,NEW.motorista,NEW.veiculo,NEW.placa,NEW.total_itens,NEW.enviado_por_nome,NEW.obra_origem_nome,NEW.obra_destino_nome,NEW.observacao,NEW.created_at)
    IS DISTINCT FROM (OLD.id,OLD.codigo,OLD.empresa_id,OLD.obra_origem_id,OLD.obra_destino_id,OLD.enviado_por_id,OLD.motorista,OLD.veiculo,OLD.placa,OLD.total_itens,OLD.enviado_por_nome,OLD.obra_origem_nome,OLD.obra_destino_nome,OLD.observacao,OLD.created_at)
    THEN RAISE EXCEPTION 'Documento piloto não pode ser alterado diretamente.'; END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status='AGUARDANDO_NFE' AND OLD.status='ANALISE_FISCAL' AND f.decisao='EXIGE_NFE' THEN RETURN NEW;
    ELSIF NEW.status='AGUARDANDO_EXPEDICAO' AND OLD.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE') AND f.decisao IN ('DISPENSADA','NFE_EMITIDA') AND f.hash_aprovacao IS NOT NULL THEN RETURN NEW;
    ELSIF NEW.status='EM_TRANSITO' AND OLD.status='AGUARDANDO_EXPEDICAO' AND f.saida_em IS NOT NULL THEN RETURN NEW;
    ELSIF NEW.status IN ('RECEBIDA','RECEBIDA_DIVERGENCIA') AND OLD.status='EM_TRANSITO' THEN
      IF NEW.recebido_por_id IS DISTINCT FROM atlas_private.rp_piloto_operador(OLD.obra_destino_id) THEN RAISE EXCEPTION 'Recebedor não corresponde ao usuário autenticado.'; END IF;
      RETURN NEW;
    ELSE RAISE EXCEPTION 'Transição de status não autorizada no piloto fiscal.'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER atlas_rp_piloto_proteger_remessa BEFORE UPDATE OR DELETE ON public.atlas_patrimonio_remessas
FOR EACH ROW EXECUTE FUNCTION atlas_private.rp_piloto_proteger_remessa();

CREATE FUNCTION atlas_private.rp_piloto_proteger_item() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE rid bigint; st text; origem bigint; destino bigint;
BEGIN
  IF TG_OP='UPDATE' AND NEW.remessa_id IS DISTINCT FROM OLD.remessa_id AND EXISTS
      (SELECT 1 FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=NEW.remessa_id)
    THEN RAISE EXCEPTION 'Não é permitido mover itens para um romaneio piloto.'; END IF;
  rid:=CASE WHEN TG_OP='INSERT' THEN NEW.remessa_id ELSE OLD.remessa_id END;
  SELECT r.status,r.obra_origem_id,r.obra_destino_id INTO st,origem,destino FROM atlas_private.rp_fiscal_piloto f JOIN public.atlas_patrimonio_remessas r ON r.id=f.remessa_id WHERE f.remessa_id=rid;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Itens do romaneio piloto estão congelados.'; END IF;
  IF (NEW.id,NEW.remessa_id,NEW.patrimonio_id,NEW.codigo_qr,NEW.nome_bem,NEW.status_origem) IS DISTINCT FROM
    (OLD.id,OLD.remessa_id,OLD.patrimonio_id,OLD.codigo_qr,OLD.nome_bem,OLD.status_origem) THEN RAISE EXCEPTION 'Itens do romaneio piloto estão congelados.'; END IF;
  IF st<>'EM_TRANSITO' THEN RAISE EXCEPTION 'Recebimento indisponível antes da saída.'; END IF;
  PERFORM atlas_private.rp_piloto_operador(destino);
  RETURN NEW;
END $$;
CREATE TRIGGER atlas_rp_piloto_proteger_item BEFORE INSERT OR UPDATE OR DELETE ON public.atlas_patrimonio_remessa_itens
FOR EACH ROW EXECUTE FUNCTION atlas_private.rp_piloto_proteger_item();

CREATE FUNCTION atlas_private.rp_piloto_proteger_reserva() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE st text; destino bigint; origem bigint;
BEGIN
  SELECT r.status,r.obra_destino_id,r.obra_origem_id INTO st,destino,origem FROM public.atlas_patrimonio_remessa_itens i
    JOIN atlas_private.rp_fiscal_piloto f ON f.remessa_id=i.remessa_id JOIN public.atlas_patrimonio_remessas r ON r.id=f.remessa_id
    WHERE i.patrimonio_id=OLD.id AND r.status IN ('ANALISE_FISCAL','AGUARDANDO_NFE','AGUARDANDO_EXPEDICAO','EM_TRANSITO') LIMIT 1;
  IF NOT FOUND THEN IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW; END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Patrimônio vinculado a remessa piloto em andamento.'; END IF;
  IF (SELECT jsonb_object_agg(k,to_jsonb(NEW)->k) FROM unnest(ARRAY['codigo_qr','nome_bem','numero_serie','placa','ncm','numero_nfe','valor_bem','valor_aquisicao','marca','modelo','chassi','renavam','codigo_insumo']) AS t(k))
      IS DISTINCT FROM
     (SELECT jsonb_object_agg(k,to_jsonb(OLD)->k) FROM unnest(ARRAY['codigo_qr','nome_bem','numero_serie','placa','ncm','numero_nfe','valor_bem','valor_aquisicao','marca','modelo','chassi','renavam','codigo_insumo']) AS t(k))
    THEN RAISE EXCEPTION 'Dados do patrimônio congelados durante a remessa piloto.'; END IF;
  IF st<>'EM_TRANSITO' AND (NEW.status,NEW.obra_id,NEW.empresa_id,NEW.ativo) IS DISTINCT FROM (OLD.status,OLD.obra_id,OLD.empresa_id,OLD.ativo)
    THEN RAISE EXCEPTION 'Patrimônio reservado para análise fiscal/transporte.'; END IF;
  IF st='EM_TRANSITO' AND OLD.status='RESERVADO' AND NEW.status='EM_TRANSITO' AND NEW.obra_id=origem AND NEW.empresa_id=OLD.empresa_id AND NEW.ativo IS NOT DISTINCT FROM OLD.ativo THEN
    PERFORM atlas_private.rp_piloto_operador(origem); RETURN NEW;
  END IF;
  IF st='EM_TRANSITO' AND (NEW.status,NEW.obra_id,NEW.empresa_id,NEW.ativo) IS DISTINCT FROM (OLD.status,OLD.obra_id,OLD.empresa_id,OLD.ativo) THEN
    PERFORM atlas_private.rp_piloto_operador(destino);
    IF NEW.obra_id<>destino OR NEW.status NOT IN ('ESTOQUE','EM_USO','MANUTENCAO') OR NEW.ativo IS DISTINCT FROM OLD.ativo THEN RAISE EXCEPTION 'Recebimento fora do fluxo do piloto.'; END IF;
    -- O patrimônio acompanha a empresa da obra de destino.
    SELECT empresa_id INTO NEW.empresa_id FROM public.obras WHERE id=destino;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER atlas_rp_piloto_proteger_reserva BEFORE UPDATE OR DELETE ON public.patrimonio
FOR EACH ROW EXECUTE FUNCTION atlas_private.rp_piloto_proteger_reserva();

CREATE FUNCTION atlas_private.rp_piloto_proteger_valor() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'pg_temp' AS $$
DECLARE rid bigint; tipo text; f atlas_private.rp_fiscal_piloto%ROWTYPE; r public.atlas_patrimonio_remessas%ROWTYPE; uid bigint;
BEGIN
  IF TG_OP='DELETE' THEN rid:=OLD.documento_id; tipo:=OLD.documento_tipo; ELSE rid:=NEW.documento_id; tipo:=NEW.documento_tipo; END IF;
  IF tipo='RP' THEN
    SELECT * INTO f FROM atlas_private.rp_fiscal_piloto WHERE remessa_id=rid;
    IF FOUND THEN
      SELECT * INTO r FROM public.atlas_patrimonio_remessas WHERE id=rid;
      uid:=public.atlas_romaneio_autorizar_funcionario('RP',rid);
      IF f.decisao IN ('DISPENSADA','NFE_EMITIDA') OR NOT atlas_private.rp_piloto_fiscal(uid,r.empresa_id,r.obra_origem_id) THEN RAISE EXCEPTION 'Valorização fiscal bloqueada.'; END IF;
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER atlas_rp_piloto_proteger_valor BEFORE INSERT OR UPDATE OR DELETE ON public.atlas_romaneio_valores_fiscais
FOR EACH ROW EXECUTE FUNCTION atlas_private.rp_piloto_proteger_valor();

REVOKE ALL ON FUNCTION atlas_private.rp_piloto_permissoes(text), atlas_private.rp_piloto_operador(bigint),
  atlas_private.rp_piloto_fiscal(bigint,bigint,bigint),atlas_private.rp_piloto_hash(bigint),
  atlas_private.rp_piloto_notificar(bigint,text),atlas_private.rp_piloto_proteger_remessa(),
  atlas_private.rp_piloto_proteger_item(),atlas_private.rp_piloto_proteger_reserva(),atlas_private.rp_piloto_proteger_valor()
FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.atlas_rp_piloto_criar(jsonb),public.atlas_rp_piloto_ler(bigint),
  public.atlas_rp_piloto_decidir(bigint,text,text,text),public.atlas_rp_piloto_arquivo(bigint,text),public.atlas_rp_piloto_saida(bigint)
FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_rp_piloto_criar(jsonb),public.atlas_rp_piloto_ler(bigint),
  public.atlas_rp_piloto_decidir(bigint,text,text,text),public.atlas_rp_piloto_arquivo(bigint,text),public.atlas_rp_piloto_saida(bigint)
TO authenticated;
NOTIFY pgrst,'reload schema';
