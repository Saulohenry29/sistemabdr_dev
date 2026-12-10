/* Consultas de leitura do dashboard, com etapas independentes. */
async function buscarTabelaPaginadaDashboard(tabela, paralelo = false, permitidas = null){
  if(permitidas?.size === 0) return {data:[],error:null};
  const tamanho = 1000;
  const consulta = (inicio, fim, contar = false) => {
    const q = db().from(tabela);
    let query = contar ? q.select("*", {count:"exact"}) : q.select("*");
    if(permitidas) query = query.in("obra_id", [...permitidas]);
    return query.order("id", {ascending:false}).range(inicio, fim);
  };
  const primeira = await consulta(0, tamanho - 1, paralelo);
  if(primeira.error) return paralelo ? buscarTabelaPaginadaDashboard(tabela,false,permitidas) : primeira;
  const todos = [...(primeira.data || [])];
  const total = primeira.count;
  // O total retornado pelo servidor permite buscar as próximas páginas em paralelo.
  // Sem contagem disponível, mantém a paginação sequencial original.
  if(paralelo && Number.isInteger(total) && todos.length && total > todos.length){
    const passo = todos.length;
    for(let inicio = passo; inicio < total; inicio += passo * 3){
      const lote = [];
      for(let offset = inicio; offset < Math.min(total,inicio+passo*3); offset += passo){
        lote.push(consulta(offset, offset+passo-1));
      }
      const respostas = await Promise.all(lote);
      for(const resp of respostas){
        if(resp.error) return resp;
        todos.push(...(resp.data || []));
      }
    }
    // Mudanças simultâneas durante a paginação podem deslocar registros.
    // Nesse caso reconsulta pela estratégia sequencial, em vez de duplicar totais.
    if(todos.length !== total || new Set(todos.map(p=>String(p.id))).size !== todos.length){
      return buscarTabelaPaginadaDashboard(tabela, false, permitidas);
    }
  }else if(!Number.isInteger(total) && todos.length === tamanho){
    for(let inicio = tamanho;; inicio += tamanho){
      const resp = await consulta(inicio,inicio+tamanho-1);
      if(resp.error) return resp;
      const lote = resp.data || [];
      todos.push(...lote);
      if(lote.length < tamanho) break;
    }
  }
  return {data:todos,error:null};
}

// Campos utilizados pelos indicadores, filtros, ranking, alertas e detalhamento.
const CAMPOS_PATRIMONIO_DASHBOARD = Object.freeze([
  "id","ativo","status","obra_id","tipo_item","nome_bem","codigo_qr","codigo_bem",
  "valor_bem","valor_aquisicao","numero_serie","placa","marca","modelo",
  "criado_em","created_at","data_cadastro","data_lancamento","data_aquisicao","data"
]);

// Reutiliza nomes de colunas e metadados de paginação por escopo (nenhum registro ou valor patrimonial).
// Uma amostra atual continua validando a estrutura em toda atualização.
const CHAVE_COLUNAS_DASHBOARD = "atlas_dashboard_colunas_20261210";
function lerColunasDashboard(escopo){
  try{
    const salvo=JSON.parse(sessionStorage.getItem(CHAVE_COLUNAS_DASHBOARD)||"null");
    if(!salvo || salvo.escopo!==escopo || !Array.isArray(salvo.campos) || Date.now()-salvo.em>300000) return null;
    const campos=CAMPOS_PATRIMONIO_DASHBOARD.filter(c=>salvo.campos.includes(c));
    return ["id","ativo","status","obra_id"].every(c=>campos.includes(c)) ? {campos,paginas:Math.max(0,Math.min(4,Number(salvo.paginas)||0))} : null;
  }catch(_){return null;}
}
function guardarColunasDashboard(campos,paginas,escopo){
  try{sessionStorage.setItem(CHAVE_COLUNAS_DASHBOARD,JSON.stringify({campos,paginas,escopo,em:Date.now()}));}catch(_){}
}

async function buscarPatrimoniosDashboard(permitidas){
  if(permitidas?.size === 0) return {data:[],error:null};
  const fallback = () => buscarTabelaPaginadaDashboard("patrimonio",true,permitidas);
  const consultar = (campos,inicio,fim,contar=false) => {
    let q=db().from("patrimonio").select(campos,contar?{count:"exact"}:{});
    if(permitidas) q=q.in("obra_id",[...permitidas]);
    return q.order("id",{ascending:false}).range(inicio,fim);
  };
  const pagina=1000;
  const paralelas=4;
  const escopo=JSON.stringify([String(usuarioAtual()?.id || ""),permitidas?[...permitidas].sort():null]);
  const cache=lerColunasDashboard(escopo);
  const conhecidas=cache?.campos;
  // Com colunas previamente validadas, a primeira página já traz dados
  // úteis e contagem. Evita a consulta exclusiva de uma única amostra.
  // Em erro ou inconsistência, usar o caminho original de descoberta.
  if(conhecidas){
    const selecao=conhecidas.join(",");
    const pendentes=new Map();
    const primeira=Promise.resolve(consultar(selecao,0,pagina-1,true));
    for(let offset=pagina;offset<pagina*cache.paginas;offset+=pagina){
      pendentes.set(offset,Promise.resolve(consultar(selecao,offset,offset+pagina-1)).catch(error=>({error})));
    }
    const r=await primeira;
    if(!r.error && Number.isSafeInteger(r.count) && r.count>=0 &&
       r.data?.length===Math.min(pagina,r.count)){
      const linhas=[...r.data];
      let valido=true;
      for(let inicio=pagina;inicio<r.count && valido;inicio+=pagina*paralelas){
        const lote=[];
        for(let offset=inicio;offset<Math.min(r.count,inicio+pagina*paralelas);offset+=pagina){
          lote.push(pendentes.get(offset)||consultar(selecao,offset,offset+pagina-1));
        }
        for(const resp of await Promise.all(lote)){
          if(resp.error || !Array.isArray(resp.data)){valido=false;break;}
          linhas.push(...resp.data);
        }
      }
      if(valido && linhas.length===r.count && new Set(linhas.map(p=>String(p.id))).size===linhas.length){
        // Preservar o vencimento original da descoberta de colunas.
        return {data:linhas,error:null};
      }
    }
    // Não reutilizar uma seleção que falhou; redescobrir a estrutura.
  }
  const primeiraConsulta=Promise.resolve(consultar("*",0,0,true));
  // Com a estrutura conhecida, antecipa as páginas enquanto a contagem é
  // confirmada. Não depende de cache de patrimônio nem exibe números antigos.
  const antecipadas = new Map();
  if(conhecidas){
    const quantidade = cache.paginas;
    for(let offset=1;offset<1+pagina*quantidade;offset+=pagina){
      antecipadas.set(offset,Promise.resolve(consultar(conhecidas.join(","),offset,offset+pagina-1))
        .catch(error=>({data:null,error})));
    }
  }
  const amostra=await primeiraConsulta;
  if(amostra.error || !Number.isSafeInteger(amostra.count) || amostra.count<0) return fallback();
  if(amostra.count===0) return {data:[],error:null};
  if(amostra.data?.length!==1) return fallback();
  const campos=CAMPOS_PATRIMONIO_DASHBOARD.filter(c=>Object.hasOwn(amostra.data[0],c));
  if(!["id","ativo","status","obra_id"].every(c=>campos.includes(c))) return fallback();
  const selecao=campos.join(",");
  const usarAntecipadas=conhecidas?.join(",")===selecao;
  guardarColunasDashboard(campos,Math.min(paralelas,Math.ceil((amostra.count-1)/pagina)),escopo);
  const resultado=campos.reduce((o,c)=>(o[c]=amostra.data[0][c],o),{});
  const todos=[resultado];
  for(let inicio=1;inicio<amostra.count;inicio+=pagina*paralelas){
    const consultas=[];
    for(let offset=inicio;offset<Math.min(amostra.count,inicio+pagina*paralelas);offset+=pagina){
      consultas.push(usarAntecipadas && antecipadas.has(offset)
        ? antecipadas.get(offset)
        : consultar(selecao,offset,Math.min(amostra.count-1,offset+pagina-1)));
    }
    for(const resposta of await Promise.all(consultas)){
      if(resposta.error) return fallback();
      todos.push(...(resposta.data||[]));
    }
  }
  // Descartar a leitura otimizada quando houver erro, mudança de contagem ou
  // duplicação de IDs. Jamais utilizar uma seleção patrimonial parcial.
  if(todos.length!==amostra.count || new Set(todos.map(p=>String(p.id))).size!==todos.length) return fallback();
  return {data:todos,error:null};
}

async function buscarObrasDashboard(permitidas){
  if(permitidas?.size === 0) return {data:[],error:null};
  const consultar = campos => {
    let q=db().from("obras").select(campos);
    if(permitidas) q=q.in("id",[...permitidas]);
    return q.order("nome");
  };
  const resp=await consultar("id,nome,codigo_obra");
  return resp.error ? consultar("*") : resp;
}

function definirCarregamentoDashboard(etapa){
  const container = document.querySelector(".dash-container");
  if(container){
    if(etapa) container.dataset.dashboardLoading = etapa;
    else delete container.dataset.dashboardLoading;
    container.setAttribute("aria-busy", etapa === "principal" || etapa === "secundario" ? "true" : "false");
    const bloquear = etapa === "principal" || etapa === "erro";
    container.querySelectorAll(".kpi-row,.dashboard-grid,.quick-filters button:not(#dashboardAtualizar)").forEach(el=>{el.inert=bloquear;});
  }
  const atualizar = document.getElementById("dashboardAtualizar");
  if(atualizar) atualizar.disabled = !!etapa;
  const toggleTeste=document.getElementById("dashboardToggleTeste");
  if(toggleTeste) toggleTeste.disabled=etapa==="principal" || etapa==="erro";
}

function estadoSecundarioDashboard(manut, mov){
  if(manut){
    const el=document.getElementById("analiseIA");
    if(el) el.innerHTML='<div class="dashboard-loading-message">'+manut+'</div>';
  }
  if(mov){
    const el=document.getElementById("ultimasMov");
    if(el) el.innerHTML='<tr><td colspan="6" class="dashboard-loading-message">'+mov+'</td></tr>';
  }
}

function aguardarPinturaDashboard(){
  // Duas animações dão ao navegador uma oportunidade de pintar os KPIs.
  // O timeout também funciona quando a aba está em segundo plano.
  return new Promise(resolve=>{
    const t=setTimeout(resolve,80);
    if(typeof requestAnimationFrame === "function"){
      requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(t);resolve();}));
    }
  });
}

// O painel mantém as verificações remotas. Apenas sobrepõe duas leituras
// independentes: identidade Auth e cadastro associado ao UUID esperado.
// Nunca usa o cadastro lido enquanto a identidade não estiver confirmada.
function identidadeDashboard(id){
  return String(id || "").trim().toLowerCase();
}
function sessaoDashboardAtual(){
  const u=usuarioAtual();
  return JSON.stringify([localStorage.getItem("bdr_login_cache_em"),String(u?.id || ""),identidadeDashboard(u?.auth_user_id)]);
}
function conferirSessaoDashboard(esperada){
  if(sessaoDashboardAtual()!==esperada) throw new Error("Sessão alterada durante o carregamento.");
}
async function atualizarPerfilDashboard(){
  const atual=usuarioAtual();
  const cliente=db();
  if(!atual?.id || !cliente) throw new Error("Sessão indisponível.");
  const sessao=sessaoDashboardAtual();
  const uuid=identidadeDashboard(atual.auth_user_id);
  const status=String(atual.auth_status || "").trim().toUpperCase();

  if(!uuid){
    if(status && status!=="LEGADO") throw new Error("Cadastro de autenticação incompleto.");
    // Contas legadas mantêm exclusivamente a lógica de compatibilidade existente.
    const legado=window.BDRAcessoObras?.sincronizarUsuarioAtual
      ? await window.BDRAcessoObras.sincronizarUsuarioAtual() : atual;
    conferirSessaoDashboard(sessao);
    return legado;
  }
  // Sessões antigas podem não ter auth_status, pois a leitura anterior
  // de perfil não incluía esse campo. Confirmá-lo novamente no servidor.
  if((status && status!=="ATIVO") || !cliente.auth?.getUser){
    throw new Error("Acesso seguro ainda não confirmado.");
  }
  // Na shell, a mesma confirmação remota passa pelo motor central.
  // Fora dela (ou em uma instalação anterior), mantém a validação original.
  let motor=null;
  try{
    if(window.parent!==window && window.parent.location.origin===location.origin &&
       new URLSearchParams(location.search).get("atlas")==="1" && localStorage.getItem("bdr_login_cache_em")){
      motor=window.parent.AtlasDataEngine;
    }
  }catch(_){}
  if(motor?.confirmarPerfil){
    const perfil=await motor.confirmarPerfil();
    conferirSessaoDashboard(sessao);
    return perfil;
  }
  const campos="id,nome,usuario,email,perfil,empresa_id,obra_id,ativo,permissoes,obras_liberadas,foto_url,telefone,cargo,senha_provisoria,trocar_senha,senha_temporaria,auth_user_id,auth_status,owner_sistema";
  // Usar o token explícito evita depender do bloqueio interno da sessão
  // durante a consulta remota. A sessão local sozinha não autoriza acesso.
  const sessaoAuth=await cliente.auth.getSession();
  const token=sessaoAuth?.data?.session?.access_token;
  if(sessaoAuth?.error || !token ||
     identidadeDashboard(sessaoAuth?.data?.session?.user?.id)!==uuid){
    throw new Error("Sessão segura indisponível.");
  }
  conferirSessaoDashboard(sessao);
  const [authResp, cadastroResp]=await Promise.all([
    cliente.auth.getUser(token),
    cliente.from("usuarios_sistema").select(campos).eq("auth_user_id",atual.auth_user_id).limit(1)
  ]);
  conferirSessaoDashboard(sessao);
  const conta=authResp?.data?.user;
  const fresco=cadastroResp?.data?.[0];
  if(authResp?.error || cadastroResp?.error ||
     identidadeDashboard(conta?.id)!==uuid ||
     identidadeDashboard(fresco?.auth_user_id)!==uuid ||
     String(fresco?.id)!==String(atual.id) ||
     String(fresco?.auth_status || "").trim().toUpperCase()!=="ATIVO" ||
     fresco?.ativo===false || String(fresco?.ativo).toLowerCase()==="false"){
    throw new Error("Identidade ou cadastro não confirmado.");
  }
  // Detectar troca de conta durante as consultas; renovação do mesmo
  // usuário continua permitida.
  const sessaoFinal=await cliente.auth.getSession();
  conferirSessaoDashboard(sessao);
  if(sessaoFinal?.error || !sessaoFinal?.data?.session?.access_token ||
     identidadeDashboard(sessaoFinal?.data?.session?.user?.id)!==uuid){
    throw new Error("Sessão alterada durante a confirmação.");
  }
  const marcador=conta.app_metadata?.atlas_troca_senha_pendente;
  if(marcador===true || (marcador!==false && senhaEhTemporariaBDR(fresco))){
    throw new Error("Troca de senha obrigatória pendente.");
  }
  const seguro={...fresco};
  delete seguro.senha;
  if(typeof marcador==="boolean") seguro.trocar_senha=marcador;
  // Preservar o status ATIVO, necessário à validação central de sessão.
  localStorage.setItem("usuario_logado",JSON.stringify(seguro));
  localStorage.setItem("usuarioLogado",JSON.stringify(seguro));
  localStorage.setItem("perfil_usuario",seguro.perfil || "");
  return seguro;
}

function medirEtapaDashboard(nome,inicio){
  try{performance.measure("BDR dashboard: "+nome,{start:inicio,end:performance.now()});}catch(_){}
}
function informarDashboardPronto(){
  try{
    if(window.parent!==window && window.location.origin!=="null"){
      window.parent.postMessage({tipo:"atlas:dashboard-inicializacao-concluida"},window.location.origin);
    }
  }catch(_){}
}

async function carregarDados(){
  if(dashboardCarregando) return;
  dashboardCarregando = true;
  const inicioCarga=performance.now();
  dashboardPrincipalPronto = false;
  dashboardManutencaoEstado = dashboardMovimentacoesEstado = "aguardando";
  definirCarregamentoDashboard("principal");
  const ultima = document.getElementById("ultimaAtualizacao");
  if(ultima) ultima.textContent = "Carregando…";
  document.querySelectorAll(".kpi-value").forEach(el=>el.textContent="—");
  for(const id of Object.keys(charts)) destruir(id);
  mostrarEstadoGraficosDashboard("Carregando gráfico…");
  estadoSecundarioDashboard("Carregando análise…","Carregando movimentações…");
  for(const id of ["alertas","topObrasValor","topObrasQuantidade"]){
    const el=document.getElementById(id);
    if(el) el.innerHTML='<div class="dashboard-loading-message">Carregando dados…</div>';
  }
  const detalhes=document.getElementById("cardItensAlerta");
  if(detalhes) detalhes.style.display="none";
  try{
    let inicioEtapa=performance.now();
    const sessaoEsperada=sessaoDashboardAtual();
    const usuario=await atualizarPerfilDashboard();
    conferirSessaoDashboard(sessaoEsperada);
    medirEtapaDashboard("perfil e identidade",inicioEtapa);
    if(!bloquearPaginaSemPermissaoBDR("DASHBOARD_VER",usuario)) return;
    document.getElementById("usuarioNome").innerText = usuario ? "Olá, " + usuario.nome : "Olá, usuário";
    document.getElementById("usuarioPerfil").innerText = usuario?.perfil || "-";
    document.getElementById("usuarioNomeMenu").innerText = usuario?.nome || "Usuário";
    document.getElementById("usuarioPerfilMenu").innerText = usuario?.perfil || "-";
    if(!db()) throw new Error("Conexão indisponível.");
    aplicarMenuPorPermissaoBDR();
    aplicarVisibilidadeValoresBDR();
    const permitidas = usuarioPodeVerTodasObrasBDR(usuario) ? null : new Set(idsObrasPermitidasDashboard(usuario).map(String));
    inicioEtapa=performance.now();
    const [patResp, obrasResp] = await Promise.all([
      buscarPatrimoniosDashboard(permitidas),
      buscarObrasDashboard(permitidas)
    ]);
    conferirSessaoDashboard(sessaoEsperada);
    medirEtapaDashboard("consultas principais",inicioEtapa);
    if(patResp.error || obrasResp.error) throw patResp.error || obrasResp.error;
    inicioEtapa=performance.now();
    patrimonios = (patResp.data || []).filter(p=>!permitidas || permitidas.has(String(p.obra_id)));
    obras = (obrasResp.data || []).filter(o=>!permitidas || permitidas.has(String(o.id)));
    patrimonioPorIdDashboard = new Map(patrimonios.map(p=>[String(p.id),p]));
    obraPorIdDashboard = new Map(obras.map(o=>[String(o.id),o]));
    identificarObrasTesteDashboard();
    dashboardPrincipalPronto = true;
    carregarFiltros();
    aplicarFiltros();
    if(ultima) ultima.textContent = new Date().toLocaleString("pt-BR");
    definirCarregamentoDashboard("secundario");
    await aguardarPinturaDashboard();
    medirEtapaDashboard("indicadores e gráficos",inicioEtapa);
    medirEtapaDashboard("principal total",inicioCarga);
    conferirSessaoDashboard(sessaoEsperada);
    inicioEtapa=performance.now();

    // As consultas operacionais não bloqueiam mais os indicadores patrimoniais.
    // As tabelas auxiliares continuam sem consulta, conforme a regra RLS original.
    orcamentosManutencaoAtlas = [];
    preventivasManutencaoAtlas = [];
    historicoManutencaoAtlas = [];
    await Promise.all([
      (async()=>{
        try{
          const resp = await buscarTabelaPaginadaDashboard("manutencoes_patrimonio");
          conferirSessaoDashboard(sessaoEsperada);
          if(resp.error) throw resp.error;
          manutencoesAtlas = resp.data || [];
          dashboardManutencaoEstado = "pronto";
          gerarIA();
        }catch(_){
          manutencoesAtlas = [];
          dashboardManutencaoEstado = "erro";
          estadoSecundarioDashboard("Análise indisponível. Atualize para tentar novamente.",null);
        }
      })(),
      (async()=>{
        try{
          const [movResp, patMovResp] = await Promise.all([
            db().from("movimentacoes").select("*").order("id",{ascending:false}).limit(500),
            db().from("patrimonio_movimentacoes").select("*").order("id",{ascending:false}).limit(200)
          ]);
          conferirSessaoDashboard(sessaoEsperada);
          if(movResp.error && patMovResp.error) throw movResp.error;
          const movLegado = movResp.error ? [] : (movResp.data || []);
          const movTransferencias = patMovResp.error ? [] : (patMovResp.data || []).map(m => ({
            id: `pm-${m.id}`,
            patrimonio_id: m.patrimonio_id,
            obra_origem_id: m.obra_origem_id,
            obra_destino_id: m.obra_destino_id,
            status_anterior: "-",
            status_novo: m.status || "-",
            tipo: "TRANSFERENCIA",
            usuario: m.recebido_por || m.enviado_por || m.separado_por || m.aprovado_por || m.solicitado_por || "-",
            data_movimentacao: m.data_recebimento || m.data_envio || m.data_separacao || m.data_aprovacao || m.data_solicitacao || m.created_at
          }));

          movimentacoes = [...movLegado, ...movTransferencias]
            .sort((a,b) => new Date(b.data_movimentacao || 0) - new Date(a.data_movimentacao || 0));


          if(permitidas){
            movimentacoes = movimentacoes.filter(m=>permitidas.has(String(m.obra_origem_id)) || permitidas.has(String(m.obra_destino_id)));
          }
          dashboardMovimentacoesEstado = "pronto";
          gerarUltimasMov();
        }catch(_){
          movimentacoes = [];
          dashboardMovimentacoesEstado = "erro";
          estadoSecundarioDashboard(null,"Movimentações indisponíveis. Atualize para tentar novamente.");
        }
      })()
    ]);
    conferirSessaoDashboard(sessaoEsperada);
    medirEtapaDashboard("consultas complementares",inicioEtapa);
    medirEtapaDashboard("total",inicioCarga);
    informarDashboardPronto();
  }catch(_){
    dashboardPrincipalPronto = false;
    document.querySelectorAll(".kpi-value").forEach(el=>el.textContent="—");
    for(const id of Object.keys(charts)) destruir(id);
    patrimonios = []; obras = []; filtrados = [];
    patrimonioPorIdDashboard.clear(); obraPorIdDashboard.clear();
    if(ultima) ultima.textContent = "Dados indisponíveis";
    mostrarEstadoGraficosDashboard("Dados indisponíveis.");
    estadoSecundarioDashboard("Dados indisponíveis.","Dados indisponíveis.");
    for(const id of ["alertas","topObrasValor","topObrasQuantidade"]){
      const el=document.getElementById(id);
      if(el) el.innerHTML='<div class="dashboard-loading-message">Dados indisponíveis.</div>';
    }
  }finally{
    dashboardCarregando = false;
    definirCarregamentoDashboard(dashboardPrincipalPronto ? "" : "erro");
    const btn=document.getElementById("dashboardAtualizar");
    if(btn) btn.disabled=false;
  }
}
