/*
  ATLAS / BDR — PATRIMÔNIO V2 OFICIAL
  Regra de negócio preservada da versão atual.
  Fluxo de etiqueta consolidado e protegido contra impressão antecipada.
*/
let obras = [];
let patrimonios = [];
// A listagem online é paginada; a memória operacional mantém os itens visitados/selecionados.
let atlasPatPaginaOnline = false;
let atlasPatConsultaVersao = 0;
let atlasPatConsultaAbort = null;
let atlasPatUltimoResultado = null;
let atlasPatUltimaConsultaEm = 0;
let atlasPatSyncEmCurso = false;
let atlasPatSessao = null;
let atlasPatAuthUid = null;
let atlasPatAcessoNegado = false;
let atlasPatValidacaoCentralFalhou = false;
let atlasPatMotorConfirmado = null;
function atlasPatMotorCentral(){
  try{
    if(window.parent!==window && window.parent.location.origin===location.origin &&
       new URLSearchParams(location.search).get("atlas")==="1" && localStorage.getItem("bdr_login_cache_em")){
      return window.parent.AtlasDataEngine || null;
    }
  }catch(_){}
  return null;
}
let atlasPatAuthSub = null;
let atlasPatCacheTimer = null;
let atlasPatCacheEmCurso = null;
let atlasPatOfflineCarregando = null;
let atlasTemposPatrimonio = {};
let bdrPatrimonioPaginaAtual = 1;
const bdrPatrimonioPorPagina = 30;
let bdrPatrimonioUltimaChaveFiltro = "";
let patrimonioSelecionado = null;
const bdrEtiquetasSelecionadas = new Set();
let bdrSelecaoGlobalEmCurso=null;
let bdrSelecaoGlobalFiltro=null;
let bdrModoSelecaoEtiquetas = false;
let manutencoesPatrimonio = [];
let statusDestinoDepoisManutencao = null;
let atlasMostrarInativos = false;
window.obraAtiva = null;
window.obraTravada = false;



function bdrCampoTextoLivre(el){
  if(!el) return false;

  const id = String(el.id || "").toLowerCase();
  const type = String(el.type || "").toLowerCase();

  if(el.tagName === "TEXTAREA") return true;

  if(el.tagName === "INPUT"){
    if(type && !["text", "search", "tel", "email", "url", ""].includes(type)) return false;
    if(id.includes("valor")) return false;
    return true;
  }

  return false;
}

function bdrMaiusculoSemMoverCursor(el){
  if(!bdrCampoTextoLivre(el)) return;

  const inicio = el.selectionStart;
  const fim = el.selectionEnd;
  const antigo = el.value || "";
  const novo = antigo.toUpperCase();

  if(antigo === novo) return;

  el.value = novo;

  try{
    if(document.activeElement === el && typeof inicio === "number" && typeof fim === "number"){
      el.setSelectionRange(inicio, fim);
    }
  }catch(e){}
}

document.addEventListener("change", function(e){
  if(e && e.target && e.target.matches("input, textarea")){
    bdrMaiusculoSemMoverCursor(e.target);
  }
}, true);

document.addEventListener("blur", function(e){
  if(e && e.target && e.target.matches("input, textarea")){
    bdrMaiusculoSemMoverCursor(e.target);
  }
}, true);

function ir(pagina){
  window.location.href = pagina;
}

function db(){
  return window.client || window.supabaseClient || null;
}

function patrimonioErroInternet(err){
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("failed to fetch") ||
         msg.includes("internet_disconnected") ||
         msg.includes("networkerror") ||
         msg.includes("err_internet") ||
         msg.includes("err_name_not_resolved");
}

let BDR_PATRIMONIO_ONLINE_REAL = null;
window.BDR_PATRIMONIO_ONLINE_REAL = null;

async function patrimonioOnlineReal(){
  /*
    REGRA OFICIAL:
    usa o teste global do bdrCore.js.
    Se o Supabase falhar, é OFFLINE para esta tela.
  */
  if(typeof window.bdrOnlineReal === "function"){
    const ok = await window.bdrOnlineReal();
    BDR_PATRIMONIO_ONLINE_REAL = ok;
    window.BDR_PATRIMONIO_ONLINE_REAL = ok;
    return ok;
  }

  if(navigator.onLine === false || !db()){
    BDR_PATRIMONIO_ONLINE_REAL = false;
    window.BDR_PATRIMONIO_ONLINE_REAL = false;
    return false;
  }

  BDR_PATRIMONIO_ONLINE_REAL = true;
  window.BDR_PATRIMONIO_ONLINE_REAL = true;
  return true;
}

function patrimonioOffline(){
  return BDR_PATRIMONIO_ONLINE_REAL === false ||
         navigator.onLine === false ||
         !db();
}

function mostrarAvisoModoOffline(){
  const topo = document.getElementById("obraAtivaTexto");
  if(!topo) return;

  if(window.obraTravada && window.obraAtiva){
    topo.innerText = (BDR_PATRIMONIO_ONLINE_REAL === false ? "📴 OFFLINE / " : "") +
      "🔒 TRAVADO: " + (window.obraAtiva.codigo_obra || "-") + " - " + (window.obraAtiva.nome || "-");
  }else if(BDR_PATRIMONIO_ONLINE_REAL === false){
    topo.innerText = "📴 MODO OFFLINE - usando cache local";
  }else{
    topo.innerText = "🔓 Lançamento livre";
  }
}

async function salvarOperacaoPatrimonioOffline(tipo, tabela, dados, opcoes={}){
  if(typeof salvarOffline !== "function"){
    alert("offlineQueue.js não carregou. Não foi possível salvar offline.");
    return false;
  }

  await salvarOffline(tipo, tabela, dados, {
    origem:"patrimonio.html",
    ...opcoes
  });

  return true;
}


async function bdrSalvarPrimeiroNoTablet(tabela, payload, meta={}, contexto={}){
  /*
    REGRA NOVA:
    - Com internet real: grava direto no Supabase.
    - Sem internet: grava na fila/local para sincronizar depois.

    Antes esta função sempre usava BDRSync.criar quando ele existia,
    mesmo online. Por isso o patrimônio ficava como pendente/fila.
  */

  const onlineReal = typeof contexto.onlineReal === "boolean"
    ? contexto.onlineReal
    : await patrimonioOnlineReal();

  if(onlineReal && db()){
    // Movimentações não precisam retornar a linha inserida.
    // Evita exigir SELECT RLS apenas para registrar o histórico.
    const consulta = db().from(tabela).insert([payload]);
    const { data, error } = tabela === "movimentacoes"
      ? await consulta
      : await consulta.select();

    if(!error&&tabela==="patrimonio"){try{localStorage.removeItem("atlasPatCachePaginado");}catch(_){}}
    return {
      offlineFirst:false,
      sincronizado:true,
      data:data || null,
      error
    };
  }

  if(window.BDRSync?.criar){
    await window.BDRSync.criar(tabela, payload, {
      origem:"patrimonio.html",
      ...meta
    });
    return { offlineFirst:true, sincronizado:false, error:null };
  }

  await salvarOperacaoPatrimonioOffline("insert", tabela, [payload], meta);
  return { offlineFirst:true, sincronizado:false, error:null };
}

async function bdrAtualizarPrimeiroNoTablet(tabela, match, payload, meta={}){
  const onlineReal = await patrimonioOnlineReal();

  if(onlineReal && db()){
    let query = db().from(tabela).update(payload);

    Object.entries(match || {}).forEach(([campo, valor]) => {
      query = query.eq(campo, valor);
    });

    const { data, error } = await query.select();

    if(!error&&tabela==="patrimonio"){try{localStorage.removeItem("atlasPatCachePaginado");}catch(_){}}
    return {
      offlineFirst:false,
      sincronizado:true,
      data:data || null,
      error
    };
  }

  if(window.BDRSync?.atualizar){
    await window.BDRSync.atualizar(tabela, match, payload, {
      origem:"patrimonio.html",
      ...meta
    });
    return { offlineFirst:true, sincronizado:false, error:null };
  }

  await salvarOperacaoPatrimonioOffline("update", tabela, payload, {
    filtro:match,
    ...meta
  });

  return { offlineFirst:true, sincronizado:false, error:null };
}

/*
 * Mostra uma confirmação interna do Atlas.
 *
 * tipo = "sucesso" -> mensagem verde
 * tipo = "offline" -> mensagem laranja
 *
 * Não bloqueia a tela e não exige clicar em OK.
 */
function atlasAvisoPatrimonio(titulo, texto, tipo="sucesso"){
  // Dentro da shell, o aviso pertence ao topo global do Atlas.
  // Assim ele continua visível independentemente da rolagem do módulo/iframe.
  if(window.self !== window.top && typeof window.bdrAvisoAtlas === "function"){
    const tipoShell = tipo === "offline" ? "warning" : tipo === "info" ? "info" : "success";
    return window.bdrAvisoAtlas(String(texto || titulo || ""), String(titulo || "Atlas Patrimônio"), tipoShell, 4200);
  }

  let aviso = document.getElementById("atlasPatrimonioToast");

  if(!aviso){
    aviso = document.createElement("div");
    aviso.id = "atlasPatrimonioToast";
    aviso.className = "atlas-patrimonio-toast";
    aviso.setAttribute("role","status");
    aviso.setAttribute("aria-live","polite");
    document.body.appendChild(aviso);
  }

  aviso.className =
    "atlas-patrimonio-toast" +
    (tipo === "offline" ? " offline" : tipo === "info" ? " info" : "");

  aviso.innerHTML =
    `<span class="atlas-toast-titulo">${String(titulo || "Concluído")}</span>` +
    `<span class="atlas-toast-texto">${String(texto || "")}</span>`;

  aviso.classList.add("ativo");

  clearTimeout(window.__atlasPatrimonioToastTimer);
  window.__atlasPatrimonioToastTimer = setTimeout(()=>{
    aviso.classList.remove("ativo");
  },4200);
}

/*
 * Mantém compatibilidade com o fluxo offline antigo,
 * mas agora usando a mensagem visual do Atlas.
 */
function bdrAvisoSalvoTablet(texto="Salvo no tablet. Está pendente de sincronização. Pode continuar trabalhando."){
  atlasAvisoPatrimonio(
    "📦 Patrimônio salvo offline",
    texto,
    "offline"
  );
}

function usuarioAtual(){
  try{
    const u = localStorage.getItem("usuario_logado") || localStorage.getItem("usuarioLogado");
    return u ? JSON.parse(u) : null;
  }catch(_){
    return null;
  }
}

function carregarUsuarioTopo(){
  const usuario = usuarioAtual();
  const nome = document.getElementById("usuarioNome");
  const perfil = document.getElementById("usuarioPerfil");
  if(nome) nome.innerText = usuario ? "Olá, " + (usuario.nome || "usuário") : "Olá, usuário";
  if(perfil) perfil.innerText = usuario ? (usuario.perfil || "-") : "-";
}

function fecharMenusTopo(){
  document.getElementById("dropdownUser")?.classList.remove("ativo");
}
document.addEventListener("click", fecharMenusTopo);

function permissoesUsuarioBDR(usuario = usuarioAtual()){
  if(!usuario) return [];
  if(Array.isArray(usuario.permissoes)){
    return usuario.permissoes.map(p => String(p).trim().toUpperCase()).filter(Boolean);
  }
  return String(usuario.permissoes || "")
    .split(",")
    .map(p => p.trim().toUpperCase())
    .filter(Boolean);
}

function usuarioOwnerBDR(usuario = usuarioAtual()){
  return Number(usuario?.id) === 1;
}

function usuarioTemPermissao(permissao){
  const u = usuarioAtual();
  if(!u) return false;

  if(window.BDRMenuPermissoes && typeof window.BDRMenuPermissoes.temPermissao === "function"){
    return window.BDRMenuPermissoes.temPermissao(permissao, u);
  }

  if(usuarioOwnerBDR(u)) return true;

  const p = String(permissao || "").toUpperCase();
  const ps = permissoesUsuarioBDR(u);

  const aliases = {
    "PATRIMONIO":"PATRIMONIO_VER",
    "DASHBOARD":"DASHBOARD_VER",
    "RELATORIOS":"RELATORIOS_VER",
    "EMPRESAS":"EMPRESAS_VER",
    "USUARIOS":"USUARIOS_VER",
    "VER_VALORES":"VALORES_VER",
    "VER_TODAS_OBRAS":"TODAS_OBRAS_VER",
    "VER_ESTOQUE_PROPRIA_OBRA":"PROPRIA_OBRA_VER",
    "CADASTRAR_PATRIMONIO":"PATRIMONIO_CRIAR",
    "EDITAR_PATRIMONIO":"PATRIMONIO_EDITAR",
    "ALTERAR_STATUS":"PATRIMONIO_MOVIMENTAR",
    "MOVIMENTAR_PATRIMONIO":"PATRIMONIO_MOVIMENTAR",
    "PATRIMONIO_MOVER":"PATRIMONIO_MOVIMENTAR",
    "VER_PATRIMONIOS_INATIVOS":"PATRIMONIO_INATIVOS_VER"
  };

  if(ps.includes(p)) return true;
  if(aliases[p] && ps.includes(aliases[p])) return true;

  const legado = Object.entries(aliases).find(([,novo]) => novo === p)?.[0];
  if(legado && ps.includes(legado)) return true;

  return false;
}

function usuarioEhGestao(){
  return usuarioTemPermissao("USUARIOS") || usuarioTemPermissao("EMPRESAS");
}

function usuarioPodeVerTodasObras(){
  // Somente o OWNER possui escopo global real no Patrimônio.
  return usuarioOwnerBDR(usuarioAtual());
}

// Escopos independentes: atuação (Patrimônio) e destinos (Expedição/Transferência).
// A sessão não amplia o escopo quando a consulta atualizada não foi concluída.
let atlasObrasAtuacaoCarregadas = null;
let atlasObrasDestinoTransferencia = [];
let atlasObrasTransferenciaCarregadas = [];
function idsObrasAtuacaoUsuarioBDR(){
  const u=usuarioAtual();
  if(!u) return [];
  if(usuarioOwnerBDR(u)) return [];
  return atlasObrasAtuacaoCarregadas ? [...atlasObrasAtuacaoCarregadas] : [];
}

async function atlasCarregarEscoposPatrimonio(){
  const u=usuarioAtual();
  atlasObrasAtuacaoCarregadas=new Set();
  atlasObrasDestinoTransferencia=[];
  atlasObrasTransferenciaCarregadas=[];
  if(!u || usuarioOwnerBDR(u)) return;
  if(!db()){
    console.warn("Patrimônio: sem conexão para consultar escopos; acesso restrito.");
    return;
  }
  try{
    const [vinculos, cadastro] = await Promise.all([
      db().from("usuario_obras").select("obra_id").eq("usuario_id",u.id),
      db().from("usuarios_sistema").select("permissoes,empresa_id").eq("id",u.id).maybeSingle()
    ]);
    if(vinculos.error) throw vinculos.error;
    if(cadastro.error) throw cadastro.error;
    if(!cadastro.data) throw new Error("Cadastro do usuário não encontrado");
    atlasObrasAtuacaoCarregadas=new Set((vinculos.data||[]).map(v=>String(v.obra_id)).filter(Boolean));
    const tokens=String(cadastro.data.permissoes||"").split(/[;,|]/).map(v=>v.trim().toUpperCase());
    const ids=new Set(tokens.filter(t=>/^EXPEDICAO_OBRA_\d+$/.test(t)).map(t=>t.slice("EXPEDICAO_OBRA_".length)));
    atlasObrasDestinoTransferencia=[...ids];
  }catch(erro){
    console.error("Patrimônio: não foi possível confirmar os escopos de acesso.",erro);
    atlasObrasAtuacaoCarregadas=new Set();
    atlasObrasDestinoTransferencia=[];
  }
}

function usuarioPodeLancarQualquerObra(){
  const u=usuarioAtual();
  if(!u || !usuarioTemPermissao("PATRIMONIO_CRIAR")) return false;
  if(usuarioOwnerBDR(u)) return true;
  return idsObrasAtuacaoUsuarioBDR().length > 1;
}

function obraVinculadaUsuarioBDR(){
  const u=usuarioAtual();
  if(!u) return null;
  const ids=idsObrasAtuacaoUsuarioBDR();
  if(ids.length!==1) return null;
  return (obras||[]).find(o=>String(o.id)===String(ids[0]))||null;
}

function aplicarRegraObraLancamentoBDR(){
  const select = document.getElementById("obraSelect");
  const btn = document.getElementById("btnTravarObra");
  const u = usuarioAtual();

  if(!select || !u) return;

  if(usuarioPodeLancarQualquerObra()){
    select.disabled = false;
    if(btn) btn.disabled = false;
    return;
  }

  const obraUsuario = obraVinculadaUsuarioBDR();

  if(!obraUsuario){
    select.value = "";
    select.disabled = true;
    if(btn){
      btn.disabled = true;
      btn.className = "lock-btn lock-off";
      btn.innerText = "⚠️ Sem obra";
    }
    window.obraAtiva = null;
    window.obraTravada = false;
    return;
  }

  window.obraAtiva = obraUsuario;
  window.obraTravada = true;
  select.value = String(obraUsuario.id);
  select.disabled = true;
  atlasSincronizarCampoObra();

  if(btn){
    btn.disabled = true;
    btn.className = "lock-btn lock-on";
    btn.innerText = "🔒 Travado";
  }

  mostrarAvisoModoOffline();
  atlasCompactarObraPatrimonio();
}

function bloquearPatrimonioSemPermissaoBDR(){
  if(usuarioTemPermissao("PATRIMONIO_VER")) return true;
  alert("Você não tem permissão para acessar Patrimônio.");
  window.location.href = "dashboard.html";
  return false;
}

function aplicarMenuPorPermissaoBDR(){
  if(typeof window.bdrAplicarMenuEstavelSemPiscar === "function"){
    window.bdrAplicarMenuEstavelSemPiscar();
    return;
  }

  document.querySelectorAll(".bdr-menu .bdr-menu-btn").forEach(el => {
    const permissao = el.getAttribute("data-permissao");
    el.hidden = !usuarioTemPermissao(permissao);
    el.style.display = usuarioTemPermissao(permissao) ? "" : "none";
  });
}

function valor(id){
  const el = document.getElementById(id);
  if(!el) return "";
  return String(el.value || "").trim();
}

function moedaParaNumero(valorTexto){
  if(!valorTexto) return null;

  return Number(
    valorTexto
      .replace(/\./g, "")
      .replace(",", ".")
      .replace(/[^\d.]/g, "")
  ) || null;
}



function bdrCodigoObraLimpo(codigo){
  return String(codigo || "")
    .trim()
    .replace(/[^0-9A-Za-z]/g, "")
    .toUpperCase();
}

function bdrMontarCodigoPatrimonio(codigoObra, sequencial){
  const cod = bdrCodigoObraLimpo(codigoObra);

  if(!cod){
    throw new Error("Código da obra/setor não informado.");
  }

  return "PAT-" + cod + String(Number(sequencial || 1)).padStart(4, "0");
}

function bdrExtrairSequencialPatrimonio(codigo_qr, codigoObra){
  const prefixo = "PAT-" + bdrCodigoObraLimpo(codigoObra);
  const codigo = String(codigo_qr || "");

  if(!codigo.startsWith(prefixo)) return 0;

  const final = codigo.replace(prefixo, "").replace(/\D/g, "");
  return Number(final) || 0;
}

async function bdrProximoSequencialObra(obra, contexto={}){
  const codigoObra = bdrCodigoObraLimpo(obra?.codigo_obra);

  if(!codigoObra){
    throw new Error("A obra/setor selecionada não tem código cadastrado.");
  }

  const prefixoCodigo = "PAT-" + codigoObra;
  let maior = 0;

  const onlineReal = typeof contexto.onlineReal === "boolean"
    ? contexto.onlineReal
    : await patrimonioOnlineReal();

  if(onlineReal){
    const { data, error } = await db()
      .from("patrimonio")
      .select("codigo_qr")
      .like("codigo_qr", prefixoCodigo + "%")
      .order("id", { ascending:false })
      .limit(500);

    if(error) throw error;

    (data || []).forEach(p => {
      const seq = bdrExtrairSequencialPatrimonio(p.codigo_qr, codigoObra);
      if(seq > maior) maior = seq;
    });
  }else{
    const cachePat = await BDROfflineDB.lerTabela("patrimonio") || [];
    const locais = patrimonios || [];
    const todos = [...cachePat, ...locais];

    todos.forEach(p => {
      const seq = bdrExtrairSequencialPatrimonio(p.codigo_qr, codigoObra);
      if(seq > maior) maior = seq;
    });
  }

  return maior + 1;
}


function bdrValorPatrimonioValido(){
  const valorNumero = moedaParaNumero(valor("valor_bem"));
  return Number.isFinite(Number(valorNumero)) && Number(valorNumero) > 0;
}

function bdrSetGerandoPatrimonio(gerando){
  const btn = document.getElementById("btnGerarPatrimonio");
  if(!btn) return;
  btn.disabled = !!gerando;
  btn.style.opacity = gerando ? "0.65" : "";
  btn.style.cursor = gerando ? "not-allowed" : "";
  btn.innerText = gerando ? "Salvando patrimônio..." : "Gerar Patrimônio";
}

function preencherFiltroObraPatrimonio(){
  const filtro = document.getElementById("filtroObra");
  if(!filtro) return;

  const valorAtual = filtro.value;
  filtro.innerHTML = `<option value="">Todas as obras/setores</option>`;

  (obras || []).forEach(o => {
    const texto = `${o.codigo_obra || "-"} - ${o.nome || "-"}`;
    filtro.innerHTML += `<option value="${o.id}">${texto}</option>`;
  });

  // O filtro usa os vinculos confirmados, nao a antiga obra principal do cadastro.
  const global = usuarioPodeVerTodasObras();
  const ids = idsObrasAtuacaoUsuarioBDR();
  filtro.disabled = !global && ids.length <= 1;
  if(!global && ids.length === 1){
    filtro.value = [...filtro.options].some(op => op.value === String(ids[0])) ? String(ids[0]) : "";
    window.atlasSincronizarCombosPatrimonio?.();
    return;
  }

  if(valorAtual && [...filtro.options].some(op => op.value === valorAtual)){
    filtro.value = valorAtual;
  }
}

function formatarMoeda(valor){
  if(valor === null || valor === undefined || valor === ""){
    return "R$ 0,00";
  }

  return Number(valor).toLocaleString("pt-BR", {
    style:"currency",
    currency:"BRL"
  });
}

function mascaraMoeda(input){
  if(!input) return;

  const valorAntes = String(input.value || "");
  const inicioSelecao = Number.isInteger(input.selectionStart)
    ? input.selectionStart
    : valorAntes.length;

  // Quantos algarismos existiam à direita do cursor antes de formatar.
  // Isso permite editar no meio do valor sem jogar o cursor para o final.
  const digitosDireita = (valorAntes.slice(inicioSelecao).match(/\d/g) || []).length;
  const digitos = valorAntes.replace(/\D/g, "");

  if(!digitos){
    input.value = "";
    return;
  }

  const centavos = Number(digitos);
  const formatado = (centavos / 100).toLocaleString("pt-BR", {
    minimumFractionDigits:2,
    maximumFractionDigits:2,
    useGrouping:true
  });

  input.value = formatado;

  // Restaura a posição lógica do cursor contando os algarismos da direita.
  let novaPosicao = formatado.length;
  let encontrados = 0;

  while(novaPosicao > 0 && encontrados < digitosDireita){
    novaPosicao--;
    if(/\d/.test(formatado[novaPosicao])) encontrados++;
  }

  try{
    input.setSelectionRange(novaPosicao, novaPosicao);
  }catch(_){}
}



let atlasObraIndice = -1;
let atlasObraResultados = [];
let atlasObraComboIniciado = false;

function atlasNormalizarBuscaObra(valor){
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
}

// Ordenação natural por código: 04, 10, 720, 735, 10001.
function atlasOrdenarObrasPorCodigo(lista){
  const comparador = new Intl.Collator("pt-BR", {numeric:true, sensitivity:"base"});
  return [...(lista || [])].sort((a,b) =>
    comparador.compare(String(a.codigo_obra ?? ""), String(b.codigo_obra ?? "")) ||
    comparador.compare(String(a.nome ?? ""), String(b.nome ?? ""))
  );
}

function atlasNomeObraPatrimonio(p){
  const id=p?.obra_id;
  const obra=id==null?null:(obras||[]).find(o=>String(o.id)===String(id));
  return obra?atlasTextoObra(obra):(id==null?"Sem obra":"Obra ID "+id+" (não disponível)");
}

function atlasTextoObra(obra){
  return `${obra?.codigo_obra || "-"} - ${obra?.nome || "-"}`;
}

function atlasObraSelecionadaAtual(){
  const select = document.getElementById("obraSelect");
  if(!select?.value) return null;
  return (obras || []).find(o => String(o.id) === String(select.value)) || null;
}

function atlasFecharSugestoesObra(){
  document.getElementById("obraSugestoes")?.classList.remove("ativo");
  atlasObraIndice = -1;
}

function atlasSincronizarCampoObra(){
  const select = document.getElementById("obraSelect");
  const input = document.getElementById("obraBusca");
  const seta = document.getElementById("obraComboSeta");

  if(!select || !input) return;

  const obra = atlasObraSelecionadaAtual();
  input.value = obra ? atlasTextoObra(obra) : "";

  const bloqueado = Boolean(select.disabled);
  input.disabled = bloqueado;
  if(seta) seta.disabled = bloqueado;
}

function atlasFiltrarObras(termo, abrirTudo = false){
  const normalizado = atlasNormalizarBuscaObra(termo);

  atlasObraResultados = (obras || []).filter(obra => {
    if(abrirTudo || !normalizado) return true;

    const codigo = atlasNormalizarBuscaObra(obra.codigo_obra);
    const nome = atlasNormalizarBuscaObra(obra.nome);
    const completo = atlasNormalizarBuscaObra(atlasTextoObra(obra));

    return codigo.includes(normalizado)
      || nome.includes(normalizado)
      || completo.includes(normalizado);
  }).slice(0, 80);

  atlasObraIndice = atlasObraResultados.length ? 0 : -1;
  atlasRenderizarSugestoesObra();
}

function atlasRenderizarSugestoesObra(){
  const lista = document.getElementById("obraSugestoes");
  if(!lista) return;

  if(!atlasObraResultados.length){
    lista.innerHTML = `<div class="atlas-obra-vazio">Nenhuma obra encontrada.</div>`;
    lista.classList.add("ativo");
    return;
  }

  lista.innerHTML = atlasObraResultados.map((obra, indice) => `
    <button type="button"
            class="atlas-obra-opcao ${indice === atlasObraIndice ? "selecionada" : ""}"
            data-obra-id="${obra.id}">
      ${atlasTextoObra(obra)}
    </button>
  `).join("");

  lista.classList.add("ativo");

  lista.querySelectorAll(".atlas-obra-opcao").forEach(botao => {
    botao.addEventListener("mousedown", evento => evento.preventDefault());
    botao.addEventListener("click", () => {
      atlasSelecionarObraCombo(botao.dataset.obraId, false);
    });
  });
}

async function atlasSelecionarObraCombo(obraId, confirmarAutomaticamente = false){
  const select = document.getElementById("obraSelect");
  const input = document.getElementById("obraBusca");
  if(!select || !input) return false;

  const obra = (obras || []).find(o => String(o.id) === String(obraId));
  if(!obra) return false;

  select.value = String(obra.id);
  input.value = atlasTextoObra(obra);
  atlasFecharSugestoesObra();

  if(confirmarAutomaticamente && !window.obraTravada){
    await alternarTravaObra();
  }

  if(window.obraTravada){
    setTimeout(() => document.getElementById("nome_bem")?.focus(), 30);
  }

  return true;
}

async function atlasConfirmarObraDigitada(){
  const input = document.getElementById("obraBusca");
  if(!input || input.disabled) return false;

  const termo = atlasNormalizarBuscaObra(input.value);
  if(!termo) return false;

  const exata = (obras || []).find(obra =>
    atlasNormalizarBuscaObra(obra.codigo_obra) === termo ||
    atlasNormalizarBuscaObra(atlasTextoObra(obra)) === termo
  );

  const candidatas = exata
    ? [exata]
    : (atlasObraResultados.length
        ? atlasObraResultados
        : (obras || []).filter(obra =>
            atlasNormalizarBuscaObra(atlasTextoObra(obra)).includes(termo)
          ));

  if(candidatas.length === 1){
    return atlasSelecionarObraCombo(candidatas[0].id, false);
  }

  if(atlasObraIndice >= 0 && candidatas[atlasObraIndice]){
    return atlasSelecionarObraCombo(candidatas[atlasObraIndice].id, false);
  }

  atlasFiltrarObras(input.value);
  return false;
}

function atlasAtualizarComboObras(){
  atlasSincronizarCampoObra();

  const input = document.getElementById("obraBusca");
  if(input && !input.disabled && document.activeElement === input){
    atlasFiltrarObras(input.value);
  }
}

function atlasIniciarComboObras(){
  if(atlasObraComboIniciado) return;

  const input = document.getElementById("obraBusca");
  const seta = document.getElementById("obraComboSeta");
  const lista = document.getElementById("obraSugestoes");
  const select = document.getElementById("obraSelect");

  if(!input || !seta || !lista || !select) return;
  atlasObraComboIniciado = true;

  input.addEventListener("focus", () => {
    if(!input.disabled) atlasFiltrarObras(input.value);
  });

  // A obra atualmente selecionada é estado do seletor, não texto de pesquisa.
  // Na primeira edição, limpa o rótulo exibido antes de deixar o navegador
  // inserir/apagar o conteúdo digitado pelo usuário.
  input.addEventListener("beforeinput", (evento) => {
    if(input.disabled || !select.value) return;

    const obraSelecionada = atlasObraSelecionadaAtual();
    if(!obraSelecionada) return;

    if(input.value === atlasTextoObra(obraSelecionada) && (
      evento.inputType.startsWith("insert") ||
      evento.inputType.startsWith("delete")
    )){
      input.value = "";
      select.value = "";
    }
  });

  input.addEventListener("input", () => {
    select.value = "";
    atlasFiltrarObras(input.value);
  });

  input.addEventListener("keydown", async evento => {
    if(evento.key === "ArrowDown"){
      evento.preventDefault();
      if(!lista.classList.contains("ativo")) atlasFiltrarObras(input.value);
      if(atlasObraResultados.length){
        atlasObraIndice = Math.min(atlasObraIndice + 1, atlasObraResultados.length - 1);
        atlasRenderizarSugestoesObra();
      }
      return;
    }

    if(evento.key === "ArrowUp"){
      evento.preventDefault();
      if(atlasObraResultados.length){
        atlasObraIndice = Math.max(atlasObraIndice - 1, 0);
        atlasRenderizarSugestoesObra();
      }
      return;
    }

    if(evento.key === "Enter"){
      evento.preventDefault();
      await atlasConfirmarObraDigitada();
      return;
    }

    if(evento.key === "Tab"){
      /*
       * TAB apenas confirma a opção digitada no campo interno.
       * O lançamento só fica travado quando o usuário aciona
       * explicitamente o botão "Confirmar obra".
       */
      await atlasConfirmarObraDigitada();
      return;
    }

    if(evento.key === "Escape"){
      atlasFecharSugestoesObra();
    }
  });

  input.addEventListener("blur", () => {
    setTimeout(() => {
      atlasFecharSugestoesObra();
      const selecionada = atlasObraSelecionadaAtual();
      if(selecionada){
        input.value = atlasTextoObra(selecionada);
      }
    }, 140);
  });

  seta.addEventListener("click", () => {
    if(input.disabled) return;

    if(lista.classList.contains("ativo")){
      atlasFecharSugestoesObra();
    }else{
      input.focus();
      atlasFiltrarObras("", true);
    }
  });

  document.addEventListener("click", evento => {
    if(!document.getElementById("atlasObraCombo")?.contains(evento.target)){
      atlasFecharSugestoesObra();
    }
  });

  select.addEventListener("change", atlasSincronizarCampoObra);
  atlasSincronizarCampoObra();
}


// Destino de transferência: seletor nativo em telas móveis/touch e busca inline no PC.
// O select continua sendo a única fonte do ID; nenhuma opção é criada pelo seletor visual.
const atlasSeletoresDestino = new WeakMap();
function atlasMontarSeletorDestino(select){
  if(!select) return null;
  if(atlasSeletoresDestino.has(select)){
    const existente=atlasSeletoresDestino.get(select);
    existente.atualizar();
    return existente;
  }
  const campo=document.createElement("div");
  campo.className="atlas-transfer-picker";
  const linha=document.createElement("div");linha.className="atlas-transfer-picker-linha";
  const busca=document.createElement("input");
  busca.type="text";busca.id=select.id+"BuscaVisual";busca.autocomplete="off";
  busca.placeholder="Pesquisar código ou nome da obra...";
  busca.setAttribute("role","combobox");busca.setAttribute("aria-label","Pesquisar obra de destino");
  busca.setAttribute("aria-autocomplete","list");busca.setAttribute("aria-expanded","false");
  const seta=document.createElement("button");seta.type="button";seta.textContent="⌄";
  seta.setAttribute("aria-label","Mostrar obras de destino");seta.setAttribute("aria-expanded","false");
  const lista=document.createElement("div");lista.id=select.id+"OpcoesVisuais";lista.className="atlas-transfer-picker-opcoes";
  lista.setAttribute("role","listbox");lista.hidden=true;busca.setAttribute("aria-controls",lista.id);seta.setAttribute("aria-controls",lista.id);
  const resumo=document.createElement("div");resumo.className="atlas-transfer-destino-confirmado";resumo.setAttribute("aria-live","polite");resumo.hidden=true;
  linha.append(busca,seta);campo.append(linha,lista);select.insertAdjacentElement("afterend",campo);campo.insertAdjacentElement("afterend",resumo);
  select.classList.add("atlas-transfer-nativo");select.removeAttribute("aria-hidden");select.removeAttribute("tabindex");
  const nome=op=>op?.title||op?.textContent?.trim()||"";
  const selecionada=()=>[...select.options].find(op=>op.value&&op.value===select.value&&!op.disabled);
  const fechar=()=>{lista.hidden=true;busca.setAttribute("aria-expanded","false");seta.setAttribute("aria-expanded","false");};
  const sincronizar=(texto=true)=>{
    const op=selecionada();
    if(texto)busca.value=op?nome(op):"";
    resumo.hidden=!op||select.disabled||select.style.display==="none";
    resumo.textContent=op?"Destino selecionado: "+nome(op):"";
  };
  const midiaDestino=window.matchMedia("(max-width: 760px), (pointer: coarse)");
  const atualizar=()=>{
    const rotulo=document.querySelector(`label[for="${select.id}"],label[for="${busca.id}"]`);
    if(rotulo)rotulo.htmlFor=midiaDestino.matches?select.id:busca.id;
    fechar();campo.hidden=select.disabled||select.style.display==="none";
    busca.disabled=select.disabled;seta.disabled=select.disabled;sincronizar();
  };
  const mostrar=(termo="")=>{
    if(select.disabled||campo.hidden)return;
    const filtro=atlasNormalizarBuscaObra(termo);
    const itens=[...select.options].filter(op=>op.value&&!op.disabled&&(!filtro||atlasNormalizarBuscaObra(nome(op)).includes(filtro)));
    lista.replaceChildren();
    for(const op of itens){
      const item=document.createElement("button");item.type="button";item.textContent=nome(op);
      item.setAttribute("role","option");item.setAttribute("aria-selected",String(select.value===op.value));
      item.addEventListener("click",()=>{
        // Não refocar o input: evita reabrir a lista e apagar a seleção.
        select.value=op.value;select.dispatchEvent(new Event("change",{bubbles:true}));
      });
      lista.append(item);
    }
    if(!itens.length){const vazio=document.createElement("div");vazio.className="atlas-transfer-picker-vazio";vazio.textContent="Nenhuma obra encontrada";lista.append(vazio);}
    lista.hidden=false;busca.setAttribute("aria-expanded","true");seta.setAttribute("aria-expanded","true");
  };
  busca.addEventListener("focus",()=>{if(lista.hidden)mostrar(selecionada()?"":busca.value);});
  busca.addEventListener("click",()=>{if(lista.hidden)mostrar(selecionada()?"":busca.value);});
  busca.addEventListener("input",()=>{select.value="";sincronizar(false);mostrar(busca.value);});
  seta.addEventListener("click",()=>{if(lista.hidden)mostrar("");else{fechar();sincronizar();}});
  busca.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!lista.hidden){e.preventDefault();e.stopPropagation();fechar();sincronizar();}
    else if(e.key==="ArrowDown"){e.preventDefault();if(lista.hidden)mostrar("");lista.querySelector("button")?.focus();}
    else if(e.key==="Enter"&&!lista.hidden){e.preventDefault();lista.querySelector("button")?.click();}
  });
  lista.addEventListener("keydown",e=>{
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();fechar();sincronizar();seta.focus();}
    else if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault();const botoes=[...lista.querySelectorAll("button")];const i=botoes.indexOf(document.activeElement);
      botoes[Math.max(0,Math.min(botoes.length-1,i+(e.key==="ArrowDown"?1:-1)))]?.focus();
    }
  });
  // Sem blur com temporizador nem opções portadas para fora do modal.
  document.addEventListener("pointerdown",e=>{if(!campo.contains(e.target)&&!lista.hidden){fechar();sincronizar();}});
  campo.addEventListener("focusout",e=>{if(e.relatedTarget&&!campo.contains(e.relatedTarget)){fechar();sincronizar();}});
  select.addEventListener("change",()=>{fechar();sincronizar();});
  midiaDestino.addEventListener?.("change",atualizar);
  const ui={atualizar,fechar};atlasSeletoresDestino.set(select,ui);atualizar();return ui;
}
window.atlasMontarSeletorDestino=atlasMontarSeletorDestino;
function atlasSincronizarDestinoTransferencia(){
  const select=document.getElementById("novaObraSelect");
  if(!select)return;
  atlasMontarSeletorDestino(select);
}

async function carregarObras(onlineInicial,escopoConfirmado=false){
  if(!escopoConfirmado)await atlasCarregarEscoposPatrimonio();
  const u=usuarioAtual();
  const owner=usuarioOwnerBDR(u);

  // O catálogo de destinos é independente do escopo administrativo de Patrimônio.
  // A RPC consulta as permissões do usuário autenticado no servidor, sem ampliar a RLS de obras.
  const preencher = (todas, destinosAutorizados=[]) => {
    const permitidas=new Set(idsObrasAtuacaoUsuarioBDR());
    obras=atlasOrdenarObrasPorCodigo(owner ? todas : todas.filter(o=>permitidas.has(String(o.id))));
    atlasObrasTransferenciaCarregadas=atlasOrdenarObrasPorCodigo(owner ? todas : destinosAutorizados);
    const select=document.getElementById("obraSelect");
    const novaSelect=document.getElementById("novaObraSelect");
    if(!select || !novaSelect) return;
    select.replaceChildren(new Option("Selecione a obra/setor", ""));
    novaSelect.replaceChildren(new Option("Selecione nova obra/setor", ""));
    obras.forEach(o=>select.add(new Option(`${o.codigo_obra||"-"} - ${o.nome||"-"}`,String(o.id))));
    atlasObrasTransferenciaCarregadas.forEach(o=>novaSelect.add(new Option(`${o.codigo_obra||"-"} - ${o.nome||"-"}`,String(o.id))));
    preencherFiltroObraPatrimonio();
    atlasIniciarComboObras();
    atlasAtualizarComboObras();
    aplicarRegraObraLancamentoBDR();
    atlasSincronizarDestinoTransferencia();
  };

  try{
    if(!(typeof onlineInicial === "boolean" ? onlineInicial : await patrimonioOnlineReal())){
      // Sem sessão autenticada, não inferir destinos a partir do cache administrativo.
      preencher(await BDROfflineDB.lerTabela("obras")||[]);
      mostrarAvisoModoOffline();
      return;
    }
    const cliente=db();
    const [consultaObras, consultaDestinos]=await Promise.all([
      cliente.from("obras").select("*").eq("ativa",true).order("nome"),
      owner ? Promise.resolve({data:[],error:null}) : (async()=>{
        // Só no primeiro carregamento, após a confirmação remota de perfil.
        const motor=atlasPatMotorConfirmado;
        const dados=await motor?.consultarDestinos?.();
        return dados!==null && dados!==undefined
          ? {data:dados,error:null} : cliente.rpc("atlas_obras_destino_expedicao");
      })()
    ]);
    if(consultaObras.error) throw consultaObras.error;
    // Falha na RPC não deve habilitar destinos por fallback de cache ou empresa.
    if(consultaDestinos.error) console.error("Patrimônio: destinos de transferência indisponíveis.",consultaDestinos.error);
    const todas=consultaObras.data||[];
    // A lista online é a fonte de verdade: uma obra excluída não pode continuar travada.
    const idsAtuais = new Set(todas.map(o => String(o.id)));
    const obraAnterior = String(window.obraAtiva?.id || localStorage.getItem("obraAtivaId") || "");
    if(obraAnterior && !idsAtuais.has(obraAnterior)){
      window.obraAtiva = null;
      window.obraTravada = false;
      localStorage.removeItem("obraAtivaId");
      localStorage.removeItem("obraTravada");
    }
    preencher(todas,consultaDestinos.error ? [] : (consultaDestinos.data||[]));
    if(window.BDROfflineDB?.salvarTabela) void Promise.resolve().then(()=>BDROfflineDB.salvarTabela("obras",todas)).catch(e=>console.warn("Patrimônio: cache de obras indisponível.",e?.message||e));
  }catch(erro){
    console.warn("Patrimônio: usando cache de obras; destinos de transferência indisponíveis.",erro);
    preencher(await BDROfflineDB.lerTabela("obras")||[]);
    BDR_PATRIMONIO_ONLINE_REAL=false;
    mostrarAvisoModoOffline();
  }
}

async function alternarTravaObra(){

  if(!usuarioTemPermissao("PATRIMONIO_CRIAR")){
    alert("Você não tem permissão para alterar obra de lançamento.");
    return;
  }

  if(!usuarioPodeLancarQualquerObra()){
    aplicarRegraObraLancamentoBDR();
    alert("Este usuário só pode lançar patrimônio na própria obra vinculada ao cadastro dele.");
    return;
  }

  if(window.obraTravada){
    const temDados =
      valor("nome_bem") ||
      valor("valor_bem") ||
      valor("observacao") ||
      valor("tipo_item");

    if(temDados){
      const ok = await bdrConfirmarAtlas(
        "Você vai alterar a obra de lançamento.\n\n" +
        "Os dados preenchidos no formulário serão mantidos.\n\n" +
        "Deseja destravar para escolher outra obra?"
      );
      if(!ok) return;
    }

    destravarObra();
    return;
  }

  let obra_id = document.getElementById("obraSelect").value;

  if(!obra_id && document.getElementById("obraBusca")?.value){
    const selecionouDigitacao = await atlasConfirmarObraDigitada();
    if(!selecionouDigitacao) return;
    obra_id = document.getElementById("obraSelect").value;
  }

  if(!obra_id){
    alert("Selecione uma obra/setor para travar.");
    return;
  }

  const obraSelecionada = obras.find(
    o => String(o.id) === String(obra_id)
  );

  if(!usuarioOwnerBDR(usuarioAtual()) && !idsObrasAtuacaoUsuarioBDR().includes(String(obra_id))){
    alert("Esta obra não está liberada para este usuário.");
    return;
  }

  if(!obraSelecionada){
    alert("Obra não encontrada.");
    return;
  }

  window.obraAtiva = obraSelecionada;
  window.obraTravada = true;

  localStorage.setItem("obraAtivaId", obraSelecionada.id);
  localStorage.setItem("obraTravada", "SIM");

  atualizarVisualTrava();
}

function destravarObra(){
  if(!usuarioPodeLancarQualquerObra()){
    aplicarRegraObraLancamentoBDR();
    return;
  }

  window.obraTravada = false;
  window.obraAtiva = null;

  localStorage.removeItem("obraAtivaId");
  localStorage.removeItem("obraTravada");

  atualizarVisualTrava();
}

function atualizarVisualTrava(){

  const btn = document.getElementById("btnTravarObra");
  const textoTopo = document.getElementById("obraAtivaTexto");
  const select = document.getElementById("obraSelect");
  const helper = document.getElementById("obraLockHelper");

  if(window.obraTravada && window.obraAtiva){

    if(select){
      select.value = String(window.obraAtiva.id);
      select.disabled = true;
      select.title = "Obra ativa para lançamento. Clique no cadeado para alterar.";
    }

    if(btn){
      btn.className = "lock-btn lock-on";
      btn.innerText = "🟢 🔒 Obra ativa";
      btn.title = "Clique para destravar e escolher outra obra.";
    }

    if(helper){
      helper.innerText =
        "🟢 Lançando nesta obra. Clique no cadeado para alterar antes de escolher outra.";
    }

    if(textoTopo){
      textoTopo.innerText =
        "🔒 OBRA ATIVA: " +
        (window.obraAtiva.codigo_obra || "-") +
        " - " +
        (window.obraAtiva.nome || "-");
    }

  }else{

    if(select){
      select.disabled = false;
      select.title = "Escolha a obra e confirme para travar o lançamento.";
    }

    if(btn){
      btn.className = "lock-btn lock-off";
      btn.innerText = "✅ Confirmar obra";
      btn.title = "Confirmar a obra selecionada para lançamento.";
    }

    if(helper){
      helper.innerText =
        "🔓 Escolha a obra e confirme. Depois disso, todos os patrimônios serão lançados nela.";
    }

    if(textoTopo){
      textoTopo.innerText = "🔓 Escolha uma obra de lançamento";
    }
  }

  /*
   * O select real fica oculto. Esta sincronização é indispensável
   * para bloquear/desbloquear também o campo visível "obraBusca".
   */
  atlasSincronizarCampoObra();
}

function obterObraParaLancamento(){

  if(!usuarioPodeLancarQualquerObra()){
    const obraUsuario = obraVinculadaUsuarioBDR();
    if(obraUsuario){
      window.obraAtiva = obraUsuario;
      window.obraTravada = true;
      return obraUsuario;
    }
    return null;
  }

  if(window.obraTravada && window.obraAtiva){
    // Não confiar no objeto antigo guardado em memória: conferir o catálogo carregado.
    return (obras || []).find(o => String(o.id) === String(window.obraAtiva.id)) || null;
  }

  const obra_id = document.getElementById("obraSelect").value;

  if(!obra_id){
    return null;
  }

  const obraSelecionada = obras.find(
    o => String(o.id) === String(obra_id)
  );

  return obraSelecionada || null;
}



const ATLAS_NOMES_PATRIMONIO_PADRAO = [
  "ESMERILHADEIRA",
  "ESMERILHADEIRA ANGULAR",
  "FURADEIRA",
  "FURADEIRA DE IMPACTO",
  "FURADEIRA DE BANCADA",
  "PARAFUSADEIRA",
  "PARAFUSADEIRA DE IMPACTO",
  "MARTELETE",
  "SERRA CIRCULAR",
  "SERRA MÁRMORE",
  "SERRA TICO-TICO",
  "LIXADEIRA",
  "POLITRIZ",
  "COMPRESSOR DE AR",
  "MÁQUINA DE SOLDA",
  "GERADOR",
  "BETONEIRA",
  "LAVADORA DE ALTA PRESSÃO",
  "MOTOBOMBA",
  "TRATOR",
  "COLHEITADEIRA",
  "RETROESCAVADEIRA",
  "PÁ-CARREGADEIRA",
  "ESCAVADEIRA",
  "MOTONIVELADORA",
  "ROLO COMPACTADOR",
  "EMPILHADEIRA",
  "PLATAFORMA ELEVATÓRIA",
  "CAMINHÃO",
  "CAMINHONETE",
  "AUTOMÓVEL",
  "MOTOCICLETA",
  "NOTEBOOK",
  "COMPUTADOR",
  "MONITOR",
  "IMPRESSORA",
  "TELEVISÃO",
  "RÁDIO COMUNICADOR",
  "ROTEADOR",
  "NOBREAK",
  "MULTÍMETRO",
  "FONTE DE ALIMENTAÇÃO",
  "BANCADA DE OFICINA",
  "ARMÁRIO",
  "MESA",
  "CADEIRA"
];

let atlasIndiceSugestaoPatrimonio = -1;
let atlasCatalogoGlobalPatrimonio = [];
let atlasSugestoesPatrimonioAtuais = [];

function atlasNormalizarTextoSugestao(texto){
  return String(texto || "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g,"");
}

function atlasChaveCatalogoPatrimonio(item){
  return [item?.nome_bem,item?.marca,item?.modelo]
    .map(atlasNormalizarTextoSugestao)
    .join('|');
}

async function atlasCarregarCatalogoGlobalPatrimonio(){
  // Fonte independente das obras autorizadas: apenas campos tecnicos
  // da tabela de catalogo, nunca registros completos de outras obras.
  const tabelaCache = 'atlas_catalogo_patrimonio';
  let fonte = [];

  if(await patrimonioOnlineReal() && db()){
    try{
      const tamanhoPagina = 1000;
      for(let inicio=0; ; inicio+=tamanhoPagina){
        const {data,error}=await db()
          .from('atlas_catalogo_patrimonio')
          .select('chave,nome_bem,marca,modelo,tipo_item,tipo_outro,combustivel,potencia,ncm,valor_referencia,valor_referencia_amostras')
          .order('chave',{ascending:true})
          .range(inicio,inicio+tamanhoPagina-1);
        if(error) throw error;
        const pagina=data||[];
        fonte.push(...pagina);
        if(pagina.length<tamanhoPagina) break;
      }
      if(window.BDROfflineDB?.salvarTabela){
        await BDROfflineDB.salvarTabela(tabelaCache,fonte);
      }
    }catch(e){
      console.warn('Atlas Patrimonio: catalogo tecnico online indisponivel.',e?.message||e);
      fonte=[];
    }
  }

  if(!fonte.length && window.BDROfflineDB?.lerTabela){
    try{
      fonte=await BDROfflineDB.lerTabela(tabelaCache)||[];
    }catch(e){
      console.warn('Atlas Patrimonio: cache tecnico indisponivel.',e?.message||e);
      fonte=[];
    }
  }

  const mapa=new Map();
  (fonte||[]).forEach(item=>{
    const nome=String(item?.nome_bem||'').trim();
    if(!nome) return;
    const registro={
      id:null,
      catalogo:true,
      chave:String(item?.chave||''),
      nome_bem:nome.toUpperCase(),
      marca:String(item?.marca||'').trim().toUpperCase(),
      modelo:String(item?.modelo||'').trim().toUpperCase(),
      tipo_item:String(item?.tipo_item||'').trim().toUpperCase(),
      tipo_outro:String(item?.tipo_outro||'').trim().toUpperCase(),
      combustivel:String(item?.combustivel||'').trim().toUpperCase(),
      potencia:String(item?.potencia||'').trim().toUpperCase(),
      ncm:String(item?.ncm||'').trim(),
      valor_referencia:Number(item?.valor_referencia)||null,
      valor_referencia_amostras:Math.max(0,Number(item?.valor_referencia_amostras)||0)
    };
    const chave=atlasChaveCatalogoPatrimonio(registro);
    if(chave && !mapa.has(chave)) mapa.set(chave,registro);
  });

  atlasCatalogoGlobalPatrimonio=[...mapa.values()]
    .sort((a,b)=>a.nome_bem.localeCompare(b.nome_bem,'pt-BR'));
}

function atlasCatalogoNomesPatrimonio(){
  // Os patrimonios locais complementam a busca, sem ampliar o escopo da obra.
  // Preferir o patrimonio cadastrado na obra ativa e o registro mais recente.
  // O catalogo global segue disponivel quando nao existe modelo local.
  const obraAtual=String(atlasObraSelecionadaAtual()?.id || window.obraAtiva?.id || '');
  const locais=[...(patrimonios||[])]
    .sort((a,b)=>{
      const aObra=obraAtual && String(a?.obra_id)===obraAtual ? 1 : 0;
      const bObra=obraAtual && String(b?.obra_id)===obraAtual ? 1 : 0;
      return bObra-aObra || (Number(b?.id)||0)-(Number(a?.id)||0);
    })
    .map(p=>({
    id:p?.id,
    catalogo:false,
    nome_bem:String(p?.nome_bem||'').trim().toUpperCase(),
    marca:String(p?.marca||'').trim().toUpperCase(),
    modelo:String(p?.modelo||'').trim().toUpperCase(),
    tipo_item:String(p?.tipo_item||'').trim().toUpperCase(),
    tipo_outro:String(p?.tipo_outro||'').trim().toUpperCase(),
    combustivel:String(p?.combustivel||'').trim().toUpperCase(),
    potencia:String(p?.potencia||'').trim().toUpperCase(),
    ncm:String(p?.ncm||'').trim(),
    valor_referencia:Number(p?.valor_bem)||null,
    valor_referencia_amostras:1
  })).filter(p=>p.nome_bem);

  const padrao=ATLAS_NOMES_PATRIMONIO_PADRAO.map(nome=>({
    id:null,catalogo:false,nome_bem:nome,marca:'',modelo:''
  }));
  const mapa=new Map();
  // Se ha um modelo autorizado da propria obra, ele tem precedencia
  // sobre a ficha global sem preco. Nunca consulta ativos de obras ocultas.
  [...locais,...atlasCatalogoGlobalPatrimonio,...padrao].forEach(item=>{
    const chave=atlasChaveCatalogoPatrimonio(item);
    if(chave && !mapa.has(chave)) mapa.set(chave,item);
  });
  return [...mapa.values()].sort((a,b)=>a.nome_bem.localeCompare(b.nome_bem,'pt-BR'));
}

/* Autocomplete do cadastro: uma lista ativa, na top layer do próprio módulo.
   O fechamento depende da intenção do usuário, nunca de um timer de blur. */
const atlasMenuSugestoes = (() => {
  let ativo = null;
  let quadro = 0;
  function aberto(lista){ return ativo?.lista === lista; }
  function fechar(lista){
    if(!ativo || (lista && ativo.lista !== lista)) return;
    const estado = ativo;
    ativo = null;
    estado.campo.setAttribute('aria-expanded','false');
    estado.lista.classList.remove('ativo');
    if(estado.nativo && estado.lista.matches(':popover-open')) estado.lista.hidePopover();
    if(!estado.nativo){
      if(estado.ancora.isConnected) estado.ancora.replaceWith(estado.lista);
      else estado.lista.remove();
    }
    estado.lista.removeAttribute('style');
  }
  function posicionar(){
    quadro = 0;
    if(!ativo) return;
    const {campo,lista,ancora} = ativo;
    if(!campo.isConnected || !lista.isConnected || (ancora && !ancora.isConnected)) { fechar(); return; }
    const r = campo.getBoundingClientRect();
    const vv = window.visualViewport;
    const topo = vv?.offsetTop || 0;
    const esquerda = vv?.offsetLeft || 0;
    const largura = Math.min(document.documentElement.clientWidth, vv?.width || window.innerWidth);
    const altura = Math.min(document.documentElement.clientHeight, vv?.height || window.innerHeight);
    const limite = topo + altura;
    if(!r.width || !r.height || r.bottom <= topo || r.top >= limite){ fechar(); return; }
    const margem = 5;
    const ideal = campo.id === 'nome_bem' ? 221 : 198;
    const abaixo = limite - r.bottom - margem * 2;
    const acima = r.top - topo - margem * 2;
    const paraCima = abaixo < ideal && acima > abaixo;
    const disponivel = Math.max(0, paraCima ? acima : abaixo);
    if(disponivel < 24){ fechar(); return; }
    const w = Math.min(r.width, largura - margem * 2);
    const x = Math.max(esquerda + margem, Math.min(r.left, esquerda + largura - w - margem));
    Object.assign(lista.style, {left:`${x}px`, width:`${w}px`, maxHeight:`${Math.min(ideal,disponivel)}px`,
      top:paraCima?'auto':`${r.bottom+margem}px`, bottom:paraCima?`${document.documentElement.clientHeight-r.top+margem}px`:'auto'});
  }
  function agendar(){ if(ativo && !quadro) quadro = requestAnimationFrame(posicionar); }
  function abrir(campo,lista){
    if(!campo || !lista) return;
    if(!aberto(lista)){
      fechar();
      const nativo = typeof lista.showPopover === 'function';
      let ancora = null;
      if(nativo){ lista.setAttribute('popover','manual'); }
      else {
        ancora = document.createComment('atlas-menu-sugestoes');
        lista.replaceWith(ancora);
        document.body.append(lista);
      }
      ativo = {campo,lista,nativo,ancora};
      lista.classList.add('ativo');
      campo.setAttribute('aria-expanded','true');
      if(nativo) lista.showPopover();
    }
    posicionar();
  }
  function dentro(alvo){ return ativo && (alvo === ativo.campo || ativo.lista.contains(alvo)); }
  document.addEventListener('pointerdown', e => { if(ativo && !dentro(e.target)) fechar(); }, true);
  document.addEventListener('focusin', e => {
    // O scrollbar pode retirar o foco do input; o body não é uma nova escolha.
    if(ativo && e.target !== document.body && !dentro(e.target)) fechar();
  }, true);
  document.addEventListener('keydown', e => { if(ativo && e.key === 'Escape') fechar(); }, false);
  document.addEventListener('scroll', e => { if(ativo && !ativo.lista.contains(e.target)) agendar(); }, true);
  window.addEventListener('resize', agendar);
  window.visualViewport?.addEventListener('resize', agendar);
  window.visualViewport?.addEventListener('scroll', agendar);
  window.addEventListener('pagehide', () => fechar());
  return {abrir,fechar,aberto};
})();

function atlasAlternarSugestoesPatrimonio(){
  const lista = document.getElementById('atlasSugestoesPatrimonio');
  if(atlasMenuSugestoes.aberto(lista)) atlasFecharSugestoesPatrimonio();
  else atlasAtualizarSugestoesPatrimonio();
}

function atlasAtualizarSugestoesPatrimonio(){
  const input=document.getElementById('nome_bem');
  const lista=document.getElementById('atlasSugestoesPatrimonio');
  if(!input||!lista) return;

  const termo=atlasNormalizarTextoSugestao(input.value);
  atlasIndiceSugestaoPatrimonio=-1;
  if(termo.length<2){atlasFecharSugestoesPatrimonio();return;}

  // Cada palavra da busca pode estar no nome, marca ou modelo, mesmo
  // em ordem diferente. Prioriza correspondencia exata e modelos completos.
  const palavras=termo.split(/\s+/).filter(Boolean);
  atlasSugestoesPatrimonioAtuais=atlasCatalogoNomesPatrimonio()
    .map(item=>{
      const nome=atlasNormalizarTextoSugestao(item.nome_bem);
      const modelo=atlasNormalizarTextoSugestao(item.modelo);
      const texto=[nome,item.marca,modelo].map(atlasNormalizarTextoSugestao).join(' ');
      if(!palavras.every(palavra=>texto.includes(palavra))) return null;
      const pontos=(nome===termo?1000:0)+(nome.startsWith(termo)?150:0)+
        (modelo===termo?120:0)+(item.catalogo?10:0)+
        (item.marca?5:0)+(item.modelo?8:0)+(/^\d{8}$/.test(item.ncm||'')?12:0);
      return {item,pontos};
    })
    .filter(Boolean)
    .sort((a,b)=>b.pontos-a.pontos||a.item.nome_bem.localeCompare(b.item.nome_bem,'pt-BR'))
    .slice(0,20)
    .map(resultado=>resultado.item);

  if(!atlasSugestoesPatrimonioAtuais.length){atlasFecharSugestoesPatrimonio();return;}

  lista.innerHTML=atlasSugestoesPatrimonioAtuais.map((item,indice)=>{
    const valorRef=Number(item.valor_referencia);
    const resumoValor=Number.isFinite(valorRef) && valorRef>0
      ? 'Valor ref. R$ '+valorRef.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2})
      : '';
    const detalhe=[item.marca,item.modelo,item.ncm ? 'NCM '+item.ncm : '',resumoValor].filter(Boolean).join(' • ');
    return `<button type="button" class="atlas-sugestao" role="option" data-indice="${indice}"
      onmousedown="event.preventDefault()" onclick="atlasEscolherSugestaoPatrimonioIndice(${indice})">
      ${atlasEscaparHTML(item.nome_bem)}
      <small>${atlasEscaparHTML(detalhe||'Nome padronizado do catálogo')}</small>
    </button>`;
  }).join('');
  atlasMenuSugestoes.abrir(input,lista);
}

function atlasDefinirCampoSeExiste(id,valorCampo){
  if(valorCampo===null || valorCampo===undefined || String(valorCampo).trim()==='') return;
  const el=document.getElementById(id);
  if(!el) return;
  if(id==='valor_bem'){
    const numero=Number(valorCampo);
    if(Number.isFinite(numero)) el.value=numero.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
    return;
  }
  el.value=String(valorCampo);
}

function atlasNormalizarModeloParaNCM(texto){
  return atlasNormalizarTextoSugestao(texto).replace(/[^A-Z0-9]/g,'');
}

function atlasNcmCodigosCatalogoPatrimonio(registro){
  // Buscar referências exatas, incluindo conflitos, sem considerá-las validação fiscal.
  const nome=atlasNormalizarTextoSugestao(registro?.nome_bem);
  if(!nome) return [];

  const modelo=atlasNormalizarModeloParaNCM(registro?.modelo);
  const nomeCompacto=atlasNormalizarModeloParaNCM(registro?.nome_bem);
  const codigos=new Set();
  const adicionarCodigo=valor=>{
    const codigo=String(valor||'').trim();
    if(/^\d{8}$/.test(codigo)) codigos.add(codigo);
  };

  adicionarCodigo(registro?.ncm);

  (atlasCatalogoGlobalPatrimonio||[]).forEach(item=>{
    if(atlasNormalizarTextoSugestao(item?.nome_bem)!==nome) return;
    const modeloCandidato=atlasNormalizarModeloParaNCM(item?.modelo);

    // Modelos diferentes nao podem compartilhar NCM por suposicao.
    if(modelo && modeloCandidato && modelo!==modeloCandidato) return;
    // Sem modelo em um dos registros, exige que ele esteja explicito no nome.
    if(modelo && !modeloCandidato && !nomeCompacto.includes(modelo)) return;
    if(!modelo && modeloCandidato && !nomeCompacto.includes(modeloCandidato)) return;
    adicionarCodigo(item?.ncm);
  });

  return [...codigos];
}

// Sugestões fiscais: histórico interno mais classificação por características.
// Autopreenchimento é sugestão, nunca validação fiscal.
const atlasNcmEstados=new WeakMap();
const atlasNcmOrigemPopup=new WeakMap();
function atlasNcmEstado(prefixo=''){
  const nome=document.getElementById(prefixo+'nome_bem'), campo=document.getElementById(prefixo+'ncm');
  const aviso=document.getElementById(prefixo+'ncm_status'), lista=document.getElementById(prefixo+'ncm_resultados'), busca=document.getElementById(prefixo+'ncm_busca');
  if(!nome||!campo||!aviso||!lista||!busca)return null;
  let estado=atlasNcmEstados.get(campo);
  if(!estado){estado={versao:0,timer:null,auto:'',nome:'',catalogo:[],avisoAuto:''};atlasNcmEstados.set(campo,estado);}
  return {nome,campo,aviso,lista,busca,estado};
}
function atlasNcmIndicador(ctx){
  const lupa=document.getElementById(ctx.campo.id+'_lupa');
  if(!lupa)return;
  const n=ctx.lista.hidden?0:ctx.lista.childElementCount;
  lupa.dataset.sugestoes=String(n>0);
  lupa.title=n?(n===1?'1 opção disponível':n+' opções disponíveis')+'. Consulte e confira com a NF-e.':ctx.estado.auto&&ctx.campo.value===ctx.estado.auto?(ctx.estado.avisoAuto||'NCM sugerido automaticamente. Confira com a NF-e.'):'Consultar NCM';
  ctx.campo.title=ctx.estado.auto&&ctx.campo.value===ctx.estado.auto?(ctx.estado.avisoAuto||'Sugestão automática. Confira com a NF-e.'):'';
  ctx.campo.placeholder=n>0&&!ctx.campo.value?(n===1?'1 opção':n+' opções'):'NCM';
}
function atlasNcmFechar(prefixo='',focar=false){
  const popup=document.getElementById(prefixo+'ncm_popup'), lupa=document.getElementById(prefixo+'ncm_lupa');
  if(popup){
    popup.hidden=true;
    const origem=atlasNcmOrigemPopup.get(popup);
    if(origem){if(origem.isConnected)origem.appendChild(popup);else popup.remove();atlasNcmOrigemPopup.delete(popup);}
  }
  if(lupa){lupa.setAttribute('aria-expanded','false');if(focar)lupa.focus({preventScroll:true});}
}
function atlasNcmAbrir(prefixo=''){
  const ctx=atlasNcmEstado(prefixo),popup=document.getElementById(prefixo+'ncm_popup'),lupa=document.getElementById(prefixo+'ncm_lupa');
  if(!ctx||!popup||!lupa)return;
  if(!popup.hidden){atlasNcmFechar(prefixo,true);return;}
  atlasNcmFechar(prefixo?'':'edit_');
  // Evita clipping e deslocamento por transformações/overflow do grid ou modal de edição.
  if(popup.parentElement!==document.body){atlasNcmOrigemPopup.set(popup,popup.parentElement);document.body.appendChild(popup);}
  popup.hidden=false;lupa.setAttribute('aria-expanded','true');
  atlasNcmPosicionar(prefixo);
  const termo=ctx.campo.value.trim()||ctx.nome.value.trim();
  if(ctx.busca.value!==termo || ctx.lista.hidden){
    ctx.busca.value=termo;
    void atlasNcmPesquisar(prefixo,true);
  }
  ctx.busca.focus({preventScroll:true});ctx.busca.select();
}
function atlasNcmPosicionar(prefixo=''){
  const popup=document.getElementById(prefixo+'ncm_popup'),lupa=document.getElementById(prefixo+'ncm_lupa');
  if(!popup||popup.hidden||!lupa)return;
  const r=lupa.getBoundingClientRect(),m=12,g=8;
  // Preserve a consulta durante a rolagem, inclusive quando a âncora sai da tela.
  if(!r.width||!r.height){atlasNcmFechar(prefixo);return;}
  popup.style.visibility=r.bottom<=0||r.top>=innerHeight?'hidden':'visible';
  const abaixo=innerHeight-r.bottom-g-m,acima=r.top-g-m;
  const lado=abaixo>=300||abaixo>=acima?'baixo':'cima';
  popup.style.left=Math.max(m,Math.min(r.right-popup.offsetWidth,innerWidth-popup.offsetWidth-m))+'px';
  popup.style.maxHeight=Math.max(100,lado==='baixo'?abaixo:acima)+'px';
  // Âncora pela borda, não pela altura do resultado: não salta sobre o campo ao pesquisar.
  popup.style.top=lado==='baixo'?(r.bottom+g)+'px':'auto';
  popup.style.bottom=lado==='cima'?(innerHeight-r.top+g)+'px':'auto';
}
function atlasNcmFecharTodos(){atlasNcmFechar();atlasNcmFechar('edit_');}
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  const popup=document.querySelector('.atlas-ncm-consulta:not([hidden])');
  if(popup){e.preventDefault();e.stopImmediatePropagation();atlasNcmFechar(popup.id.startsWith('edit_')?'edit_':'',true);}
},true);
document.addEventListener('click',e=>{
  if(e.target instanceof Element&&!e.target.closest('.atlas-ncm-consulta,.atlas-ncm-lupa'))atlasNcmFecharTodos();
});
let atlasNcmQuadroPosicao=0;
function atlasNcmAgendarPosicao(){
  if(atlasNcmQuadroPosicao)return;
  atlasNcmQuadroPosicao=requestAnimationFrame(()=>{
    atlasNcmQuadroPosicao=0;
    atlasNcmPosicionar();atlasNcmPosicionar('edit_');
  });
}
window.addEventListener('resize',atlasNcmAgendarPosicao);
document.addEventListener('scroll',e=>{
  if(e.target instanceof Element && e.target.closest('.atlas-ncm-consulta'))return;
  atlasNcmAgendarPosicao();
},true);
function atlasNcmLimpar(ctx,msg=''){
  clearTimeout(ctx.estado.timer);ctx.estado.versao++;ctx.lista.replaceChildren();ctx.lista.hidden=true;
  ctx.aviso.textContent=msg;atlasNcmIndicador(ctx);
}
function atlasNcmBuscaDigitada(prefixo=''){
  const ctx=atlasNcmEstado(prefixo);if(!ctx)return;
  atlasNcmLimpar(ctx,'Digite uma descrição ou código para consultar.');
  if(ctx.busca.value.trim().length>=2){
    ctx.aviso.textContent='Aguardando pesquisa…';
    ctx.estado.timer=setTimeout(()=>atlasNcmPesquisar(prefixo,true),400);
  }
}
function atlasNcmResetar(prefixo='',origemCatalogo=false){
  const ctx=atlasNcmEstado(prefixo);if(!ctx)return;
  atlasNcmFechar(prefixo);
  ctx.estado.auto=origemCatalogo?ctx.campo.value:'';ctx.estado.avisoAuto='';
  ctx.estado.nome=atlasNormalizarTextoSugestao(ctx.nome.value);ctx.estado.catalogo=[];ctx.busca.value='';
  atlasNcmLimpar(ctx,'As sugestões são consultadas pelo nome do bem.');
}
function atlasNcmManual(prefixo=''){
  const ctx=atlasNcmEstado(prefixo);if(!ctx)return;
  ctx.estado.auto='';ctx.estado.avisoAuto='';atlasNcmLimpar(ctx,ctx.campo.value?'NCM informado manualmente. Confira com a NF-e.':'Use o nome do bem para buscar sugestões.');
}
function atlasNcmNomeDigitado(prefixo=''){
  const ctx=atlasNcmEstado(prefixo);if(!ctx)return;
  const novo=atlasNormalizarTextoSugestao(ctx.nome.value);
  if(ctx.estado.nome===novo)return;
  if(ctx.estado.nome!==novo){
    // Troca real do nome invalida tanto o código sugerido automaticamente
    // quanto o escolhido pela lupa. Código digitado manualmente é preservado.
    if(ctx.estado.auto&&ctx.campo.value===ctx.estado.auto)ctx.campo.value='';
    ctx.estado.auto='';ctx.estado.avisoAuto='';ctx.estado.nome=novo;ctx.estado.catalogo=[];ctx.busca.value='';
    atlasNcmFechar(prefixo);
  }
  atlasNcmLimpar(ctx,ctx.campo.value?'Nome alterado. Confira se o NCM informado ainda se aplica.':'');
  if(!ctx.campo.value&&novo.length>=3)ctx.estado.timer=setTimeout(()=>atlasNcmPesquisar(prefixo),550);
}
async function atlasNcmPesquisar(prefixo='',manual=false){
  const ctx=atlasNcmEstado(prefixo);if(!ctx)return;
  const {campo,nome,busca,estado,aviso,lista}=ctx;
  atlasNcmLimpar(ctx);
  const referencia=atlasNormalizarTextoSugestao(nome.value);
  estado.nome=referencia;
  const termo=manual?busca.value.trim():nome.value.trim();
  if(termo.length<2){aviso.textContent='Informe o nome do bem ou um termo fiscal.';return;}
  if(!manual&&campo.value){
    aviso.textContent=estado.auto?'NCM sugerido. Confira com a NF-e.':'NCM já informado. Confira com a NF-e.';
    return;
  }
  // Apenas nome digitado e referência de modelo explicitamente escolhido; não usar marca/modelo residual.
  const catalogo=manual&&atlasNormalizarTextoSugestao(termo)!==referencia?[]:[...new Set([...estado.catalogo,...atlasNcmCodigosCatalogoPatrimonio({nome_bem:nome.value})])];
  const versao=estado.versao,valorInicial=campo.value;
  const atual=()=>campo.isConnected&&estado.versao===versao&&atlasNormalizarTextoSugestao(nome.value)===referencia&&campo.value===valorInicial&&(!manual||busca.value.trim()===termo);
  aviso.textContent='Consultando tabela NCM…';
  try{
    const itens=await window.AtlasConsultasPublicas.pesquisarNcm(termo,8,{catalogo});
    if(!atual())return;
    if(!itens.length){aviso.textContent='Nenhuma sugestão. Tente um termo fiscal mais simples ou informe o NCM manualmente.';return;}
    // Se a consulta do nome tiver uma única opção compatível, preencher direto.
    // Pesquisa de conferência ou refinamento nunca sobrescreve um código existente.
    if(!campo.value&&itens.length===1&&(!manual||atlasNormalizarTextoSugestao(termo)===referencia)&&
        (itens[0].confiavel===true||itens[0].preenchivelUnico===true)){
      campo.value=itens[0].codigo;estado.auto=campo.value;
      estado.avisoAuto=itens[0].historicoDivergente?'NCM sugerido automaticamente. Há divergência no histórico; confira com a NF-e.':'NCM sugerido automaticamente. Confira com a NF-e.';
      aviso.textContent=estado.avisoAuto;
      atlasNcmIndicador(ctx);atlasNcmFechar(prefixo);return;
    }
    aviso.textContent=(itens.length===1?'1 opção disponível':itens.length+' opções disponíveis')+'. Confira o código com a NF-e antes de selecionar.';
    for(const item of itens){
      const botao=document.createElement('button'),titulo=document.createElement('strong'),descricao=document.createElement('small');
      botao.type='button';titulo.textContent=item.codigo.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1.$2.$3')+' — '+(item.rotulo||item.descricao);
      descricao.textContent=item.rotulo?item.descricao:(item.contexto||'Confira a classificação fiscal.');
      titulo.title=item.descricao;descricao.title=[item.descricao,item.contexto].filter(Boolean).join(' — ');
      botao.append(titulo,descricao);
      botao.onclick=()=>{
        if(!atual())return;
        // Selecionar na lupa continua sendo uma sugestão vinculada ao nome atual.
        // Somente edição direta do campo NCM (atlasNcmManual) desvincula a sugestão.
        campo.value=item.codigo;estado.auto=campo.value;estado.nome=referencia;
        estado.avisoAuto='NCM selecionado. Confira com a NF-e.';
        atlasNcmLimpar(ctx,estado.avisoAuto);atlasNcmFechar(prefixo);campo.focus({preventScroll:true});
      };
      lista.append(botao);
    }
    lista.hidden=false;atlasNcmIndicador(ctx);
  }catch(_){if(atual())aviso.textContent='Consulta NCM indisponível. Use Buscar NCM para tentar novamente ou informe o código manualmente.';}
}
function atlasCompletarNcmPeloNomePatrimonio(){
  const ctx=atlasNcmEstado();if(!ctx||ctx.campo.value.trim()||!ctx.lista.hidden||ctx.aviso.textContent==='Consultando tabela NCM…')return;
  void atlasNcmPesquisar();
}

async function atlasAplicarPatrimonioComoModelo(registro){
  if(!registro) return;

  atlasDefinirCampoSeExiste('nome_bem',registro.nome_bem);
  const campoTipo=document.getElementById('tipo_item');
  if(campoTipo) campoTipo.value=String(registro.tipo_item||'');
  mostrarCampos();

  // Apenas caracteristicas reutilizaveis do modelo, nunca dados de uma unidade.
  ['tipo_outro','marca','modelo','combustivel','potencia'].forEach(id=>{
    atlasDefinirCampoSeExiste(id,registro[id]);
  });
  // Limpa automaticamente somente sugestões antigas; preserva código informado pelo operador.
  // NF-e nunca e copiada do catalogo.
  const campoNcm=document.getElementById('ncm');
  const anteriorNcm=atlasNcmEstado();
  if(campoNcm && anteriorNcm?.estado.auto===campoNcm.value) campoNcm.value='';
  atlasNcmResetar();
  const novoCtx=atlasNcmEstado();
  if(novoCtx)novoCtx.estado.catalogo=atlasNcmCodigosCatalogoPatrimonio(registro);
  void atlasNcmPesquisar();

  // Dados individuais e fiscais da unidade nao podem ser herdados.
  [
    'valor_bem','cor','ano_fabricacao','ano_modelo','descricao',
    'fornecedor','departamento','responsavel','endereco_estoque',
    'numero_serie','placa','renavam','chassi','codigo_antigo',
    'quilometragem','horimetro','numero_nfe','observacao'
  ].forEach(id=>{
    const el=document.getElementById(id);
    if(el) el.value='';
  });

  atlasFiscalCarregar();

  // Recupera somente a referencia tecnica quando ela ja existe no registro.
  // O catalogo global nao compartilha identificadores, locais nem dados financeiros.
  // Os registros armazenam especificacoes no texto de observacao:
  // "Observacao livre | Especificações: i5, 8 GB ...".
  // Reaproveitar somente a parte explicitamente tecnica e autorizada.
  const notaTecnica=String(registro.observacao||'')
    .split(/\s+\|\s+/)
    .map(trecho=>trecho.trim())
    .find(trecho=>/^especificações\s*:/i.test(trecho));
  const especificacoes=registro.especificacoes ||
    (notaTecnica ? notaTecnica.replace(/^especificações\s*:\s*/i,'') : '');
  atlasDefinirCampoSeExiste('especificacoes',especificacoes);

  // O valor sugerido pode vir do proprio patrimonio autorizado OU de um
  // resumo por modelo no catalogo. Nunca herda PAT, obra, serie ou NF-e.
  const valorReferencia=Number(registro.catalogo ? registro.valor_referencia : registro.valor_bem);
  if(Number.isFinite(valorReferencia) && valorReferencia>0){
    atlasDefinirCampoSeExiste('valor_bem',valorReferencia);
  }
  if(!registro.catalogo && registro.id != null){
    ['cor','ano_fabricacao','ano_modelo','descricao'].forEach(id=>{
      atlasDefinirCampoSeExiste(id,registro[id]);
    });
  }

  // Regra oficial para novo cadastro: a conservacao e sempre um valor valido.
  // Antes este campo era apagado e o select aparecia completamente em branco.
  const estado=document.getElementById('estado_conservacao');
  if(estado) estado.value='BOM';

  const statusInicial=document.getElementById('status_inicial');
  if(statusInicial){
    statusInicial.value='EM_USO';
    statusInicial.dispatchEvent(new Event('change',{bubbles:true}));
  }

  window.AtlasPatrimonioLote?.resetar?.();
  const serie=document.getElementById('numero_serie');
  if(serie && !serie.disabled && serie.offsetParent!==null){
    serie.focus();
    serie.select?.();
  }else{
    const gerar=document.querySelector('#btnGerarPatrimonio, [data-acao="gerar-patrimonio"], button[onclick*="gerarPatrimonio"]');
    gerar?.focus();
  }
}

async function atlasEscolherSugestaoPatrimonioIndice(indice){
  const item=atlasSugestoesPatrimonioAtuais[indice];
  if(!item) return;

  atlasFecharSugestoesPatrimonio();

  if(item.catalogo){
    await atlasAplicarPatrimonioComoModelo(item);
    return;
  }

  if(!item.id){
    atlasDefinirCampoSeExiste('nome_bem',item.nome_bem);
    atlasNcmNomeDigitado();
    document.getElementById('nome_bem')?.focus();
    return;
  }

  // O registro completo já foi carregado por carregarPatrimonios() e fica no
  // IndexedDB. Usá-lo primeiro mantém o autopreenchimento instantâneo/offline.
  let registro=(patrimonios||[]).find(p=>String(p?.id)===String(item.id))||null;

  if(!registro && window.BDROfflineDB?.lerTabela){
    try{
      const cache=await BDROfflineDB.lerTabela('patrimonio')||[];
      registro=cache.find(p=>String(p?.id)===String(item.id))||null;
    }catch(e){
      console.warn('Atlas Patrimônio: não foi possível ler o modelo do cache.',e?.message||e);
    }
  }

  if(registro){
    await atlasAplicarPatrimonioComoModelo(registro);
    return;
  }

  // Fallback apenas para um item que não esteja no conjunto/cache local.
  if(navigator.onLine !== false && db()){
    try{
      const {data,error}=await db()
        .from('patrimonio')
        .select('*')
        .eq('id',item.id)
        .single();
      if(error) throw error;
      await atlasAplicarPatrimonioComoModelo(data);
      return;
    }catch(e){
      console.error('Atlas Patrimônio: não foi possível carregar os dados da sugestão.',e);
    }
  }

  atlasDefinirCampoSeExiste('nome_bem',item.nome_bem);
  atlasDefinirCampoSeExiste('marca',item.marca);
  atlasDefinirCampoSeExiste('modelo',item.modelo);
  atlasNcmNomeDigitado();
}

function atlasEscolherSugestaoPatrimonioDados(dadosCodificados){
  let item=null;
  try{item=JSON.parse(decodeURIComponent(dadosCodificados));}catch(e){}
  if(!item) return;
  const indice=atlasSugestoesPatrimonioAtuais.findIndex(x=>String(x.id||'')===String(item.id||'') && atlasChaveCatalogoPatrimonio(x)===atlasChaveCatalogoPatrimonio(item));
  if(indice>=0) return atlasEscolherSugestaoPatrimonioIndice(indice);
  atlasDefinirCampoSeExiste('nome_bem',item.nome_bem);
  atlasNcmNomeDigitado();
}

function atlasEscolherSugestaoPatrimonio(nome){
  const indice=atlasSugestoesPatrimonioAtuais.findIndex(x=>x.nome_bem===nome);
  if(indice>=0) return atlasEscolherSugestaoPatrimonioIndice(indice);
  atlasDefinirCampoSeExiste('nome_bem',nome);
  atlasNcmNomeDigitado();
}

function atlasFecharSugestoesPatrimonio(){
  const lista = document.getElementById("atlasSugestoesPatrimonio");
  if(lista){
    atlasMenuSugestoes.fechar(lista);
    lista.innerHTML = "";
  }
  atlasIndiceSugestaoPatrimonio = -1;
}

function atlasTeclaSugestaoPatrimonio(event){
  const lista = document.getElementById("atlasSugestoesPatrimonio");
  if(!lista?.classList.contains("ativo")){
    if(event.key !== "ArrowDown") return;
    atlasAtualizarSugestoesPatrimonio();
    if(!lista?.classList.contains("ativo")) return;
  }

  const botoes = Array.from(lista.querySelectorAll(".atlas-sugestao"));
  if(!botoes.length) return;

  if(event.key === "ArrowDown"){
    event.preventDefault();
    atlasIndiceSugestaoPatrimonio = Math.min(atlasIndiceSugestaoPatrimonio + 1, botoes.length - 1);
  }else if(event.key === "ArrowUp"){
    event.preventDefault();
    atlasIndiceSugestaoPatrimonio = Math.max(atlasIndiceSugestaoPatrimonio - 1, 0);
  }else if(event.key === "Enter" || event.key === "Tab"){
    const indice = atlasIndiceSugestaoPatrimonio >= 0 ? atlasIndiceSugestaoPatrimonio : 0;
    if(event.key === "Enter") event.preventDefault();
    atlasEscolherSugestaoPatrimonioIndice(indice);
    return;
  }else if(event.key === "Escape"){
    atlasFecharSugestoesPatrimonio();
    return;
  }else{
    return;
  }

  botoes.forEach((botao,indice)=>{
    botao.classList.toggle("selecionada",indice === atlasIndiceSugestaoPatrimonio);
  });
}

atlasSincronizarCampoObra();

/*
 * Deixa o bloco da obra pequeno.
 *
 * Usuário com uma única obra:
 * - obra é selecionada automaticamente;
 * - botão verde desaparece;
 * - fica somente uma informação compacta.
 *
 * Usuário com várias obras:
 * - seletor continua disponível;
 * - botão permanece pequeno para preservar a lógica atual.
 */
function atlasCompactarObraPatrimonio(){
  const card = document.getElementById("cardObraLancamento");
  const select = document.getElementById("obraSelect");
  const btn = document.getElementById("btnTravarObra");
  const u = usuarioAtual();

  if(!card || !select || !u) return;

  const ids = idsObrasAtuacaoUsuarioBDR();
  const obra = !usuarioOwnerBDR(u) && ids.length === 1
    ? (obras || []).find(o=>String(o.id)===String(ids[0])) : null;
  const titulo = card.querySelector("h2, h3");
  const seta = document.getElementById("obraComboSeta");
  if(obra){
    select.value = String(obra.id);
    select.disabled = true;
    window.obraAtiva = obra;
    window.obraTravada = true;
    card.classList.add("obra-unica");
    if(titulo) titulo.textContent = "🏗 Obra de lançamento";
    if(btn) btn.hidden = true;
    if(seta) seta.hidden = true;
    atlasSincronizarCampoObra();
    return;
  }

  card.classList.remove("obra-unica");
  if(btn) btn.hidden = false;
  if(seta) seta.hidden = false;
}



function atlasAlternarPatrimonioAntigo(){
  const check = document.getElementById("checkLegado");
  if(!check) return;

  check.checked = !check.checked;
  mostrarCamposLegado();

  if(check.checked){
    setTimeout(()=>document.getElementById("codigo_antigo")?.focus(),120);
  }
}

function mostrarCamposLegado(){
  const check = document.getElementById("checkLegado");
  const campo = document.getElementById("camposLegado");
  const botao = document.getElementById("atlasLegadoToggle");
  const icone = botao?.querySelector(".atlas-legado-icone");
  const ativo = !!check?.checked;

  if(campo) campo.classList.toggle("ativo",ativo);

  if(botao){
    botao.classList.toggle("ativo",ativo);
    botao.setAttribute("aria-pressed",ativo ? "true" : "false");
  }

  if(icone) icone.textContent = ativo ? "✓" : "○";

  // Recolher apenas oculta o campo; a limpeza ocorre ao concluir o cadastro.
}

/* =========================================================
   ATLAS PATRIMÔNIO — CAMPOS DINÂMICOS DO CADASTRO
   ---------------------------------------------------------
   Este bloco é a única fonte de montagem dos campos por tipo.
   Marca e Modelo usam autocomplete; o componente de lote é
   renderizado sempre no final dos campos compatíveis.
========================================================= */
const atlasAutocompleteEstado = {
  marca:{indice:-1,itens:[]},
  modelo:{indice:-1,itens:[]}
};

function atlasTextoMaiusculo(texto){
  return String(texto || "").trim().toUpperCase();
}

function atlasListaUnica(valores){
  const mapa = new Map();
  (valores || []).forEach(valorItem => {
    const texto = atlasTextoMaiusculo(valorItem);
    if(!texto) return;
    const chave = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if(!mapa.has(chave)) mapa.set(chave, texto);
  });
  return [...mapa.values()].sort((a,b) => a.localeCompare(b,"pt-BR"));
}

function atlasOpcoesAutocomplete(tipo){
  // Marca e modelo seguem o mesmo catalogo tecnico global do nome do bem.
  const fonte=[...(atlasCatalogoGlobalPatrimonio||[]),...(patrimonios||[])];
  if(tipo === "marca"){
    return atlasListaUnica(fonte.map(item => item?.marca));
  }

  const marca = atlasTextoMaiusculo(document.getElementById("marca")?.value);
  return atlasListaUnica(
    fonte
      .filter(item => !marca || atlasTextoMaiusculo(item?.marca) === marca)
      .map(item => item?.modelo)
  );
}

function atlasEscaparHTML(texto){
  return String(texto || "").replace(/[&<>"']/g, caractere => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[caractere]));
}

function atlasFecharAutocomplete(tipo){
  const lista = document.getElementById(`atlasAutocomplete${tipo === "marca" ? "Marca" : "Modelo"}`);
  if(lista) atlasMenuSugestoes.fechar(lista);
  atlasAutocompleteEstado[tipo].indice = -1;
}

function atlasSelecionarAutocomplete(tipo, valorSelecionado, avancar = true){
  const campo = document.getElementById(tipo);
  if(!campo) return;
  campo.value = atlasTextoMaiusculo(valorSelecionado);
  atlasFecharAutocomplete(tipo);

  if(tipo === "marca"){
    const modelo = document.getElementById("modelo");
    if(modelo){
      modelo.value = "";
      if(avancar){
        modelo.focus();
        atlasAtualizarAutocomplete("modelo");
      }
    }
  }
}

function atlasAlternarAutocomplete(tipo){
  const lista = document.getElementById(`atlasAutocomplete${tipo === "marca" ? "Marca" : "Modelo"}`);
  if(atlasMenuSugestoes.aberto(lista)) atlasFecharAutocomplete(tipo);
  else atlasAtualizarAutocomplete(tipo);
}

function atlasAtualizarAutocomplete(tipo){
  const campo = document.getElementById(tipo);
  const lista = document.getElementById(`atlasAutocomplete${tipo === "marca" ? "Marca" : "Modelo"}`);
  if(!campo || !lista) return;

  bdrMaiusculoSemMoverCursor(campo);
  const termo = atlasTextoMaiusculo(campo.value);
  const opcoes = atlasOpcoesAutocomplete(tipo)
    .filter(item => !termo || item.includes(termo))
    .slice(0,30);

  atlasAutocompleteEstado[tipo] = {indice:-1,itens:opcoes};

  if(!opcoes.length){
    // Marca/modelo aceitam texto livre; sem correspondência, não mostrar menu vazio.
    lista.innerHTML = "";
    atlasFecharAutocomplete(tipo);
    return;
  }

  lista.innerHTML = opcoes.map((opcao,indice) => `
    <button type="button" class="atlas-autocomplete-opcao" role="option" tabindex="-1" data-indice="${indice}"
      data-valor="${atlasEscaparHTML(opcao)}">${atlasEscaparHTML(opcao)}</button>
  `).join("");

  lista.querySelectorAll(".atlas-autocomplete-opcao").forEach(botao => {
    botao.addEventListener("mousedown", evento => evento.preventDefault());
    botao.addEventListener("click", () => atlasSelecionarAutocomplete(tipo, botao.dataset.valor));
  });

  atlasMenuSugestoes.abrir(campo,lista);
}

function atlasTeclaAutocomplete(evento,tipo){
  const lista = document.getElementById(`atlasAutocomplete${tipo === "marca" ? "Marca" : "Modelo"}`);
  // Tab navega uma única vez, pelo navegador. Só confirma opção destacada
  // explicitamente; texto livre e Shift+Tab permanecem intactos.
  if(evento.key === "Tab"){
    const estado = atlasAutocompleteEstado[tipo];
    const selecionado = !evento.shiftKey && atlasMenuSugestoes.aberto(lista) && estado.indice >= 0
      ? estado.itens[estado.indice] : null;
    if(selecionado) atlasSelecionarAutocomplete(tipo, selecionado, false);
    else atlasFecharAutocomplete(tipo);
    return;
  }
  if(!atlasMenuSugestoes.aberto(lista)){
    if(evento.key !== "ArrowDown") return;
    atlasAtualizarAutocomplete(tipo);
    if(!atlasMenuSugestoes.aberto(lista)) return;
  }
  const estado = atlasAutocompleteEstado[tipo];
  const itens = estado.itens || [];

  if(evento.key === "ArrowDown" && itens.length){
    evento.preventDefault();
    estado.indice = Math.min(estado.indice + 1, itens.length - 1);
  }else if(evento.key === "ArrowUp" && itens.length){
    evento.preventDefault();
    estado.indice = Math.max(estado.indice - 1, 0);
  }else if(evento.key === "Enter" && lista?.classList.contains("ativo")){
    evento.preventDefault();
    const selecionado = itens[estado.indice >= 0 ? estado.indice : 0];
    if(selecionado){
      atlasSelecionarAutocomplete(tipo, selecionado);
    }else{
      atlasFecharAutocomplete(tipo);
    }
    return;
  }else if(evento.key === "Escape"){
    atlasFecharAutocomplete(tipo);
    return;
  }else{
    return;
  }

  lista?.querySelectorAll(".atlas-autocomplete-opcao").forEach((botao,indice) => {
    botao.classList.toggle("ativo", indice === estado.indice);
    if(indice === estado.indice) botao.scrollIntoView({block:"nearest"});
  });
}

function atlasCampoAutocomplete(tipo,placeholder){
  const nome = tipo === "marca" ? "Marca" : "Modelo";
  return `
    <div class="atlas-autocomplete-campo">
      <input id="${tipo}" autocomplete="off" placeholder="${placeholder}"
        role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="atlasAutocomplete${nome}"
        onclick="atlasAlternarAutocomplete('${tipo}')"
        oninput="atlasAtualizarAutocomplete('${tipo}')"
        onkeydown="atlasTeclaAutocomplete(event,'${tipo}')">
      <div class="atlas-autocomplete-lista" id="atlasAutocomplete${nome}" role="listbox"></div>
    </div>
  `;
}

function atlasCampoSerieComLote(placeholder="Número de série"){
  return window.AtlasPatrimonioLote?.renderizarCampo(placeholder) ||
    `<input id="numero_serie" name="atlas_identificador_individual" autocomplete="off" spellcheck="false" placeholder="${placeholder}">`;
}

function mostrarCampos(){
  const tipo = valor("tipo_item");
  const div = document.getElementById("camposExtras");
  const campoOutro = document.getElementById("campoOutroTipo");
  if(!div || !campoOutro) return;

  window.AtlasPatrimonioLote?.fechar({limparSerie:false});
  atlasFecharAutocomplete("marca");
  atlasFecharAutocomplete("modelo");
  div.innerHTML = "";
  campoOutro.style.display = tipo === "OUTRO" ? "grid" : "none";

  const marca = (placeholder="Marca") => atlasCampoAutocomplete("marca",placeholder);
  const modelo = (placeholder="Modelo") => atlasCampoAutocomplete("modelo",placeholder);
  const serie = (placeholder="Número de série") => atlasCampoSerieComLote(placeholder);

  if(["FERRAMENTA","EQUIPAMENTO","ELETRONICO","ELETRODOMESTICO","COMUNICACAO","ELETRICO","SEGURANCA","OFICINA"].includes(tipo)){
    div.innerHTML = `${marca()}${modelo()}${serie()}`;
  }

  if(tipo === "INFORMATICA"){
    div.innerHTML = `${marca()}${modelo()}<input id="especificacoes" placeholder="Especificações. Ex.: i5, 8 GB, SSD 256 GB">${serie()}`;
  }

  if(tipo === "VEICULO"){
    div.innerHTML = `
      <input id="placa" placeholder="Placa" onblur="validarDuplicidadeCampoPatrimonio('placa')">
      <input id="renavam" placeholder="RENAVAM" onblur="validarDuplicidadeCampoPatrimonio('renavam')">
      <input id="chassi" placeholder="Chassi" onblur="validarDuplicidadeCampoPatrimonio('chassi')">
      ${marca()}${modelo()}
      <input id="cor" placeholder="Cor">
      <input id="combustivel" placeholder="Combustível">
      <input id="ano_fabricacao" placeholder="Ano de fabricação" inputmode="numeric">
      <input id="ano_modelo" placeholder="Ano do modelo" inputmode="numeric">
      <input id="quilometragem" placeholder="KM atual" inputmode="decimal">
    `;
  }

  if(["MAQUINA","MAQUINA_PESADA"].includes(tipo)){
    div.innerHTML = `
      ${marca()}${modelo()}
      <input id="potencia" placeholder="Potência">
      <input id="horimetro" placeholder="Horímetro" inputmode="decimal">
      <input id="combustivel" placeholder="Combustível">
      <input id="ano_fabricacao" placeholder="Ano de fabricação" inputmode="numeric">
      <input id="ano_modelo" placeholder="Ano do modelo" inputmode="numeric">
      ${serie()}
    `;
  }
 
/*   - - Esses são para adicionar campo em cadastro de bens. tipo de patrimonio - cada 1 é uma coisa diferente, mas todos são campos de cadastro de bens. - -
      <input id="fornecedor" placeholder="Fornecedor">
      <input id="data_compra" type="date" title="Data de aquisição">
      <input id="responsavel" placeholder="Responsável pelo bem">
      <input id="departamento" placeholder="Departamento / setor">
      <input id="endereco_estoque" placeholder="Localização detalhada. Ex.: Sala 02 / Prateleira A">
      <textarea id="descricao" class="atlas-campo-largo" placeholder="Descrição detalhada do imobilizado"></textarea>*/

  if(tipo === "MOBILIARIO"){
    div.innerHTML = `
      ${marca("Marca / fabricante")}${modelo()}
      ${serie("Número de série, patrimônio do fabricante ou identificação")}
    `;
  }

  if(tipo === "MATERIAL_APOIO"){
    div.innerHTML = `${marca("Marca / fabricante")}${modelo("Modelo / descrição")}${serie("Número de série, se houver")}`;
  }

  if(tipo === "OUTRO"){
    div.innerHTML = `${marca("Marca, se houver")}${modelo("Modelo, se houver")}${serie("Número de série, se houver")}`;
  }

  window.AtlasPatrimonioLote?.conectar();
}

window.atlasAtualizarAutocomplete = atlasAtualizarAutocomplete;
window.atlasTeclaAutocomplete = atlasTeclaAutocomplete;
window.atlasSelecionarAutocomplete = atlasSelecionarAutocomplete;
window.atlasFecharAutocomplete = atlasFecharAutocomplete;


function bdrNormalizarComparacao(valor){
  return String(valor || "")
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]/g, "")
    .trim();
}

function bdrCampoVazioOuGenerico(valor){
  const v = bdrNormalizarComparacao(valor);
  return !v || ["SN", "SNN", "SEMNUMERO", "SEMNUMERACAO", "NA", "NAA", "NAOAPLICA", "NAOINFORMADO", "INFORMAR", "XXX", "000", "0000", "000000"].includes(v);
}

function bdrMesmoValor(a, b){
  if(bdrCampoVazioOuGenerico(a) || bdrCampoVazioOuGenerico(b)) return false;
  return bdrNormalizarComparacao(a) === bdrNormalizarComparacao(b);
}

function bdrResumoPatrimonioDuplicado(p){
  return `${p.codigo_qr || "SEM CÓDIGO"} — ${p.nome_bem || "-"}\n` +
    `Obra: ${atlasNomeObraPatrimonio(p)}\n` +
    `Placa: ${p.placa || "-"} | RENAVAM: ${p.renavam || "-"} | Chassi: ${p.chassi || "-"}`;
}

async function bdrBaseDuplicidadePatrimonio(){
  if(atlasPatPaginaOnline&&!patrimonioOffline()){
    const dados=await atlasPatConsultarBase(false,"id,obra_id,ativo,codigo_qr,nome_bem,marca,modelo,numero_serie,codigo_antigo,placa,renavam,chassi,localizacao");
    return [...dados,...patrimonios.filter(p=>p.__offline_pendente&&atlasPatPodeVer(p))];
  }
  // Base local serve para alertas flexíveis (série/código antigo). Identificadores
  // fortes (placa/RENAVAM/chassi) são consultados diretamente no banco.
  try{
    const cache = window.BDROfflineDB?.lerTabela
      ? await BDROfflineDB.lerTabela("patrimonio")
      : [];
    return [ ...(patrimonios || []), ...(cache || []) ];
  }catch(e){
    return patrimonios || [];
  }
}

async function bdrBuscarIdentificadorFortePatrimonio(campo, valorCampo, contexto={}){
  const bruto=String(valorCampo||'').trim();
  if(bdrCampoVazioOuGenerico(bruto)) return [];

  const normalizado=bdrNormalizarComparacao(bruto);
  const unicos=new Map();
  const adicionar=(lista)=>{
    (lista||[]).forEach(p=>{
      if(!p || p.ativo===false) return;
      if(bdrNormalizarComparacao(p[campo])!==normalizado) return;
      unicos.set(String(p.id ?? `${campo}:${p[campo]}:${p.codigo_qr||''}`),p);
    });
  };

  // Consulta dirigida: não depende da paginação/limite da listagem de patrimônios.
  try{
    const onlineReal = typeof contexto.onlineReal === "boolean"
      ? contexto.onlineReal
      : await patrimonioOnlineReal();
    if(onlineReal && db()){
      const {data,error}=await db()
        .from("patrimonio")
        .select("id,codigo_qr,nome_bem,placa,renavam,chassi,numero_serie,codigo_antigo,obra_id,localizacao,ativo")
        .ilike(campo, bruto)
        .neq("ativo", false)
        .limit(20);
      if(error) throw error;
      adicionar(data);
    }
  }catch(e){
    console.warn(`Anti-duplicidade: falha ao consultar ${campo} diretamente no banco.`,e);
  }

  // Fallback/cache também cobre pequenas diferenças de máscara já carregadas.
  try{
    const cache=window.BDROfflineDB?.lerTabela ? await BDROfflineDB.lerTabela("patrimonio") : [];
    adicionar(patrimonios||[]);
    adicionar(cache||[]);
  }catch(e){
    adicionar(patrimonios||[]);
  }

  return [...unicos.values()];
}

async function bdrVerificarDuplicidadePatrimonio(dados,opcoes={},contexto={}){
  let lista;
  try{lista=await bdrBaseDuplicidadePatrimonio();}catch(e){alert("Não foi possível conferir duplicidades. Tente novamente antes de salvar.");return false;}
  const bloqueios=[];
  const alertas=[];
  const tipo=String(dados.tipo_item||'').toUpperCase();

  // Placa, RENAVAM e chassi precisam ser validados contra o banco inteiro,
  // e não contra a página/lista parcial que estiver carregada na tela.
  for(const campo of ["placa","renavam","chassi"]){
    const encontrados=await bdrBuscarIdentificadorFortePatrimonio(campo,dados[campo],contexto);
    encontrados.forEach(p=>{
      if(dados.id && String(p.id)===String(dados.id)) return;
      bloqueios.push({motivo:`${campo.toUpperCase()} já cadastrado`,patrimonio:p});
    });
  }

  const igual=(a,b)=>bdrMesmoValor(a,b);
  const camposIguais=(p)=>
    igual(dados.nome_bem,p.nome_bem) &&
    igual(dados.marca,p.marca) &&
    igual(dados.modelo,p.modelo) &&
    igual(dados.numero_serie,p.numero_serie);

  (lista||[]).forEach(p=>{
    if(!p||p.ativo===false) return;
    if(dados.id && String(p.id)===String(dados.id)) return;

    // Placa, RENAVAM e chassi são identificadores fortes sempre que informados.
    // Se qualquer um já existir em outro patrimônio ativo, o cadastro é bloqueado.
    if(bloqueios.some(item=>String(item.patrimonio?.id)===String(p.id))) return;

    const quatroIguais=camposIguais(p);
    const codigoAntigoInformado=!bdrCampoVazioOuGenerico(dados.codigo_antigo);
    const codigoAntigoIgual=codigoAntigoInformado && igual(dados.codigo_antigo,p.codigo_antigo);

    // Bloqueio somente quando há certeza máxima: os quatro dados + código antigo.
    if(quatroIguais && codigoAntigoIgual){
      bloqueios.push({motivo:'Nome, marca, modelo, série e código antigo já cadastrados',patrimonio:p});
      return;
    }

    // Máquina recebe alerta forte quando nome, marca, modelo e série coincidem.
    if((tipo==='MAQUINA'||tipo==='MAQUINA_PESADA') && quatroIguais){
      alertas.push({motivo:'Máquina com nome, marca, modelo e série iguais',patrimonio:p});
      return;
    }

    if(quatroIguais){
      alertas.push({motivo:'Nome, marca, modelo e número de série iguais',patrimonio:p});
    }else if(codigoAntigoIgual){
      alertas.push({motivo:'Código antigo já encontrado em outro patrimônio',patrimonio:p});
    }else if(igual(dados.numero_serie,p.numero_serie)){
      alertas.push({motivo:'Número de série já encontrado; confirme os demais dados',patrimonio:p});
    }
  });

  const unicos=(itens)=>{
    const vistos=new Set();
    return itens.filter(item=>{
      const chave=`${item.motivo}-${item.patrimonio?.id}`;
      if(vistos.has(chave)) return false;
      vistos.add(chave);return true;
    });
  };

  const b=unicos(bloqueios),a=unicos(alertas);
  if(b.length){
    const msg=b.slice(0,5).map(item=>`🚫 ${item.motivo}\n${bdrResumoPatrimonioDuplicado(item.patrimonio)}\nSérie: ${item.patrimonio?.numero_serie||'-'}\nCódigo antigo: ${item.patrimonio?.codigo_antigo||'-'}`).join('\n\n');
    alert('Cadastro bloqueado por identificador já cadastrado.\n\n'+msg);
    return false;
  }

  if(a.length && opcoes.confirmar!==false){
    const msg=a.slice(0,5).map(item=>`⚠️ ${item.motivo}\n${bdrResumoPatrimonioDuplicado(item.patrimonio)}\nSérie: ${item.patrimonio?.numero_serie||'-'}\nCódigo antigo: ${item.patrimonio?.codigo_antigo||'-'}`).join('\n\n');
    return await bdrConfirmarAtlas('Possível duplicidade encontrada:\n\n'+msg+'\n\nOs dados não são suficientes para bloquear. Deseja cadastrar mesmo assim?');
  }
  return true;
}

async function validarDuplicidadeCampoPatrimonio(campo){
  const v = valor(campo);

  if(bdrCampoVazioOuGenerico(v)){
    return true;
  }

  const tipoItem = String(valor("tipo_item") || "").toUpperCase();
  const identificadorUnico = ["placa", "renavam", "chassi"].includes(campo);
  let lista;
  try{lista=identificadorUnico?await bdrBuscarIdentificadorFortePatrimonio(campo,v):await bdrBaseDuplicidadePatrimonio();}
  catch(e){alert("Não foi possível conferir este identificador. Tente novamente.");return false;}

  const achados = (lista || []).filter(p => {
    if(!p || p.ativo === false) return false;
    return bdrMesmoValor(v, p[campo]);
  });

  if(!achados.length){
    document.getElementById(campo)?.classList.remove(
      "atlas-campo-duplicado",
      "atlas-campo-alerta"
    );
    return true;
  }

  const msg = achados
    .slice(0,5)
    .map(bdrResumoPatrimonioDuplicado)
    .join("\n\n");

  if(identificadorUnico){
    alert(
      `🚫 ${campo.toUpperCase()} já cadastrado.\n\n` +
      msg +
      "\n\nEste identificador não pode se repetir em patrimônios ativos."
    );

    document.getElementById(campo)?.classList.add("atlas-campo-duplicado");
    return false;
  }

  alert(
    `⚠️ ${campo.toUpperCase()} já encontrado.\n\n` +
    msg +
    "\n\nVocê ainda poderá cadastrar este patrimônio."
  );

  document.getElementById(campo)?.classList.add("atlas-campo-alerta");
  return true;
}




// Dados fiscais: catálogo de fornecedores compartilhado, sem copiar a NF-e.
// O fornecedor é registrado no banco somente após a gravação do patrimônio.
const atlasFiscalConsultas = new WeakMap();
function atlasFiscalNormalizarCnpj(v){
  return String(v || '').toUpperCase().replace(/[.\/\-\s]/g,'');
}
function atlasFiscalCnpjValido(v){
  const c=atlasFiscalNormalizarCnpj(v);
  if(!/^[A-Z0-9]{12}[0-9]{2}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv=(s,pesos)=>{
    const soma=pesos.reduce((acc,p,i)=>acc+(s.charCodeAt(i)-48)*p,0);
    const r=soma%11; return r<2?0:11-r;
  };
  const d1=dv(c.slice(0,12),[5,4,3,2,9,8,7,6,5,4,3,2]);
  const d2=dv(c.slice(0,12)+d1,[6,5,4,3,2,9,8,7,6,5,4,3,2]);
  return c.slice(-2)===String(d1)+String(d2);
}
function atlasFiscalFormatarCnpj(v){
  const c=atlasFiscalNormalizarCnpj(v);
  return /^[A-Z0-9]{12}[0-9]{2}$/.test(c) ? c.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/,'$1.$2.$3/$4-$5') : c;
}
function atlasFiscalEstado(prefixo=''){
  const campo=document.getElementById(prefixo+'fornecedor_cnpj');
  const nome=document.getElementById(prefixo+'fornecedor');
  const aviso=document.getElementById(prefixo+'fornecedor_status');
  if(!campo || !nome) return null;
  let estado=atlasFiscalConsultas.get(campo);
  if(!estado){
    estado={cnpj:"",versao:0,pendente:null};atlasFiscalConsultas.set(campo,estado);
    const atualizarAviso=()=>atlasFiscalAtualizarAvisoNome({nome,aviso});
    nome.addEventListener('input',atualizarAviso);
    nome.addEventListener('change',atualizarAviso);
    for(const id of ['fornecedor_cnpj','numero_nfe','data_emissao_nfe']){
      document.getElementById(prefixo+id)?.addEventListener('change',()=>{
        if(document.getElementById(prefixo+'chave_nfe')?.value.trim()) atlasFiscalChaveDigitada(prefixo,true);
      });
    }
  }
  return {campo,nome,aviso,estado};
}
function atlasFiscalAtualizarAvisoNome(ctx){
  if(ctx?.aviso?.textContent==='Fornecedor novo: informe o nome.'){
    ctx.aviso.hidden=Boolean(ctx.nome.value.trim());
  }
}
function atlasFiscalAviso(ctx,msg='',encontrado=false){
  if(!ctx?.aviso) return;
  ctx.aviso.textContent=msg;ctx.aviso.hidden=!msg;ctx.aviso.dataset.encontrado=String(encontrado);
  atlasFiscalAtualizarAvisoNome(ctx);
}
function atlasFiscalCarregar(prefixo='',registro={}){
  const ctx=atlasFiscalEstado(prefixo);if(!ctx)return;
  ctx.estado.versao++;ctx.estado.pendente=null;
  ctx.campo.value=atlasFiscalFormatarCnpj(registro.fornecedor_cnpj);
  ctx.estado.cnpj=atlasFiscalNormalizarCnpj(ctx.campo.value);
  ctx.nome.value=registro.fornecedor || '';ctx.nome.readOnly=false;
  for(const id of ['data_emissao_nfe','chave_nfe']){
    const campo=document.getElementById(prefixo+id);if(campo)campo.value=registro[id]||'';
  }
  atlasFiscalAviso(ctx);
  atlasFiscalChaveAviso(prefixo);
}
function atlasFiscalCnpjDigitado(prefixo=''){
  const ctx=atlasFiscalEstado(prefixo);if(!ctx)return Promise.resolve();
  const {campo,nome,estado}=ctx;
  const cnpj=atlasFiscalNormalizarCnpj(campo.value);
  if(/^[A-Z0-9]{12}[0-9]{2}$/.test(cnpj))campo.value=atlasFiscalFormatarCnpj(cnpj);
  if(cnpj===estado.cnpj)return estado.pendente || Promise.resolve();
  estado.cnpj=cnpj;const versao=++estado.versao;
  estado.pendente=null;nome.value='';nome.readOnly=false;atlasFiscalAviso(ctx);
  if(!atlasFiscalCnpjValido(cnpj)){
    if(cnpj.length>=14)atlasFiscalAviso(ctx,'Confira o CNPJ informado.');
    return Promise.resolve();
  }
  atlasFiscalAviso(ctx,'Consultando fornecedor...');
  const aindaAtual=()=>estado.versao===versao && atlasFiscalNormalizarCnpj(campo.value)===cnpj;
  const tarefa=(async()=>{
    let timer;
    try{
      if(navigator.onLine!==false && db()){
        const controlador=new AbortController();
        const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{controlador.abort();reject(new Error('timeout'));},4500);});
        try{
          const consulta=db().from('atlas_fornecedores').select('razao_social').eq('cnpj',cnpj).abortSignal(controlador.signal).maybeSingle();
          const {data,error}=await Promise.race([consulta,timeout]);
          if(!aindaAtual())return;
          if(!error&&data?.razao_social){
            if(!nome.value.trim()){nome.value=data.razao_social;nome.readOnly=true;}
            atlasFiscalAviso(ctx,'Fornecedor localizado. Confira o nome cadastrado.',true);return;
          }
        }catch(_){}finally{clearTimeout(timer);}
      }
      if(!aindaAtual())return;
      const anterior=patrimonios.find(p=>atlasFiscalNormalizarCnpj(p.fornecedor_cnpj)===cnpj && p.fornecedor);
      if(anterior && !nome.value.trim()){nome.value=anterior.fornecedor;atlasFiscalAviso(ctx,'Fornecedor localizado. Confira o nome cadastrado.',true);return;}
      if(navigator.onLine===false)throw new Error('offline');
      const dados=await window.AtlasConsultasPublicas.consultarCnpj(cnpj);
      if(!aindaAtual())return;
      if(!nome.value.trim())nome.value=dados.razao_social;
      atlasFiscalAviso(ctx,'Fornecedor localizado. Confira o nome cadastrado.',true);
    }catch(e){
      if(!aindaAtual())return;
      atlasFiscalAviso(ctx,e?.status===404?'CNPJ não localizado. Confira ou informe o nome.':'Consulta indisponível. Confira ou informe o nome.');
    }finally{if(aindaAtual())estado.pendente=null;}
  })();
  estado.pendente=tarefa;
  return tarefa;
}
// Chave NF-e: 43 posições de dados + DV módulo 11 (NT Conjunta 2025.001).
function atlasFiscalLerChave(v){
  const chave=String(v || '').replace(/\s/g,'').toUpperCase();
  if(!/^[0-9]{6}[A-Z0-9]{12}[0-9]{26}$/.test(chave)) return {erro:'A chave de acesso da NF-e deve ter 44 caracteres válidos.'};
  const uf=chave.slice(0,2), mes=Number(chave.slice(4,6)), modelo=chave.slice(20,22);
  if(!/^(11|12|13|14|15|16|17|21|22|23|24|25|26|27|28|29|31|32|33|35|41|42|43|50|51|52|53)$/.test(uf) || mes<1 || mes>12) return {erro:'UF ou mês de emissão inválido na chave da NF-e.'};
  if(modelo!=='55') return {erro:'A chave não corresponde ao modelo 55 (NF-e).'};
  let soma=0, peso=2;
  for(let i=42;i>=0;i--){soma+=(chave.charCodeAt(i)-48)*peso;peso=peso===9?2:peso+1;}
  const resto=soma%11, dv=resto<2?0:11-resto;
  if(Number(chave[43])!==dv) return {erro:'Dígito verificador da chave da NF-e inválido.'};
  const cnpj=chave.slice(6,20);
  if(!atlasFiscalCnpjValido(cnpj)) return {erro:'O CNPJ da chave da NF-e não é válido. Este cadastro aceita fornecedor com CNPJ.'};
  const numero=chave.slice(25,34).replace(/^0+/,'');
  if(!numero) return {erro:'Número da NF-e inválido na chave.'};
  return {cnpj,numero,anoMes:chave.slice(2,6)};
}
function atlasFiscalChaveAviso(prefixo,msg='',valido=false){
  const aviso=document.getElementById(prefixo+'chave_nfe_status');
  if(aviso){aviso.textContent=msg;aviso.hidden=!msg;aviso.dataset.encontrado=String(valido);}
}
function atlasFiscalChaveDigitada(prefixo='',finalizar=false){
  const campo=document.getElementById(prefixo+'chave_nfe');
  const ctx=atlasFiscalEstado(prefixo);
  if(!campo || !ctx) return true;
  campo.value=campo.value.replace(/\s/g,'').toUpperCase();
  atlasFiscalChaveAviso(prefixo);
  if(!campo.value) return true;
  if(campo.value.length<44 && !finalizar) return false;
  const info=atlasFiscalLerChave(campo.value);
  const nota=document.getElementById(prefixo+'numero_nfe');
  const data=document.getElementById(prefixo+'data_emissao_nfe');
  let erro=info.erro;
  if(!erro && ctx.campo.value.trim() && atlasFiscalNormalizarCnpj(ctx.campo.value)!==info.cnpj) erro='O CNPJ informado diverge do CNPJ da chave.';
  if(!erro && nota?.value.trim() && nota.value.trim().replace(/^0+/,'')!==info.numero) erro='O número da nota informado diverge da chave.';
  if(!erro && data?.value && (data.value.slice(2,4)+data.value.slice(5,7))!==info.anoMes) erro='O mês ou ano da data de emissão diverge da chave.';
  if(erro){atlasFiscalChaveAviso(prefixo,erro);return false;}
  if(!ctx.campo.value.trim()){ctx.campo.value=atlasFiscalFormatarCnpj(info.cnpj);atlasFiscalCnpjDigitado(prefixo);}
  if(nota && !nota.value.trim()) nota.value=info.numero;
  atlasFiscalChaveAviso(prefixo,'Chave consistente. Sem consulta à SEFAZ.',true);
  return true;
}
async function atlasValidarDadosFiscais(prefixo=''){
  const ctx=atlasFiscalEstado(prefixo);if(!ctx)return true;
  if(!atlasFiscalChaveDigitada(prefixo,true)){
    const chave=document.getElementById(prefixo+'chave_nfe');
    alert(document.getElementById(prefixo+'chave_nfe_status')?.textContent || 'Confira a chave de acesso da NF-e.');chave?.focus();return false;
  }
  const cnpj=atlasFiscalNormalizarCnpj(ctx.campo.value);
  if(cnpj && !atlasFiscalCnpjValido(cnpj)){alert('Informe um CNPJ válido ou deixe o campo em branco.');ctx.campo.focus();return false;}
  await atlasFiscalCnpjDigitado(prefixo);
  if(cnpj!==atlasFiscalNormalizarCnpj(ctx.campo.value))return false;
  if(cnpj && !ctx.nome.value.trim()){alert('Informe o nome do fornecedor.');ctx.nome.focus();return false;}
  if(!atlasFiscalChaveDigitada(prefixo,true))return false;
  return true;
}
function atlasFiscalDados(prefixo=''){
  return {
    fornecedor_cnpj:atlasFiscalNormalizarCnpj(valor(prefixo+'fornecedor_cnpj')) || null,
    data_emissao_nfe:valor(prefixo+'data_emissao_nfe') || null,
    chave_nfe:valor(prefixo+'chave_nfe').toUpperCase() || null
  };
}
function atlasFiscalEscapar(v){return String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}

function atlasMascaraNCM(input){
  if(!input) return;
  input.value = String(input.value || "").replace(/\D/g, "").slice(0, 8);
}

function atlasAlternarDadosFiscais(forcarEstado){
  const botao = document.getElementById("atlasFiscalToggle");
  const campos = document.getElementById("camposFiscais");
  if(!botao || !campos) return;

  const ativoAtual = botao.classList.contains("ativo");
  const ativo = typeof forcarEstado === "boolean" ? forcarEstado : !ativoAtual;

  botao.classList.toggle("ativo", ativo);
  botao.setAttribute("aria-pressed", String(ativo));
  campos.classList.toggle("ativo", ativo);
  campos.setAttribute("aria-hidden", String(!ativo));
  if(!ativo)atlasNcmFechar();

  const icone = botao.querySelector(".atlas-fiscal-icone");
  if(icone) icone.textContent = ativo ? "✓" : "○";

  if(ativo && typeof forcarEstado !== "boolean"){
    const ctx=atlasNcmEstado();
    if(ctx&&!ctx.campo.value&&!ctx.lista.childElementCount)void atlasNcmPesquisar();
    setTimeout(() => document.getElementById("fornecedor_cnpj")?.focus(), 120);
  }
}

// Som de confirmação local: independente dos avisos recebidos pelo sininho.
function atlasTocarSomCriacaoPatrimonio(){
  try{
    const motor=window.AtlasAudio || (window.parent!==window ? window.parent.AtlasAudio : null);
    if(typeof motor?.patrimonioConfirmacao==='function'){
      void motor.patrimonioConfirmacao();
      return true;
    }
  }catch(e){
    console.warn('Atlas Patrimonio: som opcional indisponivel.',e?.message||e);
  }
  return false;
}

async function gerarPatrimonio(){

  if(window.__BDR_PATRIMONIO_SALVANDO__){
    alert("Já existe um cadastro de patrimônio sendo salvo. Aguarde finalizar.");
    return;
  }

  if(!usuarioTemPermissao("PATRIMONIO_CRIAR")){
    alert("Você não tem permissão para cadastrar patrimônio.");
    return;
  }


  const obra = obterObraParaLancamento();

  if(!obra){
    alert("Selecione uma obra/setor para lançamento.");
    return;
  }

  const nome_bem = valor("nome_bem");
  const tipo_item = valor("tipo_item");
  const status_inicial = valor("status_inicial") || "EM_USO";

  if(!nome_bem || !tipo_item){
    alert("Preencha nome do bem e tipo.");
    return;
  }

  if(tipo_item === "OUTRO" && !valor("tipo_outro")){
    alert("Descreva o tipo do ativo.");
    return;
  }

  if(!bdrValorPatrimonioValido()){
    alert("🚫 Informe o valor do patrimônio.\n\nO sistema não vai mais aceitar patrimônio sem valor ou com valor R$ 0,00.");
    const campoValor = document.getElementById("valor_bem");
    if(campoValor){ campoValor.focus(); campoValor.select?.(); }
    return;
  }

  if(!await atlasValidarDadosFiscais()) return;
  if(window.__BDR_PATRIMONIO_SALVANDO__) return;

  // Cadastro em lote: usa os mesmos dados do formulário e altera apenas a série/código.
  if(window.AtlasPatrimonioLote?.ativo()){
    await window.AtlasPatrimonioLote.salvar({
      obra,
      nome_bem,
      tipo_item,
      status_inicial
    });
    return;
  }

  window.__BDR_PATRIMONIO_SALVANDO__ = true;
  bdrSetGerandoPatrimonio(true);

  const dadosParaValidarDuplicidade = {
    nome_bem,
    tipo_item,
    placa: valor("placa") || null,
    renavam: valor("renavam") || null,
    chassi: valor("chassi") || null,
    codigo_antigo: valor("codigo_antigo") || null,
    marca: valor("marca") || null,
    modelo: valor("modelo") || null,
    numero_serie: valor("numero_serie") || null,
    obra_id: obra.id ? Number(obra.id) : null
  };

  // Uma única decisão de conectividade vale para toda esta gravação.
  // Evita repetir o teste de rede durante duplicidade, sequencial e INSERT.
  const onlineRealCadastro = await patrimonioOnlineReal();

  const podeContinuarDuplicidade = await bdrVerificarDuplicidadePatrimonio(
    dadosParaValidarDuplicidade,
    { confirmar:true },
    { onlineReal:onlineRealCadastro }
  );
  if(!podeContinuarDuplicidade){
    window.__BDR_PATRIMONIO_SALVANDO__ = false;
    bdrSetGerandoPatrimonio(false);
    return;
  }

let sequencial = 1;
let codigo_qr = "";

try{
  sequencial = await bdrProximoSequencialObra(obra, { onlineReal:onlineRealCadastro });
  codigo_qr = bdrMontarCodigoPatrimonio(obra.codigo_obra, sequencial);
}catch(e){
  console.error(e);
  alert(e.message || "Não foi possível gerar o código do patrimônio.");
  window.__BDR_PATRIMONIO_SALVANDO__ = false;
  bdrSetGerandoPatrimonio(false);
  return;
}

const usuarioLogado = JSON.parse(
  localStorage.getItem("usuario_logado")
);
const patrimonio = {
    nome_bem,
    tipo_item,
    tipo_outro: valor("tipo_outro") || null,

    empresa_id: obra.empresa_id ? Number(obra.empresa_id) : 17,
    obra_id: obra.id ? Number(obra.id) : null,
    localizacao: obra.nome || null,

    sequencial: Number(sequencial),
    codigo_qr,
    status: status_inicial,

    marca: valor("marca") || null,
    modelo: valor("modelo") || null,
    numero_serie: valor("numero_serie") || null,
    descricao: valor("descricao") || null,
    fornecedor: valor("fornecedor") || null,
    data_compra: valor("data_compra") || null,
    responsavel: valor("responsavel") || null,
    departamento: valor("departamento") || null,
    endereco_estoque: valor("endereco_estoque") || null,

    placa: valor("placa") || null,
    renavam: valor("renavam") || null,
    cor: valor("cor") || null,
    combustivel: valor("combustivel") || null,
    potencia: valor("potencia") || null,
    chassi: valor("chassi") || null,

horimetro: moedaParaNumero(valor("horimetro")),
quilometragem: moedaParaNumero(valor("quilometragem")),

ano_fabricacao: valor("ano_fabricacao")
  ? parseInt(valor("ano_fabricacao"))
  : null,

ano_modelo: valor("ano_modelo")
  ? parseInt(valor("ano_modelo"))
  : null,

    valor_bem: moedaParaNumero(valor("valor_bem")),
    codigo_antigo: valor("codigo_antigo") || null,
    ncm: valor("ncm") || null,
    numero_nfe: valor("numero_nfe") || null,
    ...atlasFiscalDados(),
    estado_conservacao: valor("estado_conservacao") || "BOM",
    observacao: [
      valor("observacao"),
      valor("especificacoes") ? "Especificações: " + valor("especificacoes") : ""
    ].filter(Boolean).join(" | ") || null,

    origem_cadastro:
      (document.getElementById("checkLegado").checked || !!valor("codigo_antigo"))
        ? "LEGADO"
        : "NOVO",
usuario_cadastro:
  usuarioLogado?.nome || "Usuário não identificado",
  };

  const resp = await bdrSalvarPrimeiroNoTablet("patrimonio", patrimonio, {
    acao:"CADASTRO_PATRIMONIO",
    codigo_qr
  }, { onlineReal:onlineRealCadastro });

  if(resp.error){
    console.error(resp.error);
    alert(resp.error.message || "Erro ao salvar patrimônio.");
    window.__BDR_PATRIMONIO_SALVANDO__ = false;
    bdrSetGerandoPatrimonio(false);
    return;
  }

  // Atualiza a tela na hora. Se gravou online, não marca como pendente.
  const registroSalvo = Array.isArray(resp.data) && resp.data[0]
    ? resp.data[0]
    : {
        ...patrimonio,
        id: resp.offlineFirst ? "LOCAL-" + Date.now() : Date.now()
      };

  patrimonios.unshift({
    ...registroSalvo,
    __offline_pendente: !!resp.offlineFirst
  });

  // Pré-gera o QR local sem bloquear o cadastro.
  atlasPreGerarQRCodePatrimonio(codigo_qr).catch(error =>
    console.warn("Atlas: patrimônio salvo, mas o aquecimento do QR ficou para a impressão.",error)
  );

  if(resp.offlineFirst){
    bdrAvisoSalvoTablet(
      "Patrimônio criado offline: " +
      codigo_qr +
      "\nSerá sincronizado automaticamente quando a internet voltar."
    );
  }else{
    atlasTocarSomCriacaoPatrimonio();
    atlasAvisoPatrimonio(
      "✅ Patrimônio cadastrado",
      `Código ${codigo_qr} salvo e sincronizado com sucesso.`
    );
  }
  limparFormularioCadastro();
  bdrMostrarPatrimonioRecemSalvo(obra.id);
  renderizarPatrimonios();
  window.__BDR_PATRIMONIO_SALVANDO__ = false;
  bdrSetGerandoPatrimonio(false);
}
// Mostra imediatamente o patrimonio salvo, inclusive se havia filtros ativos
// ou a pagina estava em outro intervalo de resultados.
function bdrMostrarPatrimonioRecemSalvo(obraId){
  ['busca','filtroStatus','filtroTipo','filtroUsuario'].forEach(id=>{
    const campo=document.getElementById(id);
    if(campo) campo.value='';
  });
  const antigo=document.getElementById('filtroAntigo');
  if(antigo){
    antigo.setAttribute('aria-pressed','false');
    antigo.classList.remove('ativo');
  }
  // O cadastro recém-salvo pode ser de obra que estava oculta pelo filtro de cadastrador.
  preencherFiltroObraPatrimonio();
  const filtroObra=document.getElementById('filtroObra');
  if(filtroObra){
    const obra=String(obraId||'');
    // A lista de opcoes ja e filtrada pelas obras liberadas.
    filtroObra.value=[...filtroObra.options].some(op=>op.value===obra)?obra:'';
  }
  atlasMostrarInativos=false;
  bdrPatrimonioPaginaAtual=1;
  bdrPatrimonioUltimaChaveFiltro='';
}

function limparFormularioCadastro(){
  document.getElementById("nome_bem").value = "";
  document.getElementById("tipo_item").value = "";
  document.getElementById("status_inicial").value = "EM_USO";
  document.getElementById("valor_bem").value = "";
  document.getElementById("tipo_outro").value = "";
  document.getElementById("campoOutroTipo").style.display = "none";
  document.getElementById("observacao").value = "";
  document.getElementById("codigo_antigo").value = "";
  document.getElementById("ncm").value = "";
  atlasNcmResetar();
  document.getElementById("numero_nfe").value = "";
  atlasFiscalCarregar();
  atlasAlternarDadosFiscais(false);

  const campoEstado = document.getElementById("estado_conservacao");
  if(campoEstado){
    campoEstado.value = "BOM";
  }

  document.getElementById("checkLegado").checked = false;
  mostrarCamposLegado();
  document.getElementById("camposLegado").style.display = "none";
  document.getElementById("camposExtras").innerHTML = "";
  atlasFecharSugestoesPatrimonio();
}

/* =========================================================
   ATLAS — VISUALIZAÇÃO DE EXCLUÍDOS/INATIVOS
   ---------------------------------------------------------
   - Inativos não são uma situação operacional do filtro comum.
   - O usuário interno ID 1 mantém acesso pelo link de auditoria.
========================================================= */
function atlasPodeVerInativos(){
  const usuario = usuarioAtual();
  return Number(usuario?.id || usuario?.usuario_id || 0) === 1;
}

function atlasAtualizarBotaoInativos(){
  const opcaoStatus = document.getElementById("filtroStatusInativo");
  if(opcaoStatus) opcaoStatus.hidden = true;
}

async function atlasAoAlterarFiltroStatus(){
  const filtroStatus = document.getElementById("filtroStatus");
  const selecionado = String(filtroStatus?.value || "").toUpperCase();

  if(selecionado === "INATIVO" && !atlasPodeVerInativos()){
    if(filtroStatus) filtroStatus.value = "";
    alert("Você não tem permissão para visualizar patrimônios excluídos.");
    return;
  }

  const novoModo = selecionado === "INATIVO";
  const mudouModo = atlasMostrarInativos !== novoModo;
  atlasMostrarInativos = novoModo;
  bdrResetPaginaPatrimonio();
  // Os registros ativos já estão na memória. Status é filtro local.
  if(!mudouModo){
    renderizarPatrimonios();
    return;
  }
  // Somente a alternância entre ativos e excluídos exige outra consulta.
  if(filtroStatus) filtroStatus.disabled = true;
  bdrCancelarSelecaoEtiquetas();
  try{
    await carregarPatrimonios();
  }finally{
    if(filtroStatus) filtroStatus.disabled = false;
    window.atlasSincronizarCombosPatrimonio?.();
  }
}

window.atlasAoAlterarFiltroStatus = atlasAoAlterarFiltroStatus;

function atlasEscaparHtml(valor){
  return String(valor ?? "")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

window.atlasRemessasAReceberCache = window.atlasRemessasAReceberCache || new Map();

function atlasRotuloStatusRemessa(status){
  return ({
    AGUARDANDO_RETIRADA:"Aguardando saída",
    EM_TRANSITO:"Em trânsito",
    AGUARDANDO_CONFERENCIA:"Aguardando conferência"
  })[String(status||"").toUpperCase()] || String(status||"").replaceAll("_"," ");
}

async function atlasIrParaRecebimentoRemessa(pedidoId){
  const id=Number(pedidoId);
  if(!Number.isFinite(id)) return;

  try{
    /* Patrimônio roda dentro do iframe do shell. A navegação precisa acontecer
       no PARENT, senão um novo atlas.html é aberto dentro do módulo. */
    if(window.parent && window.parent !== window && window.parent.Atlas?.navigate){
      window.parent.Atlas.navigate(`expedicao.html?aba=receber&pedido=${encodeURIComponent(id)}`);
      return;
    }

    if(window.Atlas?.navigate){
      window.Atlas.navigate(`expedicao.html?aba=receber&pedido=${encodeURIComponent(id)}`);
      return;
    }

    location.href=`atlas.html#m=expedicao&aba=receber&pedido=${encodeURIComponent(id)}`;
  }catch(e){
    console.error("Atlas Patrimônio: falha ao abrir recebimento da remessa.",e);
  }
}
window.atlasIrParaRecebimentoRemessa=atlasIrParaRecebimentoRemessa;

function atlasAbrirRemessaAReceber(pedidoId){
  const registro = window.atlasRemessasAReceberCache.get(String(pedidoId));
  if(!registro) return;
  const {remessa,itens}=registro;
  const pats=(itens||[]).filter(i=>i.patrimonio_id);
  const podeReceber=String(remessa.status||"").toUpperCase()==="EM_TRANSITO";
  const overlay=document.createElement("div");
  overlay.className="atlas-remessa-overlay";
  overlay.innerHTML=`
    <div class="atlas-remessa-modal" role="dialog" aria-modal="true">
      <div class="atlas-remessa-modal-topo">
        <div><strong>${atlasEscaparHtml(remessa.codigo||("Remessa #"+remessa.id))}</strong><small>${atlasEscaparHtml(atlasRotuloStatusRemessa(remessa.status))}</small></div>
        <button type="button" class="atlas-remessa-fechar" aria-label="Fechar">×</button>
      </div>
      <div class="atlas-remessa-rota"><span>${atlasEscaparHtml(remessa.obra_origem_nome||remessa.origem_nome||("Obra "+(remessa.obra_origem_id||"origem")))}</span><b>→</b><span>${atlasEscaparHtml(remessa.obra_nome||remessa.obra_destino_nome||"Destino")}</span></div>
      <div class="atlas-remessa-modal-resumo">${pats.length} patrimônio(s) nesta remessa</div>
      <div class="atlas-remessa-itens">${pats.map(i=>`<div><strong>${atlasEscaparHtml(i.patrimonio_codigo||("PAT #"+i.patrimonio_id))}</strong><span>${atlasEscaparHtml(i.patrimonio_nome||"Patrimônio")}</span></div>`).join("") || '<div class="atlas-remessa-vazia">Nenhum patrimônio vinculado.</div>'}</div>
      ${podeReceber?`<div class="atlas-remessa-acoes"><button type="button" class="atlas-remessa-receber">📦 Receber na Expedição</button></div>`:""}
    </div>`;
  const fechar=()=>overlay.remove();
  overlay.querySelector(".atlas-remessa-fechar")?.addEventListener("click",fechar);
  overlay.querySelector(".atlas-remessa-receber")?.addEventListener("click",async()=>{
    fechar();
    await atlasIrParaRecebimentoRemessa(remessa.id);
  });
  overlay.addEventListener("click",e=>{if(e.target===overlay)fechar();});
  document.body.appendChild(overlay);
}
window.atlasAbrirRemessaAReceber=atlasAbrirRemessaAReceber;

async function atlasCarregarAReceber(){
  const card=document.getElementById("atlasCardAReceber"), lista=document.getElementById("atlasAReceberLista"), qtd=document.getElementById("atlasAReceberQtd");
  if(!card||!lista)return;
  // O card só aparece depois que a consulta confirmar remessa real para receber.
  card.hidden=true;
  card.classList.add("atlas-sem-remessa");
  const u=usuarioAtual(), obraDestinoId=u?.obra_id?Number(u.obra_id):null;
  if(!obraDestinoId||patrimonioOffline()){card.hidden=true;card.classList.add("atlas-sem-remessa");return;}
  try{
    const {data:pedidos,error}=await db().from("pedidos_retirada").select("*").eq("obra_destino_id",obraDestinoId).in("status",["AGUARDANDO_RETIRADA","EM_TRANSITO","AGUARDANDO_CONFERENCIA"]).order("id",{ascending:false}).limit(100);
    if(error)throw error;
    const remessas=(pedidos||[]).filter(p=>String(p.codigo||"").startsWith("TR-"));
    if(!remessas.length){card.hidden=true;card.classList.add("atlas-sem-remessa");lista.innerHTML="";if(qtd)qtd.textContent="";return;}
    const {data:itens,error:erroItens}=await db().from("itens_retirada").select("*").in("pedido_id",remessas.map(p=>p.id));
    if(erroItens)throw erroItens;
    const todos=itens||[];
    const origemIds=[...new Set(remessas.map(r=>Number(r.obra_origem_id)).filter(Number.isFinite))];
    let nomesObras=new Map();
    if(origemIds.length){
      try{
        const {data:obrasOrigem}=await db().from("obras").select("id,nome,codigo_obra").in("id",origemIds);
        nomesObras=new Map((obrasOrigem||[]).map(o=>[String(o.id),o.nome||o.codigo_obra||("Obra "+o.id)]));
      }catch(e){}
    }
    window.atlasRemessasAReceberCache.clear();

    const linhas=[];
    let totalPatrimonios=0;
    remessas.forEach(r=>{
      const pats=todos.filter(i=>String(i.pedido_id)===String(r.id)&&i.patrimonio_id);
      totalPatrimonios+=pats.length;
      const unico=pats.length===1;
      const identificacao=unico?(pats[0].patrimonio_codigo||("PAT #"+pats[0].patrimonio_id)):(r.codigo||("Remessa #"+r.id));
      const conteudo=unico?(pats[0].patrimonio_nome||"Patrimônio"):(pats.length+" patrimônios");
      const origem=r.obra_origem_nome||r.origem_nome||nomesObras.get(String(r.obra_origem_id))||("Obra "+(r.obra_origem_id||"origem"));
      const destino=r.obra_nome||r.obra_destino_nome||"Sua obra";
      const remessaCache={...r,obra_origem_nome:origem,obra_destino_nome:destino};
      window.atlasRemessasAReceberCache.set(String(r.id),{remessa:remessaCache,itens:pats});
      linhas.push(`<div class="atlas-a-receber-linha">
        <div class="atlas-a-receber-id"><strong>${atlasEscaparHtml(identificacao)}</strong><span>${atlasEscaparHtml(conteudo)}</span></div>
        <div class="atlas-a-receber-rota"><span>${atlasEscaparHtml(origem)}</span><b>→</b><span>${atlasEscaparHtml(destino)}</span></div>
        <div class="atlas-a-receber-status">${atlasEscaparHtml(atlasRotuloStatusRemessa(r.status))}</div>
        <button type="button" class="atlas-a-receber-olho" onclick="atlasAbrirRemessaAReceber('${r.id}')" title="Ver patrimônios da remessa" aria-label="Ver patrimônios da remessa">◉</button>
      </div>`);
    });
    lista.innerHTML=linhas.slice(0,3).join("") + (linhas.length>3?`<button type="button" class="atlas-a-receber-ver-todas" onclick="this.previousElementSibling">Ver todas (${linhas.length})</button>`:"");
    if(linhas.length>3){
      const btn=lista.querySelector('.atlas-a-receber-ver-todas');
      btn?.addEventListener('click',()=>{lista.innerHTML=linhas.join('');});
    }
    if(qtd)qtd.textContent=`${remessas.length} remessa(s) • ${totalPatrimonios} patrimônio(s)`;
    card.classList.remove("atlas-sem-remessa");
    card.hidden=false;
  }catch(e){console.warn("Atlas Patrimônio: não foi possível carregar remessas a receber.",e?.message||e);card.hidden=true;card.classList.add("atlas-sem-remessa");}
}
window.atlasCarregarAReceber=atlasCarregarAReceber;

async function atlasAplicarTransferenciasAtivasNaLista(registros, exigirConferencia=false){
  if(!Array.isArray(registros) || !registros.length) return registros;
  if(patrimonioOffline()){if(exigirConferencia)throw Error("Conexão indisponível.");return registros;}
  const ids=registros.map(p=>Number(p.id)).filter(Number.isFinite);
  if(!ids.length) return registros;
  try{
    // Evita uma URL gigante com milhares de IDs e o limite de 1000 linhas.
    const consultarLotes = async (chaves, montar) => {
      const saida=[], tamanho=600;
      for(let i=0;i<chaves.length;i+=tamanho*4){
        const lotes=[];
        for(let j=i;j<Math.min(chaves.length,i+tamanho*4);j+=tamanho)lotes.push(chaves.slice(j,j+tamanho));
        const resultados=await Promise.all(lotes.map(async lote=>{
          const linhas=[];
          for(let offset=0;;offset+=1000){
            const {data,error}=await montar(lote).order("id",{ascending:true}).range(offset,offset+999);
            if(error)throw error;linhas.push(...(data||[]));if((data||[]).length<1000)break;
          }return linhas;
        }));
        resultados.forEach(r=>saida.push(...r));
      }return saida;
    };
    let itens,pedidos;
    const statusAtivos=["AGUARDANDO_RETIRADA","EM_TRANSITO","AGUARDANDO_CONFERENCIA"];
    try{
      // FK itens_retirada_pedido_id_fkey confirmada no banco. O servidor
      // filtra apenas remessas ativas e somente os patrimônios autorizados.
      const juntos=await consultarLotes(ids,lote=>db().from("itens_retirada")
        .select("pedido_id,patrimonio_id,pedido:pedidos_retirada!itens_retirada_pedido_id_fkey!inner(id,status,obra_origem_id,obra_destino_id,obra_nome,codigo)")
        .in("patrimonio_id",lote).in("pedido.status",statusAtivos));
      itens=juntos;pedidos=[...new Map(juntos.filter(i=>i.pedido?.id).map(i=>[String(i.pedido.id),i.pedido])).values()];
    }catch(_){
      // Compatibilidade se a relação ainda não estiver no cache do PostgREST.
      itens=await consultarLotes(ids,lote=>db().from("itens_retirada").select("pedido_id,patrimonio_id").in("patrimonio_id",lote));
      const pedidoIds=[...new Set(itens.map(i=>i.pedido_id).filter(Boolean))];
      if(!pedidoIds.length)return registros;
      pedidos=await consultarLotes(pedidoIds,lote=>db().from("pedidos_retirada").select("id,status,obra_origem_id,obra_destino_id,obra_nome,codigo").in("id",lote).in("status",statusAtivos));
    }
    if(!pedidos.length)return registros;
    const obraIds=[...new Set((pedidos||[]).flatMap(p=>[Number(p.obra_origem_id),Number(p.obra_destino_id)]).filter(Number.isFinite))];
    let nomesObras=new Map();
    if(obraIds.length){
      const {data:obras}=await db().from("obras").select("id,nome,codigo_obra").in("id",obraIds);
      nomesObras=new Map((obras||[]).map(o=>[String(o.id),o.nome||o.codigo_obra||("Obra "+o.id)]));
    }
    const ativos=new Map((pedidos||[]).map(p=>[String(p.id),{...p,obra_origem_nome:nomesObras.get(String(p.obra_origem_id))||null,obra_destino_nome:p.obra_nome||nomesObras.get(String(p.obra_destino_id))||null}]));
    const porPat=new Map();
    (itens||[]).forEach(i=>{const pedido=ativos.get(String(i.pedido_id));if(pedido&&i.patrimonio_id)porPat.set(String(i.patrimonio_id),pedido);});
    if(!porPat.size)return registros;
    return registros.map(p=>{
      const remessa=porPat.get(String(p.id));
      if(!remessa)return p;
      const st=String(remessa.status||"").toUpperCase();
      const statusContextual=st==="AGUARDANDO_RETIRADA"?"EM_TRANSFERENCIA":"EM_TRANSITO";
      return {...p,status:statusContextual,__atlas_remessa:remessa};
    });
  }catch(e){if(exigirConferencia)throw e;console.warn("Atlas Patrimônio: não foi possível aplicar o status contextual das transferências.",e?.message||e);return registros;}
}

// Fonte completa separada: somente cache offline ou conferência de duplicidade.
function atlasPatEscopo(){
  const u=usuarioAtual();
  if(!u || !usuarioTemPermissao("PATRIMONIO_VER")) return null;
  return {id:String(u.id), obras:usuarioPodeVerTodasObras()?null:idsObrasAtuacaoUsuarioBDR().map(String).sort()};
}
function atlasPatChaveEscopo(){const e=atlasPatEscopo();return e?JSON.stringify(e):"";}
function atlasPatPodeVer(p,e=atlasPatEscopo()){
  return !!e && (e.obras===null || e.obras.includes(String(p.obra_id)));
}
async function atlasPatConsultarBase(visualizarInativos=false,campos="*"){
  const e=atlasPatEscopo(), chave=atlasPatChaveEscopo();
  if(!e) throw Error("Sem permissão para consultar patrimônio.");
  if(e.obras?.length===0) return [];
  const cliente=db();
  const tamanho=1000;
  async function buscar(offset,contar=false){
    let q=cliente.from("patrimonio").select(campos,contar?{count:"exact"}:{});
    q=visualizarInativos?q.eq("ativo",false):q.neq("ativo",false);
    if(e.obras)q=q.in("obra_id",e.obras);
    const {data,error,count}=await q.order("id",{ascending:false}).range(offset,offset+tamanho-1);
    if(error)throw error;
    if(chave!==atlasPatChaveEscopo())throw Error("Escopo alterado.");
    return {data:(data||[]).filter(p=>atlasPatPodeVer(p,e)),count};
  }
  const primeira=await buscar(0,true), dados=[...primeira.data];
  if(primeira.data.length===tamanho){
    if(Number.isInteger(primeira.count)){
      for(let i=tamanho;i<primeira.count;i+=tamanho*4){
        const offsets=[];for(let j=i;j<Math.min(primeira.count,i+tamanho*4);j+=tamanho)offsets.push(j);
        for(const lote of await Promise.all(offsets.map(n=>buscar(n))))dados.push(...lote.data);
      }
    }else for(let i=tamanho;;i+=tamanho){const lote=await buscar(i);dados.push(...lote.data);if(lote.data.length<tamanho)break;}
  }
  return dados;
}
function atlasPatMesclarMemoria(dados){
  const e=atlasPatEscopo();
  const mapa=new Map(patrimonios.filter(p=>atlasPatPodeVer(p,e)).map(p=>[String(p.id),p]));
  for(const p of dados){if(atlasPatPodeVer(p,e))mapa.set(String(p.id),p);}
  patrimonios=[...mapa.values()];
}
// A cópia completa do IndexedDB não participa da abertura nem da paginação.
// Uma única marca por cache compartilhado, para não confundir escopos de usuários.
function atlasPatAgendarCache(){
  if(atlasPatAcessoNegado || atlasPatCacheTimer || atlasPatCacheEmCurso || patrimonioOffline() || atlasMostrarInativos || !window.BDROfflineDB?.salvarTabela)return;
  const chave=atlasPatChaveEscopo(),sessao=atlasPatSessao;if(!chave)return;
  try{const m=JSON.parse(localStorage.getItem("atlasPatCachePaginado")||"null");if(m?.chave===chave&&Date.now()-m.data<86400000)return;}catch(_){}
  atlasPatCacheTimer=setTimeout(()=>{
    atlasPatCacheTimer=null;
    if(atlasPatAcessoNegado||patrimonioOffline()||sessao!==atlasPatSessao||chave!==atlasPatChaveEscopo()||atlasMostrarInativos||patrimonios.some(p=>p.__offline_pendente))return;
    atlasPatCacheEmCurso=(async()=>{
      const dados=await atlasPatConsultarBase(false);
      if(atlasPatAcessoNegado||patrimonioOffline()||sessao!==atlasPatSessao||chave!==atlasPatChaveEscopo()||patrimonios.some(p=>p.__offline_pendente))return;
      await BDROfflineDB.salvarTabela("patrimonio",dados);
      try{localStorage.setItem("atlasPatCachePaginado",JSON.stringify({chave,data:Date.now()}));}catch(_){}
    })().catch(e=>console.warn("Patrimônio: atualização da cópia offline indisponível.",e?.message||e)).finally(()=>{atlasPatCacheEmCurso=null;});
  },8000);
}
function atlasPatCancelarConsulta(){
  atlasPatConsultaVersao++;
  atlasPatConsultaAbort?.abort();atlasPatConsultaAbort=null;
}
async function atlasPatCarregarOffline(){
  if(atlasPatAcessoNegado)return;
  if(atlasPatOfflineCarregando)return atlasPatOfflineCarregando;
  atlasPatCancelarConsulta();atlasPatPaginaOnline=false;atlasPatUltimoResultado=null;
  const chave=atlasPatChaveEscopo();
  atlasPatOfflineCarregando=(async()=>{
    const cache=await window.BDROfflineDB?.lerTabela?.("patrimonio")||[];
    if(atlasPatAcessoNegado||chave!==atlasPatChaveEscopo())return;
    // Preferir alterações feitas nesta sessão, inclusive pendências locais.
    const mapa=new Map(cache.filter(p=>atlasPatPodeVer(p)).map(p=>[String(p.id),p]));
    patrimonios.filter(p=>atlasPatPodeVer(p)).forEach(p=>mapa.set(String(p.id),p));
    patrimonios=[...mapa.values()];
    renderizarListaPatrimonios();mostrarAvisoModoOffline();atlasAtualizarBotaoInativos();
  })().catch(e=>{console.warn("Patrimônio: cache offline indisponível.",e?.message||e);renderizarListaPatrimonios();}).finally(()=>{atlasPatOfflineCarregando=null;});
  return atlasPatOfflineCarregando;
}
function atlasPatParametros(){
  return {p_pagina:bdrPatrimonioPaginaAtual,p_busca:valor("busca"),p_obra:valor("filtroObra"),
    p_status:valor("filtroStatus"),p_tipo:valor("filtroTipo"),p_cadastrador:valor("filtroUsuario"),
    p_antigo:document.getElementById("filtroAntigo")?.getAttribute("aria-pressed")==="true",
    p_inativos:atlasMostrarInativos&&atlasPodeVerInativos()};
}
async function atlasPatConsultarPagina({silenciosa=false,inicial=false}={}){
  if(atlasPatValidacaoCentralFalhou)return;
  const lista=document.getElementById("lista");if(!lista)return;
  const escopo=atlasPatChaveEscopo(),sessao=atlasPatSessao;
  if(!escopo){atlasPatCancelarConsulta();atlasPatAcessoNegado=true;patrimonios=[];lista.replaceChildren();lista.inert=false;lista.removeAttribute("aria-busy");return;}
  const chave=bdrPatrimonioFiltroChave();
  if(chave!==bdrPatrimonioUltimaChaveFiltro){bdrPatrimonioPaginaAtual=1;bdrPatrimonioUltimaChaveFiltro=chave;}
  atlasPatCancelarConsulta();
  const versao=atlasPatConsultaVersao, params=atlasPatParametros(), abort=new AbortController();atlasPatConsultaAbort=abort;
  const atual=()=>versao===atlasPatConsultaVersao&&sessao===atlasPatSessao&&escopo===atlasPatChaveEscopo()&&chave===bdrPatrimonioFiltroChave()&&params.p_pagina===bdrPatrimonioPaginaAtual;
  atlasPatUltimaConsultaEm=Date.now();
  if(!silenciosa){lista.inert=true;lista.setAttribute("aria-busy","true");}
  try{
    let resposta=null;
    // Só a primeira página sem filtros pode vir da preparação em memória.
    // A validação de sessão e escopo acima continua obrigatória.
    if(inicial&&!silenciosa&&atlasPatMotorConfirmado){
      const motor=atlasPatMotorConfirmado;
      atlasPatMotorConfirmado=null;
      const autorizacao=atlasPatEscopo();
      // Para um único vínculo, a página sem filtro de obra tem o mesmo
      // escopo que a página da obra selecionada. O motor valida a sessão
      // e a igualdade do escopo antes de retornar qualquer dado.
      const paramsPreparacao=autorizacao?.obras?.length===1 &&
        params.p_obra===autorizacao.obras[0] ? {...params,p_obra:""} : params;
      const dados=await motor.consumirPaginaPatrimonio(paramsPreparacao,autorizacao);
      if(!atual())return;
      if(dados)resposta={data:dados,error:null};
    }
    if(!resposta){
      let q=db().rpc("atlas_patrimonio_pagina",params);
      if(typeof q.abortSignal==="function")q=q.abortSignal(abort.signal);
      resposta=await q;
    }
    const {data,error}=resposta;
    if(!atual())return;
    if(error)throw error;
    if(!data||!Array.isArray(data.itens)||!Array.isArray(data.cadastradores)||!Number.isInteger(Number(data.total))||Number(data.total)<0||data.itens.length>30||data.itens.some(p=>!atlasPatPodeVer(p)))throw Error("Resposta de paginação inválida.");
    // Uma atualização em segundo plano nunca interrompe pesquisa, edição ou seleção.
    if(silenciosa&&!atlasPatPodeAtualizarSilencioso(true))return;
    const assinatura=JSON.stringify([escopo,sessao,chave,params.p_pagina,data]);
    if(silenciosa&&atlasPatUltimoResultado===assinatura)return;
    // Os filtros dependentes podem limpar uma seleção que deixou de existir.
    bdrSincronizarFiltrosObraCadastrador(data.cadastradores);
    if(chave!==bdrPatrimonioFiltroChave()){bdrPatrimonioPaginaAtual=1;return atlasPatConsultarPagina({silenciosa});}
    const paginas=Math.max(1,Math.ceil(Number(data.total)/30));
    if(bdrPatrimonioPaginaAtual>paginas){bdrPatrimonioPaginaAtual=paginas;return atlasPatConsultarPagina({silenciosa});}
    atlasPatAcessoNegado=false;
    atlasPatMesclarMemoria(data.itens);
    renderizarListaPatrimonios(data);
    atlasPatUltimoResultado=assinatura;
    atlasAtualizarBotaoInativos();atlasPatAgendarCache();
  }catch(e){
    if(!atual()||abort.signal.aborted)return;
    if(patrimonioErroInternet(e)||navigator.onLine===false){BDR_PATRIMONIO_ONLINE_REAL=false;window.BDR_PATRIMONIO_ONLINE_REAL=false;await atlasPatCarregarOffline();return;}
    // Erro transitório em segundo plano não apaga uma lista válida; recusa de acesso continua bloqueando.
    if(silenciosa&&String(e?.code)!=="42501"&&Number(e?.status)!==401&&Number(e?.status)!==403&&!["PGRST301","PGRST302"].includes(String(e?.code))){console.warn("Patrimônio: atualização em segundo plano indisponível.",e?.message||e);return;}
    atlasPatUltimoResultado=null;
    // Nunca contornar uma recusa de permissão da RPC por uma consulta ampla.
    console.warn("Patrimônio: consulta paginada indisponível.",e?.message||e);
    lista.innerHTML='<p>Não foi possível consultar os patrimônios. <button type="button" onclick="renderizarPatrimonios()">Tentar novamente</button></p>';
    if(String(e?.code)==="42501"){atlasPatAcessoNegado=true;patrimonios=[];bdrCancelarSelecaoEtiquetas();}
  }finally{
    if(versao===atlasPatConsultaVersao){atlasPatConsultaAbort=null;lista.inert=false;lista.removeAttribute("aria-busy");}
  }
}
async function carregarPatrimonios(onlineInicial,opcoes={}){
  if(atlasPatValidacaoCentralFalhou)return;
  const inicio=performance.now();
  const onlineReal=typeof onlineInicial==="boolean"?onlineInicial:await patrimonioOnlineReal();
  await (opcoes.antesRenderizar||Promise.resolve());
  if(!onlineReal||patrimonioOffline())return atlasPatCarregarOffline();
  if(atlasPatOfflineCarregando)await atlasPatOfflineCarregando;
  const sessao=await db().auth?.getSession?.();
  const uid=sessao?.data?.session?.user?.id;
  if(atlasPatMotorConfirmado && (!uid || !sessao?.data?.session?.access_token || sessao?.error ||
      String(uid).toLowerCase()!==String(usuarioAtual()?.auth_user_id||"").toLowerCase())){
    atlasPatMotorConfirmado=null;atlasPatValidacaoCentralFalhou=true;atlasPatAcessoNegado=true;
    atlasPatCancelarConsulta();patrimonios=[];
    const lista=document.getElementById("lista");
    if(lista)lista.textContent="Sessão alterada. Recarregue a página para continuar.";
    return;
  }
  const chave=atlasPatChaveEscopo();
  if(!chave){atlasPatCancelarConsulta();atlasPatAcessoNegado=true;patrimonios=[];document.getElementById("lista")?.replaceChildren();return;}
  const identidade=JSON.stringify([uid||"legado",chave]);
  if(atlasPatSessao&&atlasPatSessao!==identidade){atlasPatCancelarConsulta();patrimonios=[];bdrCancelarSelecaoEtiquetas();}
  atlasPatSessao=identidade;
  atlasPatAuthUid=uid||null;
  if(!atlasPatAuthSub&&db().auth?.onAuthStateChange){
    atlasPatAuthSub=db().auth.onAuthStateChange((evento,sessaoAtual)=>{
      const novo=sessaoAtual?.user?.id||null;
      if(evento!=="SIGNED_OUT"&&novo===atlasPatAuthUid)return;
      atlasPatAuthUid=novo;atlasPatSessao=null;atlasPatAcessoNegado=true;atlasPatCancelarConsulta();atlasPatPaginaOnline=false;
      clearTimeout(atlasPatCacheTimer);atlasPatCacheTimer=null;patrimonios=[];patrimonioSelecionado=null;
      const lista=document.getElementById("lista");if(lista){lista.replaceChildren();lista.inert=false;lista.removeAttribute("aria-busy");}
      bdrCancelarSelecaoEtiquetas();
      const modal=document.getElementById("modalBg");if(modal)modal.style.display="none";
    }).data?.subscription;
  }
  if(!uid){
    if(atlasPatAcessoNegado)return;
    if(sessao?.error){console.warn("Patrimônio: sessão indisponível.",sessao.error);return;}
    // Compatibilidade com o login legado já existente. Não contorna recusa de RPC autenticada.
    atlasPatCancelarConsulta();atlasPatPaginaOnline=false;
    try{
      const dados=await atlasPatConsultarBase(atlasMostrarInativos&&atlasPodeVerInativos());
      if(chave!==atlasPatChaveEscopo())return;
      patrimonios=await atlasAplicarTransferenciasAtivasNaLista(dados);
      renderizarListaPatrimonios();atlasPatAgendarCache();
    }catch(e){if(patrimonioErroInternet(e))return atlasPatCarregarOffline();console.warn("Patrimônio: consulta legada indisponível.",e?.message||e);}
  }else{
    atlasPatPaginaOnline=true;
    if(!opcoes.silenciosa||atlasPatPodeAtualizarSilencioso(false,true))await atlasPatConsultarPagina({silenciosa:opcoes.silenciosa===true,inicial:opcoes.inicial===true});
  }
  if(opcoes.inicial)atlasTemposPatrimonio.lista_pronta_ms=Math.round(performance.now()-inicio);
  void atlasCarregarAReceber();
}


function normalizarBuscaPatrimonio(txt){
  return String(txt || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function textoBuscaPatrimonio(p){
  return `
    ${p.nome_bem || ""}
    ${p.codigo_qr || ""}
    ${p.codigo_antigo || ""}
    ${p.codigo_bem || ""}
    ${p.patrimonio || ""}
    ${p.localizacao || ""}
    ${p.obra_nome || ""}
    ${p.codigo_obra || ""}
    ${p.marca || ""}
    ${p.modelo || ""}
    ${p.tipo_item || ""}
    ${p.tipo_outro || ""}
    ${p.status || ""}
    ${p.placa || ""}
    ${p.renavam || ""}
    ${p.chassi || ""}
    ${p.numero_serie || ""}
    ${p.serie || ""}
    ${p.numero_chassi || ""}
    ${p.cor || ""}
    ${p.combustivel || ""}
    ${p.ano_fabricacao || ""}
    ${p.ano_modelo || ""}
    ${p.horimetro || ""}
    ${p.quilometragem || ""}
    ${p.estado_conservacao || ""}
    ${p.observacao || ""}
    ${p.usuario_cadastro || ""}
    ${p.origem_cadastro || ""}
    ${p.valor_bem || ""}
    ${p.numero_nfe || ""}
    ${p.fornecedor_cnpj || ""}
    ${p.fornecedor || ""}
    ${p.chave_nfe || ""}
    ${p.ncm || ""}
  `;
}



// Pesquisa por relevância, considerando também os campos do cadastro completo.
// Mantém a pesquisa restrita ao conjunto já autorizado e carregado para o usuário.
function bdrCamposPesquisaPatrimonio(p){
  return [
    {rotulo:"Nome", peso:100, valor:p.nome_bem},
    {rotulo:"Código PAT", peso:85, valor:p.codigo_qr},
    {rotulo:"Código antigo", peso:80, valor:p.codigo_antigo},
    {rotulo:"Código", peso:75, valor:p.codigo_bem || p.patrimonio},
    {rotulo:"Número de série", peso:70, valor:p.numero_serie || p.serie},
    {rotulo:"Placa", peso:70, valor:p.placa},
    {rotulo:"Chassi", peso:70, valor:p.chassi || p.numero_chassi},
    {rotulo:"NF-e", peso:65, valor:p.numero_nfe},
    {rotulo:"CNPJ do fornecedor", peso:85, valor:p.fornecedor_cnpj},
    {rotulo:"Fornecedor", peso:70, valor:p.fornecedor},
    {rotulo:"Chave NF-e", peso:90, valor:p.chave_nfe},
    {rotulo:"NCM", peso:60, valor:p.ncm},
    {rotulo:"Marca", peso:55, valor:p.marca},
    {rotulo:"Modelo", peso:55, valor:p.modelo},
    {rotulo:"Obra / setor", peso:25, valor:[p.localizacao,p.obra_nome,p.codigo_obra].filter(Boolean).join(" ")},
    {rotulo:"Cadastrador", peso:20, valor:p.usuario_cadastro},
    {rotulo:"Outros dados", peso:10, valor:[p.tipo_item,p.tipo_outro,p.status,p.renavam,p.cor,p.combustivel,p.ano_fabricacao,p.ano_modelo,p.horimetro,p.quilometragem,p.estado_conservacao,p.observacao,p.origem_cadastro,p.valor_bem].filter(v=>v!==null&&v!==undefined).join(" ")}
  ];
}

function bdrRelevanciaBuscaPatrimonio(p, texto){
  if(!texto) return {pontos:0, rotulo:""};
  const termos=String(texto).trim().split(/\s+/).map(normalizarBuscaPatrimonio).filter(Boolean);
  if(!termos.length) return {pontos:0, rotulo:""};
  const campos=bdrCamposPesquisaPatrimonio(p).map(c=>({...c, normalizado:normalizarBuscaPatrimonio(c.valor)}));
  // Todas as palavras precisam existir, mesmo que em campos diferentes.
  if(!termos.every(t=>campos.some(c=>c.normalizado.includes(t)))) return null;
  const inteiro=normalizarBuscaPatrimonio(texto);
  let melhor=null;
  for(const campo of campos){
    const valor=campo.normalizado;
    if(!valor) continue;
    let pontos=0;
    if(valor===inteiro) pontos=campo.peso+30;
    else if(valor.startsWith(inteiro)) pontos=campo.peso+20;
    else if(valor.includes(inteiro)) pontos=campo.peso+10;
    else if(termos.every(t=>valor.includes(t))) pontos=campo.peso+5;
    else if(termos.some(t=>valor.includes(t))) pontos=campo.peso;
    if(pontos>0 && (!melhor || pontos>melhor.pontos)) melhor={pontos,rotulo:campo.rotulo};
  }
  return melhor;
}

function bdrResetPaginaPatrimonio(){
  bdrPatrimonioPaginaAtual = 1;
}

function bdrAlternarFiltroAntigo(botao){
  if(!botao) return;
  const ativo = botao.getAttribute("aria-pressed") === "true";
  botao.setAttribute("aria-pressed", ativo ? "false" : "true");
  botao.classList.toggle("ativo", !ativo);
  bdrResetPaginaPatrimonio();
  renderizarPatrimonios();
}


function bdrNomeCadastradorPatrimonio(nome, atual=usuarioAtual()){
  const bruto = String(nome || "").trim();
  if(!bruto) return "";

  const nomeAtual = String(atual?.nome || "").trim();

  // Compatibilidade com cadastros históricos gravados apenas com o primeiro nome.
  if(nomeAtual && nomeAtual.includes(" ")){
    const primeiro = nomeAtual.split(/\s+/)[0];
    if(bruto.localeCompare(primeiro, "pt-BR", {sensitivity:"base"}) === 0){
      return nomeAtual;
    }
  }

  return bruto;
}

// Atualiza opções somente quando mudam, evitando reconstruir os combos a cada tecla.
function bdrAplicarOpcoesFiltroPatrimonio(select, opcoes, selecionado){
  if(!select)return;
  const iguais=select.options.length===opcoes.length &&
    opcoes.every((o,i)=>select.options[i].value===o[0]&&select.options[i].textContent===o[1]);
  if(!iguais)select.replaceChildren(...opcoes.map(([valor,rotulo])=>new Option(rotulo,valor)));
  const novo=opcoes.some(o=>o[0]===selecionado)?selecionado:"";
  if(select.value!==novo)select.value=novo;
}

function bdrPatrimonioAtivoNoFiltro(p){
  return atlasMostrarInativos ? (atlasPodeVerInativos() && p.ativo===false) :
    (p.ativo!==false && String(p.status||"").trim().toUpperCase()!=="INATIVO");
}

function bdrSincronizarFiltrosObraCadastrador(cadastradores=null){
  const campoObra=document.getElementById("filtroObra");
  const campoUsuario=document.getElementById("filtroUsuario");
  const usuario=usuarioAtual();
  const nomesPorObra=new Map(), obrasPorNome=new Map(), nomes=new Set();
  const permitidas=new Set((obras||[]).map(o=>String(o.id)));
  for(const p of cadastradores??patrimonios??[]){
    if(cadastradores===null&&!bdrPatrimonioAtivoNoFiltro(p))continue;
    const id=String(p.obra_id||"");
    if(!permitidas.has(id))continue;
    const nome=cadastradores===null?bdrNomeCadastradorPatrimonio(p.usuario_cadastro,usuario):String(p.cadastrador||"");
    if(!nome)continue;
    nomes.add(nome);
    if(!nomesPorObra.has(id))nomesPorObra.set(id,new Set());
    nomesPorObra.get(id).add(nome);
    if(!obrasPorNome.has(nome))obrasPorNome.set(nome,new Set());
    obrasPorNome.get(nome).add(id);
  }
  const obraAtual=String(campoObra?.value||"");
  const usuarioAtualFiltro=String(campoUsuario?.value||"");
  const nomesDisponiveis=obraAtual?(nomesPorObra.get(obraAtual)||new Set()):nomes;
  // Obra tem prioridade: se o cadastrador anterior não existir nela, limpa só esse filtro.
  const autor=nomesDisponiveis.has(usuarioAtualFiltro)?usuarioAtualFiltro:"";
  const listaNomes=[...nomesDisponiveis].sort((a,b)=>a.localeCompare(b,"pt-BR",{sensitivity:"base"}));
  bdrAplicarOpcoesFiltroPatrimonio(campoUsuario,[["","Todos os cadastradores"],...listaNomes.map(n=>[n,n])],autor);
  // Sem obra específica, o cadastrador limita as obras em que ele tem patrimônio.
  // Se há obra selecionada, mantém as outras opções compatíveis com o cadastrador.
  const idsAutor=autor?obrasPorNome.get(autor):null;
  const opcoesObras=(obras||[]).filter(o=>!idsAutor||idsAutor.has(String(o.id))).map(o=>[String(o.id),String(o.codigo_obra||"-")+" - "+String(o.nome||"-")]);
  if(campoObra&&!campoObra.disabled){
    bdrAplicarOpcoesFiltroPatrimonio(campoObra,[["","Todas as obras/setores"],...opcoesObras],obraAtual);
  }
  window.atlasSincronizarCombosPatrimonio?.();
  return usuario;
}

let bdrBuscaPatrimonioTimer=null;
function bdrAgendarBuscaPatrimonio(){
  if(atlasPatPaginaOnline)atlasPatCancelarConsulta();
  clearTimeout(bdrBuscaPatrimonioTimer);
  bdrBuscaPatrimonioTimer=setTimeout(()=>{
    bdrBuscaPatrimonioTimer=null;
    bdrResetPaginaPatrimonio();
    renderizarPatrimonios();
  },100);
}

function bdrPatrimonioFiltroChave(){
  return [
    valor("busca"),
    valor("filtroObra"),
    valor("filtroStatus"),
    valor("filtroTipo"),
    valor("filtroUsuario"),
    document.getElementById("filtroAntigo")?.getAttribute("aria-pressed") === "true" ? "ANTIGO" : "",
    atlasMostrarInativos ? "INATIVOS" : "ATIVOS"
  ].join("||");
}

function bdrPatrimonioPaginaAnterior(){
  if(bdrPatrimonioPaginaAtual > 1){
    bdrPatrimonioPaginaAtual--;
    renderizarPatrimonios();
  }
}

function bdrPatrimonioProximaPagina(totalPaginas){
  if(bdrPatrimonioPaginaAtual < Number(totalPaginas || 1)){
    bdrPatrimonioPaginaAtual++;
    renderizarPatrimonios();
  }
}

function renderizarPatrimonios(){
  clearTimeout(bdrBuscaPatrimonioTimer);bdrBuscaPatrimonioTimer=null;
  if(atlasPatPaginaOnline){
    if(patrimonioOffline())return atlasPatCarregarOffline();
    return atlasPatConsultarPagina();
  }
  return renderizarListaPatrimonios();
}
function renderizarListaPatrimonios(resultado=null){
  const lista=document.getElementById("lista");if(!lista)return;
  const usuarioFiltro=resultado?usuarioAtual():bdrSincronizarFiltrosObraCadastrador();
  const buscaOriginal = valor("busca");
  const busca = normalizarBuscaPatrimonio(buscaOriginal);
  const filtroStatus = valor("filtroStatus");
  const filtroTipo = valor("filtroTipo");
  const filtroObra = valor("filtroObra");
  const filtroUsuario = valor("filtroUsuario");
  const filtroAntigo = document.getElementById("filtroAntigo")?.getAttribute("aria-pressed") === "true";

  const chaveFiltro = bdrPatrimonioFiltroChave();
  if(chaveFiltro !== bdrPatrimonioUltimaChaveFiltro){
    bdrPatrimonioPaginaAtual = 1;
    bdrPatrimonioUltimaChaveFiltro = chaveFiltro;
  }

  const correspondencias = new Map();
  const filtrados = resultado?resultado.itens:patrimonios.filter(p => {
    if(!(atlasPatPodeVer(p) && bdrPatrimonioAtivoNoFiltro(p) &&
      (!filtroObra || String(p.obra_id || "") === String(filtroObra)) &&
      (!filtroStatus || (p.__atlas_rp_status||p.status) === filtroStatus || (filtroStatus==="RESERVADO" && p.status==="RESERVADO")) &&
      (!filtroTipo || p.tipo_item === filtroTipo) &&
      (!filtroUsuario || bdrNomeCadastradorPatrimonio(p.usuario_cadastro,usuarioFiltro) === filtroUsuario) &&
      (!filtroAntigo || String(p.codigo_antigo || "").trim() !== "")))return false;
    if(!busca)return true;
    const relevancia=bdrRelevanciaBuscaPatrimonio(p,buscaOriginal);
    if(!relevancia)return false;
    correspondencias.set(p,relevancia);
    return true;
  });

  // Listagem padrão: data de cadastro mais recente primeiro, em todas as obras.
  // Nunca usar sequencial/código PAT como indicador de quando foi cadastrado.
  // Caso a data não exista, usa created_at; em empates, o maior ID vem primeiro.
  const datas=new Map(filtrados.map(p=>[p,Date.parse(String(p.data_cadastro||p.created_at||"").replace(" ","T"))||0]));
  const maisRecentesPrimeiro = (a,b)=>
    datas.get(b)-datas.get(a)||(Number(b.id)||0)-(Number(a.id)||0);

  if(resultado){
    for(const p of filtrados)if(p.__atlas_busca_rotulo)correspondencias.set(p,{rotulo:p.__atlas_busca_rotulo});
  }else if(busca){
    // Em pesquisas, preservar a relevância já calculada e desempatar pela data.
    filtrados.sort((a,b)=>
      (correspondencias.get(b)?.pontos||0) - (correspondencias.get(a)?.pontos||0) ||
      maisRecentesPrimeiro(a,b)
    );
  }else{
    filtrados.sort(maisRecentesPrimeiro);
  }

  window.AtlasStatusLote?.definirFiltrados(filtrados);
  const total = resultado?Number(resultado.total):filtrados.length;
  const porPagina = bdrPatrimonioPorPagina;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  if(bdrPatrimonioPaginaAtual > totalPaginas) bdrPatrimonioPaginaAtual = totalPaginas;

  const inicio = (bdrPatrimonioPaginaAtual - 1) * porPagina;
  const fim = Math.min(inicio + porPagina, total);
  const pagina = resultado?filtrados:filtrados.slice(inicio, fim);

  if(total === 0){
    lista.inert=false;lista.removeAttribute("aria-busy");
    lista.innerHTML = `
      <p>Nenhum patrimônio encontrado.</p>
      ${buscaOriginal ? `<p style="color:#6b7280;font-size:12px;">Busca feita por: <b>${atlasEscaparHtml(buscaOriginal)}</b></p>` : ""}
    `;
    bdrAtualizarContadorEtiquetas();
    return;
  }

  let htmlLista = `
    <div class="lista-header">
      <div class="bdr-check-etiqueta"><input type="checkbox" aria-label="Selecionar todos os patrimônios filtrados" title="Selecionar todos os patrimônios filtrados, incluindo outras páginas" onchange="bdrSelecionarPaginaEtiquetas(this.checked)"></div>
      <div>Código</div>
      <div>Patrimônio</div>
      <div>Obra / Setor</div>
      <div>Tipo</div>
      <div>Valor</div>
      <div>Status</div>
    </div>
  `;

  pagina.forEach(p => {

    const statusExibido=p.__atlas_rp_status||p.status||"SEM STATUS";
    const rotuloStatus=({"ESTOQUE":"ESTOQUE","EM_USO":"EM USO","ANALISE_FISCAL":"ANÁLISE FISCAL","AGUARDANDO_NFE":"AGUARDANDO NF-E","AGUARDANDO_EXPEDICAO":"LIBERADO","EM_TRANSITO":"EM TRÂNSITO","MANUTENCAO":"MANUTENÇÃO","BAIXADO":"BAIXADO","RESERVADO":"RESERVADO"})[statusExibido]||String(statusExibido).replace(/_/g," ").toUpperCase();
    // Mesmo padrão de tipografia e cores em desktop e celular.
    const etapaCor=({"ESTOQUE":"#15803d","EM_USO":"#2563eb","ANALISE_FISCAL":"#b45309","AGUARDANDO_NFE":"#a21caf","AGUARDANDO_EXPEDICAO":"#be185d","EM_TRANSITO":"#c2410c","MANUTENCAO":"#927000","BAIXADO":"#dc2626","RESERVADO":"#64748b"})[statusExibido];
    const etapaEstilo=etapaCor?' style="display:inline-flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;visibility:visible!important;opacity:1!important;font-family:inherit!important;font-size:9px!important;font-weight:700!important;line-height:1.15!important;letter-spacing:0!important;text-transform:uppercase!important;min-height:20px!important;height:auto!important;padding:4px 5px!important;border:1px solid transparent!important;border-radius:999px!important;white-space:nowrap!important;text-align:center!important;box-shadow:none!important;color:#fff!important;background:'+etapaCor+'!important;"':'';
    const statusClasse = String(statusExibido)
      .replaceAll(" ", "-")
      .replaceAll("_", "-")
      .replaceAll("Ç", "C")
      .replaceAll("Ã", "A");

    const correspondencia = busca ? correspondencias.get(p) : null;
    const encontradoPor = correspondencia?.rotulo && correspondencia.rotulo !== "Nome"
      ? `Encontrado por: ${atlasEscaparHtml(correspondencia.rotulo)}` : "";

    const infoExtra = [
      p.placa ? "Placa: " + p.placa : "",
      p.renavam ? "RENAVAM: " + p.renavam : "",
      p.chassi ? "Chassi: " + p.chassi : "",
      p.numero_serie ? "Série: " + p.numero_serie : "",
      p.ano_modelo ? "Ano mod: " + p.ano_modelo : "",
      encontradoPor
    ].filter(Boolean).join(" | ");

    htmlLista += `
      <div class="linha-patrimonio" onclick="bdrCliqueLinhaPatrimonio(event,'${p.id}','${p.codigo_qr || ''}')">

        <div class="bdr-check-etiqueta" onclick="event.stopPropagation()">
          <input type="checkbox" class="bdr-etiqueta-check" data-codigo="${p.codigo_qr || ''}" ${bdrEtiquetasSelecionadas.has(String(p.codigo_qr || '')) ? 'checked' : ''} onchange="bdrAlternarSelecaoEtiqueta(this.dataset.codigo,this.checked)" aria-label="Selecionar etiqueta ${p.codigo_qr || ''}">
        </div>

        <div class="pat-codigo" title="${p.codigo_qr || "-"}">
          ${p.codigo_qr || "-"} ${p.__offline_pendente ? '<span class="bdr-pendente-offline">OFFLINE</span>' : ''}
        </div>

        <div class="pat-nome" title="${p.nome_bem || "-"} ${infoExtra}">
          ${p.nome_bem || "-"}
          ${infoExtra ? `<br><small style="color:#6b7280;font-weight:700;">${infoExtra}</small>` : ""}
        </div>

        <div class="pat-local" title="${p.__atlas_remessa ? ((p.__atlas_remessa.obra_origem_nome || atlasNomeObraPatrimonio(p)) + " → " + (p.__atlas_remessa.obra_destino_nome || "Destino")) : atlasEscaparHtml(atlasNomeObraPatrimonio(p))}">
          ${p.__atlas_remessa ? `<strong>${atlasEscaparHtml(p.__atlas_remessa.obra_origem_nome || atlasNomeObraPatrimonio(p))}</strong> <b class="atlas-rota-seta">→</b> <strong>${atlasEscaparHtml(p.__atlas_remessa.obra_destino_nome || "Destino")}</strong>` : atlasEscaparHtml(atlasNomeObraPatrimonio(p))}
        </div>

        <div class="pat-tipo">
          ${p.tipo_item || "-"}
        </div>

        <div class="pat-valor">
          ${formatarMoeda(p.valor_bem)}
        </div>

        <div class="pat-status status-${statusClasse}"${etapaEstilo}>
          ${atlasEscaparHtml(rotuloStatus)}
        </div>

      </div>
    `;
  });

  htmlLista += `
    <div class="bdr-paginacao">
      <button type="button" onclick="bdrPatrimonioPaginaAnterior()" ${bdrPatrimonioPaginaAtual <= 1 ? "disabled" : ""}>◀ Anterior</button>
      <span class="pagina-info">Página ${bdrPatrimonioPaginaAtual} de ${totalPaginas}${resultado?` · ${total.toLocaleString("pt-BR")} registros`:""}</span>
      <button type="button" onclick="bdrPatrimonioProximaPagina(${totalPaginas})" ${bdrPatrimonioPaginaAtual >= totalPaginas ? "disabled" : ""}>Próxima ▶</button>
    </div>
  `;
  lista.inert=false;lista.removeAttribute("aria-busy");
  lista.innerHTML=htmlLista;
  void window.AtlasGaleria?.anteciparCapas(pagina.map(p=>p.id));
  bdrAtualizarContadorEtiquetas();
}

function bdrCliqueLinhaPatrimonio(event,id,codigo){
  if(document.body.classList.contains("bdr-modo-selecao-etiquetas")){
    if(event?.target?.closest?.("input,button,a,select,label")) return;

    const chave = String(codigo || "");
    if(!chave) return;

    const check = [...document.querySelectorAll(".bdr-etiqueta-check")]
      .find(el => String(el.dataset.codigo || "") === chave);
    const marcar = check ? !check.checked : !bdrEtiquetasSelecionadas.has(chave);

    if(check) check.checked = marcar;
    bdrAlternarSelecaoEtiqueta(chave, marcar);
    return;
  }

  abrirModal(id);
}


function bdrAlternarSelecaoEtiqueta(codigo, marcado){
  if(bdrSelecaoGlobalEmCurso){document.querySelectorAll(".bdr-etiqueta-check").forEach(c=>c.checked=bdrEtiquetasSelecionadas.has(String(c.dataset.codigo||"").trim()));return;}
  codigo = String(codigo || "").trim();
  if(!codigo) return;
  if(marcado) bdrEtiquetasSelecionadas.add(codigo); else bdrEtiquetasSelecionadas.delete(codigo);
  bdrAtualizarContadorEtiquetas();
}

// A paginação é exclusivamente visual. A seleção global usa a mesma RPC,
 // os mesmos filtros e o mesmo escopo autorizado da listagem.
async function atlasPatTodosFiltrados(vigente){
  if(patrimonioOffline()||!atlasPatPaginaOnline||atlasPatAcessoNegado)throw Error("Conecte-se e atualize a listagem para selecionar todas as páginas.");
  const params=atlasPatParametros(),escopo=atlasPatChaveEscopo(),sessao=atlasPatSessao,filtro=bdrPatrimonioFiltroChave();
  if(!escopo)throw Error("Sem acesso à listagem.");
  const atual=()=>vigente()&&escopo===atlasPatChaveEscopo()&&sessao===atlasPatSessao&&filtro===bdrPatrimonioFiltroChave()&&!atlasPatAcessoNegado&&!patrimonioOffline();
  if(!atual())throw Error("Filtros ou sessão alterados. Selecione novamente.");
  // Página -1 usa a seleção integral em formato compacto. Página zero
  // continua disponível para as versões anteriores do Atlas.
  const {data,error}=await db().rpc("atlas_patrimonio_pagina",{...params,p_pagina:-1});
  if(error)throw error;
  if(!atual())throw Error("Filtros ou sessão alterados. Selecione novamente.");
  if(!data||data.formato!=="colunas_v1"||!Array.isArray(data.colunas)||!Array.isArray(data.linhas)||!Number.isSafeInteger(Number(data.total))||Number(data.total)<0)throw Error("Resposta de seleção inválida. Atualize o Atlas.");
  const colunas=data.colunas;
  if(colunas.some(c=>typeof c!=="string"||!/^[_a-z][_a-z0-9]*$/.test(c)||["__proto__","prototype","constructor"].includes(c))||new Set(colunas).size!==colunas.length||!["id","codigo_qr","obra_id","status","ativo"].every(c=>colunas.includes(c)))throw Error("Formato de seleção inválido.");
  const total=Number(data.total),registros=data.linhas.map(linha=>{
    if(!Array.isArray(linha)||linha.length!==colunas.length)throw Error("Registro incompleto.");
    const p=Object.fromEntries(colunas.map((c,i)=>[c,linha[i]]));
    if(!atlasPatPodeVer(p))throw Error("Registro fora do acesso atual.");
    return p;
  });
  if(total>10000)throw Error("Mais de 10.000 resultados. Refine os filtros para selecionar um lote seguro.");
  const ids=new Set(registros.map(p=>String(p.id||""))),codigos=new Set(registros.map(p=>String(p.codigo_qr||"").trim()));
  if(registros.length!==total||ids.size!==total||codigos.size!==total||ids.has("")||codigos.has(""))throw Error("Não foi possível confirmar todos os registros. Atualize a lista e tente novamente.");
  return registros;
}
function bdrCancelarSelecaoGlobal(){
  bdrSelecaoGlobalEmCurso=null;
  bdrSelecaoGlobalFiltro=null;
}
async function bdrSelecionarPaginaEtiquetas(marcado){
  if(bdrSelecaoGlobalEmCurso)return;
  if(!marcado){
    bdrCancelarSelecaoGlobal();
    bdrEtiquetasSelecionadas.clear();
    document.querySelectorAll(".bdr-etiqueta-check").forEach(c=>c.checked=false);
    bdrAtualizarContadorEtiquetas();
    return;
  }
  if(!bdrModoSelecaoEtiquetas)return;
  const tarefa={},filtro=bdrPatrimonioFiltroChave();
  bdrSelecaoGlobalEmCurso=tarefa;
  bdrAtualizarContadorEtiquetas();
  try{
    const registros=await atlasPatTodosFiltrados(()=>bdrSelecaoGlobalEmCurso===tarefa&&bdrModoSelecaoEtiquetas);
    if(bdrSelecaoGlobalEmCurso!==tarefa)return;
    atlasPatMesclarMemoria(registros);
    // O checkbox global representa exatamente os filtros atuais, não uma
    // mistura silenciosa com patrimônios de pesquisas anteriores.
    bdrEtiquetasSelecionadas.clear();
    registros.forEach(p=>bdrEtiquetasSelecionadas.add(String(p.codigo_qr).trim()));
    bdrSelecaoGlobalFiltro={chave:filtro,codigos:new Set(bdrEtiquetasSelecionadas)};
    document.querySelectorAll(".bdr-etiqueta-check").forEach(c=>c.checked=bdrEtiquetasSelecionadas.has(String(c.dataset.codigo||"").trim()));
  }catch(e){
    if(bdrSelecaoGlobalEmCurso===tarefa)atlasAvisoPatrimonio("Seleção de patrimônios",e?.message||"Não foi possível carregar todos os registros. Nenhuma seleção parcial foi aplicada.","info");
  }finally{
    if(bdrSelecaoGlobalEmCurso===tarefa){bdrSelecaoGlobalEmCurso=null;bdrAtualizarContadorEtiquetas();}
  }
}

// A selecao visual pode ser restaurada pelo navegador apos atualizar a lista.
// Reconciliar somente itens da pagina atual; preserva os selecionados de outras paginas.
function bdrSincronizarSelecaoVisivel(){
  if(!bdrModoSelecaoEtiquetas) return;
  document.querySelectorAll(".bdr-etiqueta-check").forEach(check => {
    const codigo=String(check.dataset.codigo || "").trim();
    if(!codigo) return;
    if(check.checked) bdrEtiquetasSelecionadas.add(codigo);
    else bdrEtiquetasSelecionadas.delete(codigo);
  });
}

function bdrAtualizarContadorEtiquetas(){
  bdrSincronizarSelecaoVisivel();
  const carregando=Boolean(bdrSelecaoGlobalEmCurso);
  const cabecalho=document.querySelector(".lista-header .bdr-check-etiqueta input");
  const visiveis=[...document.querySelectorAll(".bdr-etiqueta-check")];
  visiveis.forEach(c=>c.disabled=carregando);
  if(cabecalho){
    cabecalho.disabled=carregando;
    const globalAtual=bdrSelecaoGlobalFiltro?.chave===bdrPatrimonioFiltroChave()?bdrSelecaoGlobalFiltro:null;
    const marcados=globalAtual?[...globalAtual.codigos].filter(c=>bdrEtiquetasSelecionadas.has(c)).length:visiveis.filter(c=>c.checked).length;
    const total=globalAtual?globalAtual.codigos.size:visiveis.length;
    cabecalho.checked=Boolean(globalAtual&&total>0&&marcados===total);
    cabecalho.indeterminate=!cabecalho.checked&&marcados>0;
    cabecalho.setAttribute("aria-busy",String(carregando));
  }
  const quantidade = bdrEtiquetasSelecionadas.size;
  const el = document.getElementById("bdrQtdEtiquetasSelecionadas");
  const ajuda = document.getElementById("bdrLoteAjuda");
  const btnSelecionar = document.getElementById("bdrBotaoSelecaoPatrimonio");
  const btnEtiquetas = document.getElementById("bdrBotaoAcaoEtiquetas");
  const btnRemessa = document.getElementById("bdrBotaoAcaoRemessa");
  const btnManutencao = document.getElementById("bdrBotaoAcaoManutencao");

  if(el) el.textContent = `${quantidade} patrimônio(s) selecionado(s)`;
  if(ajuda) ajuda.textContent = bdrModoSelecaoEtiquetas
    ? "Selecione os patrimônios na lista e depois escolha a ação."
    : "Imprima etiquetas, transfira ou envie patrimônios para manutenção.";

  if(btnSelecionar) btnSelecionar.style.display = bdrModoSelecaoEtiquetas ? "none" : "inline-flex";
  [btnEtiquetas,btnRemessa,btnManutencao].forEach(btn=>{
    if(!btn) return;
    btn.style.display = bdrModoSelecaoEtiquetas ? "inline-flex" : "none";
    btn.disabled = carregando || quantidade === 0;
  });
  if(btnEtiquetas) btnEtiquetas.textContent = quantidade ? `🏷 Etiquetas (${quantidade})` : "🏷 Etiquetas";
  if(btnRemessa) btnRemessa.textContent = quantidade ? `↔ Transferência (${quantidade})` : "↔ Transferência";
  if(btnManutencao) btnManutencao.textContent = quantidade ? `🔧 Manutenção (${quantidade})` : "🔧 Manutenção";
  window.AtlasStatusLote?.atualizarBotoes();
  if(carregando&&ajuda)ajuda.textContent="Carregando todos os patrimônios filtrados…";
}
function bdrEntrarModoSelecaoPatrimonios(){
  // Entrar no modo de seleção é uma ação normal: não exibe aviso.
  // A regra de mesma obra só é validada quando Transferência/Manutenção for executada.
  bdrEntrarModoSelecaoEtiquetas();
}

function bdrPatrimoniosSelecionadosAtuais(){
  if(bdrSelecaoGlobalEmCurso)return [];
  bdrSincronizarSelecaoVisivel();
  const codigos = new Set(Array.from(bdrEtiquetasSelecionadas).map(v=>String(v)));
  return patrimonios.filter(p=>atlasPatPodeVer(p)&&codigos.has(String(p.codigo_qr || "")));
}

function bdrAgruparSelecaoTransferencia(itens){
  const grupos=new Map();
  for(const p of itens){
    const id=String(p.obra_id ?? "").trim();
    if(!grupos.has(id)) grupos.set(id,[]);
    grupos.get(id).push(p);
  }
  return grupos;
}

function bdrRevisarSelecaoTransferencia(grupos){
  const anterior=document.getElementById("bdrRevisaoTransferencia");
  if(anterior){ if(anterior.open) anterior.close(); anterior.remove(); }
  const dialog=document.createElement("dialog");
  dialog.id="bdrRevisaoTransferencia";
  dialog.setAttribute("aria-labelledby","bdrRevisaoTransferenciaTitulo");
  const vermelho="var(--bdr-red,#a4161a)";
  const suave="#fff1f2";
  Object.assign(dialog.style,{width:"min(580px, calc(100% - 24px))",maxHeight:"85vh",boxSizing:"border-box",border:"1px solid #e2e8f0",borderLeft:"5px solid "+vermelho,borderRadius:"12px",padding:"18px",background:"var(--bdr-card,#fff)",color:"var(--bdr-text,#111827)",boxShadow:"0 16px 48px rgba(15,23,42,.22)",overflow:"auto",fontFamily:"Arial,sans-serif",textAlign:"left"});
  const criar=(tag,txt,estilo={})=>{
    const el=document.createElement(tag);
    el.textContent=txt;
    Object.assign(el.style,estilo);
    return el;
  };
  const icone=(classe,estilo={})=>{
    const el=criar("i","",estilo);
    el.className="fa-solid "+classe;
    el.setAttribute("aria-hidden","true");
    return el;
  };
  const topo=criar("div","",{display:"flex",alignItems:"center",gap:"10px",margin:"0 0 10px"});
  const aviso=criar("span","",{display:"inline-flex",alignItems:"center",justifyContent:"center",width:"34px",height:"34px",flex:"0 0 34px",borderRadius:"8px",background:suave,color:vermelho,fontSize:"18px"});
  aviso.append(icone("fa-triangle-exclamation"));
  const titulo=criar("h2","Revisar transferência",{fontSize:"17px",fontWeight:"800",lineHeight:"1.3",margin:"0",flex:"1",minWidth:"0",color:"var(--bdr-dark,#0f2238)"});
  titulo.id="bdrRevisaoTransferenciaTitulo";
  const fechar=criar("button","",{display:"inline-flex",alignItems:"center",justifyContent:"center",width:"30px",minWidth:"30px",maxWidth:"30px",height:"30px",minHeight:"30px",flex:"0 0 30px",margin:"0",padding:"0",border:"0",borderRadius:"7px",background:vermelho,color:"#fff",fontSize:"16px",lineHeight:"1",cursor:"pointer",boxShadow:"none"});
  fechar.type="button";
  fechar.setAttribute("aria-label","Fechar revisão de transferência");
  fechar.title="Fechar";
  fechar.append(icone("fa-xmark"));
  fechar.addEventListener("click",()=>dialog.close());
  topo.append(aviso,titulo,fechar);
  dialog.append(topo,criar("p",grupos.has("")?"Há patrimônios sem obra de origem ou de obras diferentes.":"Os patrimônios selecionados pertencem a obras diferentes.",{margin:"0 0 12px",fontSize:"14px",lineHeight:"1.45",color:"#475569"}));
  const total=[...grupos.values()].reduce((s,lista)=>s+lista.length,0);
  const resumo=criar("div",total+" patrimônio(s) • "+grupos.size+(grupos.has("")?" grupo(s)":" obra(s)"),{display:"inline-flex",alignItems:"center",borderRadius:"6px",background:suave,color:vermelho,fontSize:"13px",fontWeight:"800",padding:"6px 9px",margin:"0 0 12px",lineHeight:"1.4"});
  dialog.append(resumo);
  const lista=criar("div","",{border:"1px solid #e2e8f0",borderRadius:"9px",overflow:"hidden",background:"#fff"});
  let indice=0;
  for(const [id,itens] of grupos){
    const obra=(obras||[]).find(o=>String(o.id)===id);
    const nome=id?(obra?atlasTextoObra(obra):"Obra ID "+id):"Sem obra de origem";
    const linha=criar("div","",{display:"flex",flexWrap:"wrap",alignItems:"center",gap:"10px",padding:"10px",borderTop:indice++?"1px solid #e2e8f0":"0"});
    const marca=criar("span","",{display:"inline-flex",alignItems:"center",justifyContent:"center",width:"32px",height:"32px",flex:"0 0 32px",borderRadius:"7px",background:suave,color:vermelho,fontSize:"15px"});
    marca.append(icone("fa-warehouse"));
    const info=criar("div","",{flex:"1 1 150px",minWidth:"0",overflowWrap:"anywhere"});
    info.append(criar("strong",nome,{display:"block",fontSize:"13px",lineHeight:"1.4",color:"var(--bdr-dark,#0f2238)"}),criar("span",itens.length+(itens.length===1?" patrimônio":" patrimônios"),{display:"block",fontSize:"12px",color:"#64748b",marginTop:"3px"}));
    linha.append(marca,info);
    if(id){
      const botao=criar("button","",{display:"inline-flex",alignItems:"center",justifyContent:"center",gap:"6px",width:"auto",minWidth:"0",maxWidth:"100%",minHeight:"36px",height:"auto",margin:"0 0 0 auto",border:"1px solid transparent",borderRadius:"6px",padding:"5px 8px",background:"transparent",color:vermelho,fontSize:"13px",fontWeight:"700",lineHeight:"1.3",whiteSpace:"nowrap",cursor:"pointer",boxShadow:"none"});
      botao.type="button";
      botao.append(icone("fa-square-check"),criar("span","Manter obra"));
      botao.setAttribute("aria-label","Manter obra "+nome+" na seleção");
      botao.addEventListener("mouseenter",()=>{botao.style.background=suave;});
      botao.addEventListener("mouseleave",()=>{botao.style.background="transparent";});
      botao.addEventListener("click",()=>{
        const manter=new Set(itens.map(p=>String(p.codigo_qr||"").trim()));
        bdrSincronizarSelecaoTransferencia();
        for(const codigo of [...bdrEtiquetasSelecionadas]){
          if(!manter.has(String(codigo))) bdrEtiquetasSelecionadas.delete(codigo);
        }
        document.querySelectorAll(".bdr-etiqueta-check").forEach(check=>{check.checked=bdrEtiquetasSelecionadas.has(String(check.dataset.codigo||"").trim());});
        const cabecalho=document.querySelector(".lista-header .bdr-check-etiqueta input");
        if(cabecalho){cabecalho.checked=false;cabecalho.indeterminate=false;}
        const filtro=document.getElementById("filtroObra");
        if(filtro&&[...filtro.options].some(op=>op.value===id)) filtro.value=id;
        dialog.close();
        bdrResetPaginaPatrimonio();
        bdrAtualizarContadorEtiquetas();
        renderizarPatrimonios();
        atlasAvisoPatrimonio("Transferência patrimonial","Seleção revisada. Confira os itens e clique novamente em Transferência.","info");
      });
      linha.append(botao);
    }else{
      linha.append(criar("span","Não transferível",{fontSize:"12px",color:"#92400e",marginLeft:"auto"}));
    }
    lista.append(linha);
  }
  dialog.append(lista,criar("p","Escolha a obra que deseja manter na seleção. As demais serão desmarcadas.",{fontSize:"13px",lineHeight:"1.45",color:"#64748b",margin:"12px 0 0"}));
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  document.body.append(dialog);
  if(typeof dialog.showModal==="function") dialog.showModal();
  else {
    dialog.remove();
    alert("Revise a seleção por obra:\n"+[...grupos].map(([id,itens])=>{const obra=(obras||[]).find(o=>String(o.id)===id);return (obra?atlasTextoObra(obra):id?"Obra ID "+id:"Sem obra")+" — "+itens.length+" patrimônio(s)";}).join("\n"));
  }
}

function bdrSincronizarSelecaoTransferencia(){
  if(typeof bdrSincronizarSelecaoVisivel==="function") bdrSincronizarSelecaoVisivel();
}

async function bdrEnviarSelecionadosRemessa(){
  if(!usuarioTemPermissao("PATRIMONIO_MOVIMENTAR")){
    atlasAvisoPatrimonio("Transferência patrimonial","Você não tem permissão para transferir patrimônios.","info");
    return;
  }
  const itens=bdrPatrimoniosSelecionadosAtuais();
  if(!itens.length&&!bdrEtiquetasSelecionadas.size){ atlasAvisoPatrimonio("Atlas Patrimônio","Selecione pelo menos um patrimônio.","info"); return; }
  const codigos=new Set(itens.map(p=>String(p.codigo_qr||"").trim()));
  if(itens.length!==bdrEtiquetasSelecionadas.size||codigos.size!==itens.length||[...bdrEtiquetasSelecionadas].some(c=>!codigos.has(String(c)))){
    atlasAvisoPatrimonio("Transferência patrimonial","Há itens selecionados indisponíveis ou fora do acesso atual. Cancele a seleção e selecione novamente para não transferir um lote incompleto.","info");
    return;
  }
  const grupos=bdrAgruparSelecaoTransferencia(itens);
  if(grupos.size!==1||grupos.has("")){ bdrRevisarSelecaoTransferencia(grupos); return; }
  if(!window.AtlasPatrimonioRemessas?.abrirComPatrimonios){ alert("Transferência patrimonial não está disponível."); return; }
  await window.AtlasPatrimonioRemessas.abrirComPatrimonios(itens.map(p=>p.id));
}

let bdrManutencaoCarregando=null;
async function bdrCarregarManutencaoPatrimonio(){
  if(window.AtlasManutencao?.abrirPatrimoniosSelecionados)return;
  if(bdrManutencaoCarregando)return bdrManutencaoCarregando;
  bdrManutencaoCarregando=(async()=>{
    const carregar=(url,css=false)=>new Promise((resolve,reject)=>{
      const el=document.createElement(css?"link":"script");
      if(css){el.rel="stylesheet";el.href=url;}else el.src=url;
      el.onload=()=>resolve();el.onerror=()=>{el.remove();reject(new Error("Não foi possível carregar a manutenção."));};
      document.head.appendChild(el);
    });
    if(!document.querySelector('link[href*="atlasManutencao.css"]'))await carregar("./CSS/atlasManutencao.css",true);
    if(!window.AtlasWorkflowManutencao)await carregar("./JS/atlasWorkflowManutencao.js?v=20261110-escopo-obra01");
    if(!window.AtlasManutencao?.abrirPatrimoniosSelecionados)await carregar("./JS/atlasManutencao.js?v=20261204-multiobra");
  })().finally(()=>{bdrManutencaoCarregando=null;});
  return bdrManutencaoCarregando;
}
async function bdrEnviarSelecionadosManutencao(){
  if(!usuarioTemPermissao("MANUTENCAO_CRIAR"))return atlasAvisoPatrimonio("Manutenção patrimonial","Você não tem permissão para criar manutenção.","info");
  const itens=bdrPatrimoniosSelecionadosAtuais();
  if(!itens.length||itens.length!==bdrEtiquetasSelecionadas.size)return atlasAvisoPatrimonio("Manutenção patrimonial","Seleção incompleta. Confira os patrimônios selecionados.","info");
  if(itens.some(p=>!p.obra_id||p.ativo!==true||!["ESTOQUE","EM_USO","MANUTENCAO"].includes(p.status)||p.__offline_pendente||p.__atlas_remessa))return atlasAvisoPatrimonio("Manutenção patrimonial","Selecione apenas patrimônios ativos, sem remessa ou sincronização pendente.","info");
  try{
    await bdrCarregarManutencaoPatrimonio();
    await window.AtlasManutencao.abrirPatrimoniosSelecionados(itens.map(p=>p.id));
  }catch(e){atlasAvisoPatrimonio("Manutenção patrimonial",e?.message||"Não foi possível abrir a manutenção.","info");}
}

function bdrEntrarModoSelecaoEtiquetas(){
  bdrModoSelecaoEtiquetas = true;
  document.body.classList.add("bdr-modo-selecao-etiquetas");
  bdrAtualizarContadorEtiquetas();
}

function bdrCancelarSelecaoEtiquetas(){
  bdrCancelarSelecaoGlobal();
  bdrEtiquetasSelecionadas.clear();
  document.querySelectorAll(".bdr-etiqueta-check").forEach(c => c.checked=false);
  const checkPagina = document.querySelector('.lista-header .bdr-check-etiqueta input');
  if(checkPagina) checkPagina.checked = false;
  bdrModoSelecaoEtiquetas = false;
  document.body.classList.remove("bdr-modo-selecao-etiquetas");
  bdrAtualizarContadorEtiquetas();
}

function bdrLimparSelecaoEtiquetas(){
  bdrCancelarSelecaoGlobal();
  bdrEtiquetasSelecionadas.clear();
  document.querySelectorAll(".bdr-etiqueta-check").forEach(c => c.checked=false);
  bdrAtualizarContadorEtiquetas();
}

function bdrAcaoPrincipalEtiquetas(){
  if(!bdrModoSelecaoEtiquetas){
    bdrEntrarModoSelecaoEtiquetas();
    return;
  }
  bdrImprimirEtiquetasSelecionadas();
}

function bdrImprimirEtiquetasSelecionadas(){
  bdrSincronizarSelecaoVisivel();
  if(!usuarioTemPermissao("PATRIMONIO_IMPRIMIR")){
    alert("Você não tem permissão para imprimir etiquetas.");
    return;
  }

  const codigos = Array.from(bdrEtiquetasSelecionadas);
  if(!codigos.length){
    alert("Selecione pelo menos um patrimônio na lista.");
    return;
  }

  if(!window.AtlasEtiquetasLote){
    alert("O módulo de impressão em lote não foi carregado.");
    return;
  }

  window.AtlasEtiquetasLote.abrir(codigos);
}

function bdrLabelTipo(tipo, tipoOutro=""){
  const mapa = {
    ELETRONICO:"Eletrônico",
    ELETRODOMESTICO:"Eletrodoméstico",
    VEICULO:"Veículo",
    FERRAMENTA:"Ferramenta",
    MAQUINA:"Máquina",
    MOBILIARIO:"Mobiliário",
    INFORMATICA:"Informática",
    EQUIPAMENTO:"Equipamento",
    MATERIAL_APOIO:"Material de apoio",
    OUTRO:"Outro"
  };
  const base = mapa[String(tipo || "").toUpperCase()] || tipo || "-";
  return tipoOutro ? `${base} - ${tipoOutro}` : base;
}

function bdrLabelEstado(estado){
  const v = String(estado || "").toUpperCase().trim();

  const mapa = {
    "1":"Ótimo",
    "2":"Bom",
    "3":"Regular",
    "4":"Ruim",
    "5":"Ruim",
    "NOVO":"Ótimo",
    "OTIMO":"Ótimo",
    "ÓTIMO":"Ótimo",
    "BOM":"Bom",
    "REGULAR":"Regular",
    "RUIM":"Ruim",
    "INSERVIVEL":"Ruim",
    "INSERVÍVEL":"Ruim"
  };

  return mapa[v] || (estado ? String(estado) : "-");
}

function bdrTemValor(v){
  const txt = String(v ?? "").trim();
  if(!txt) return false;
  return !["-", "NULL", "null", "undefined"].includes(txt);
}

function bdrLinhaInfo(label, valor){
  if(!bdrTemValor(valor)) return "";
  return `<strong>${label}:</strong> ${valor}<br>`;
}

function bdrLinhasTipoPatrimonio(p){
  const tipo = String(p.tipo_item || "").toUpperCase();
  let html = "";

  html += bdrLinhaInfo("Marca", p.marca);
  html += bdrLinhaInfo("Modelo", p.modelo);

  if(tipo === "VEICULO"){
    html += bdrLinhaInfo("Placa", p.placa);
    html += bdrLinhaInfo("RENAVAM", p.renavam);
    html += bdrLinhaInfo("Chassi", p.chassi);
    html += bdrLinhaInfo("Cor", p.cor);
    html += bdrLinhaInfo("Combustível", p.combustivel);
    html += bdrLinhaInfo("Ano fabricação", p.ano_fabricacao);
    html += bdrLinhaInfo("Ano modelo", p.ano_modelo);
    html += bdrLinhaInfo("KM/Horímetro", p.horimetro || p.quilometragem);
    return html;
  }

  if(tipo === "MAQUINA"){
    html += bdrLinhaInfo("Potência", p.potencia);
    html += bdrLinhaInfo("Combustível", p.combustivel);
    html += bdrLinhaInfo("Ano fabricação", p.ano_fabricacao);
    html += bdrLinhaInfo("Ano modelo", p.ano_modelo);
    html += bdrLinhaInfo("Horímetro", p.horimetro || p.quilometragem);
    html += bdrLinhaInfo("Nº Série", p.numero_serie);
    return html;
  }

  if(["ELETRONICO","ELETRODOMESTICO","FERRAMENTA","INFORMATICA","EQUIPAMENTO"].includes(tipo)){
    html += bdrLinhaInfo("Nº Série", p.numero_serie);
    return html;
  }

  if(["MOBILIARIO","MATERIAL_APOIO"].includes(tipo)){
    return html;
  }

  html += bdrLinhaInfo("Nº Série", p.numero_serie);
  return html;
}

async function atlasBuscarTransferenciaAtivaPatrimonio(patrimonioId){
  if(!db() || !patrimonioId) return null;

  const { data:itens, error:erroItens } = await db()
    .from("itens_retirada")
    .select("pedido_id,status,obra_origem_id,obra_destino_id,patrimonio_codigo")
    .eq("patrimonio_id", patrimonioId)
    .neq("status", "CANCELADO")
    .order("id", {ascending:false});
  if(erroItens) throw erroItens;
  const ids = [...new Set((itens || []).map(i => i.pedido_id).filter(Boolean))];
  if(!ids.length) return null;

  const { data:pedidos, error:erroPedidos } = await db()
    .from("pedidos_retirada")
    .select("id,codigo,status,obra_origem_id,obra_destino_id,obra_id,obra_nome,observacao")
    .in("id", ids)
    .in("status", ["AGUARDANDO_RETIRADA","EM_TRANSITO","AGUARDANDO_CONFERENCIA"])
    .order("id", {ascending:false})
    .limit(1);
  if(erroPedidos) throw erroPedidos;
  return Array.isArray(pedidos) && pedidos.length ? pedidos[0] : null;
}

function atlasAplicarBloqueioTransferencia(pedido){
  const box = document.getElementById("atlasTransferenciaBloqueio");
  const btnCancelar = document.getElementById("btnCancelarTransferencia");
  const controles = document.getElementById("atlasControlesPatrimonioAtivo");
  const ativa = !!pedido;
  const status = String(pedido?.status || "").toUpperCase();

  if(box){
    box.style.display = ativa ? "" : "none";
    box.innerHTML = ativa
      ? `<strong>🔒 Patrimônio vinculado à transferência ${atlasEscapeHtml(pedido.codigo || ("#" + pedido.id))}</strong><br>` +
        (status === "AGUARDANDO_RETIRADA"
          ? "Aguardando saída. Status e obra estão bloqueados. Se a transferência foi criada por engano, cancele-a antes do envio."
          : "A remessa já saiu da origem. Status e obra ficam bloqueados até o recebimento no destino.")
      : "";
  }

  if(controles) controles.style.display = ativa ? "none" : "";

  document.querySelectorAll(".acao-movimentar,.acao-editar,.acao-excluir").forEach(btn => {
    if(ativa){ btn.style.display = "none"; btn.disabled = true; }
  });

  if(btnCancelar){
    btnCancelar.style.display = status === "AGUARDANDO_RETIRADA" ? "" : "none";
    btnCancelar.disabled = status !== "AGUARDANDO_RETIRADA";
    btnCancelar.dataset.pedidoId = pedido?.id || "";
  }
}

let atlasPedidoCancelamentoAtual = null;

function fecharModalCancelarTransferencia(){
  const bg = document.getElementById("modalCancelarTransferenciaBg");
  if(bg) bg.style.display = "none";
  const motivo = document.getElementById("cancelarTransferenciaMotivo");
  const erro = document.getElementById("cancelarTransferenciaErro");
  const btn = document.getElementById("btnConfirmarCancelamentoTransferencia");
  if(motivo) motivo.value = "";
  if(erro){ erro.style.display = "none"; erro.textContent = ""; }
  if(btn){ btn.disabled = false; btn.textContent = "✖ Cancelar transferência"; }
  atlasPedidoCancelamentoAtual = null;
}

function atlasErroCancelamentoTransferencia(mensagem){
  const erro = document.getElementById("cancelarTransferenciaErro");
  if(!erro) return;
  erro.textContent = String(mensagem || "Não foi possível cancelar a transferência.");
  erro.style.display = "block";
}

async function cancelarTransferenciaAtual(){
  if(!patrimonioSelecionado) return;
  try{
    const pedido = await atlasBuscarTransferenciaAtivaPatrimonio(patrimonioSelecionado.id);
    if(!pedido){
      atlasAvisoPatrimonio("Transferência não encontrada", "Este patrimônio não possui transferência ativa.", "offline");
      return;
    }
    if(String(pedido.status || "").toUpperCase() !== "AGUARDANDO_RETIRADA"){
      atlasAvisoPatrimonio("Cancelamento bloqueado", "A remessa já saiu da origem e deve ser recebida no destino.", "offline");
      return;
    }

    atlasPedidoCancelamentoAtual = pedido;
    const resumo = document.getElementById("cancelarTransferenciaResumo");
    const motivo = document.getElementById("cancelarTransferenciaMotivo");
    const erro = document.getElementById("cancelarTransferenciaErro");
    if(resumo){
      resumo.innerHTML =
        `<strong>${atlasEscapeHtml(pedido.codigo || ("#" + pedido.id))}</strong><br>` +
        `<strong>${atlasEscapeHtml(patrimonioSelecionado.codigo_qr || patrimonioSelecionado.codigo_bem || "Patrimônio")}</strong> — ${atlasEscapeHtml(patrimonioSelecionado.nome_bem || "")}`;
    }
    if(motivo) motivo.value = "";
    if(erro){ erro.style.display = "none"; erro.textContent = ""; }
    const bg = document.getElementById("modalCancelarTransferenciaBg");
    if(bg) bg.style.display = "flex";
    setTimeout(()=>motivo?.focus(), 50);
  }catch(e){
    console.error("Atlas Patrimônio: falha ao preparar cancelamento.", e);
    atlasAvisoPatrimonio("Falha ao abrir cancelamento", e?.message || "Não foi possível consultar a transferência.", "offline");
  }
}

async function confirmarCancelamentoTransferencia(){
  const pedido = atlasPedidoCancelamentoAtual;
  const motivoEl = document.getElementById("cancelarTransferenciaMotivo");
  const btn = document.getElementById("btnConfirmarCancelamentoTransferencia");
  const motivo = String(motivoEl?.value || "").trim();

  if(!pedido){ atlasErroCancelamentoTransferencia("A transferência não está mais disponível. Feche e abra novamente."); return; }
  if(motivo.length < 5){ atlasErroCancelamentoTransferencia("Informe um motivo com pelo menos 5 caracteres."); motivoEl?.focus(); return; }
  if(!window.AtlasWorkflow?.cancelarTransferenciaPatrimonio){ atlasErroCancelamentoTransferencia("O Workflow de cancelamento não foi carregado. Atualize a página."); return; }

  try{
    if(btn){ btn.disabled = true; btn.textContent = "Cancelando..."; }
    const patrimonioId = patrimonioSelecionado?.id;
    await window.AtlasWorkflow.cancelarTransferenciaPatrimonio(pedido.id, motivo);
    const statusAnteriorMov = await db().from("movimentacoes")
      .select("status_novo")
      .eq("patrimonio_id", patrimonioId)
      .eq("tipo", "TRANSFERENCIA_CANCELADA")
      .order("data_movimentacao", {ascending:false}).limit(1).maybeSingle();
    const restaurado = statusAnteriorMov?.data?.status_novo || "EM_USO";
    patrimonios = patrimonios.map(p => Number(p.id) === Number(patrimonioId) ? {...p,status:restaurado} : p);
    fecharModalCancelarTransferencia();
    fecharModal();
    await carregarPatrimonios();
    await atlasCarregarAReceber();
    atlasAvisoPatrimonio("Transferência cancelada", `A remessa ${pedido.codigo || ("#" + pedido.id)} foi cancelada e o patrimônio voltou ao estado anterior.`);
  }catch(e){
    console.error("Atlas Patrimônio: falha ao cancelar transferência.", e);
    atlasErroCancelamentoTransferencia(e?.message || "Não foi possível cancelar a transferência.");
    if(btn){ btn.disabled = false; btn.textContent = "✖ Cancelar transferência"; }
  }
}

async function abrirModal(id){

  let p = patrimonios.find(x=>String(x.id)===String(id));
  if(!p && !patrimonioOffline() && /^[1-9]\d*$/.test(String(id))){
    const e=atlasPatEscopo(),chave=atlasPatChaveEscopo();
    if(e&&(e.obras===null||e.obras.length))try{
      let q=db().from("patrimonio").select("*").eq("id",id);
      if(e.obras)q=q.in("obra_id",e.obras);
      q=atlasMostrarInativos?q.eq("ativo",false):q.neq("ativo",false);
      const {data,error}=await q.maybeSingle();if(error)throw error;
      if(data&&chave===atlasPatChaveEscopo()&&atlasPatPodeVer(data,e)){
        [p]=await atlasAplicarTransferenciasAtivasNaLista([data],true);
        if(chave!==atlasPatChaveEscopo())return;
        atlasPatMesclarMemoria([p]);
      }
    }catch(e){console.warn("Patrimônio: detalhe indisponível.",e?.message||e);}
  }
  if(p&&(atlasPatAcessoNegado||!atlasPatPodeVer(p)))p=null;

  if(!p){
    alert("Patrimônio não encontrado.");
    return;
  }

  patrimonioSelecionado = p;

  document.getElementById("modalTitulo").innerText =
    p.nome_bem || "Patrimônio";

  let blocoExclusao = "";
  const inativoSelecionado = p.ativo === false || String(p.status || "").toUpperCase() === "INATIVO";

  if(inativoSelecionado && atlasPodeVerInativos()){
    blocoExclusao = await atlasMontarBlocoExclusao(p);
  }

  document.getElementById("modalInfo").innerHTML = `
    ${blocoExclusao}
    ${bdrLinhaInfo("Código", p.codigo_qr)}
    ${bdrLinhaInfo("Código antigo", p.codigo_antigo)}
    ${bdrLinhaInfo("NCM", p.ncm)}
    ${bdrLinhaInfo("Número da NF-e", atlasFiscalEscapar(p.numero_nfe))}
    ${bdrLinhaInfo("CNPJ do fornecedor", atlasFiscalEscapar(atlasFiscalFormatarCnpj(p.fornecedor_cnpj)))}
    ${bdrLinhaInfo("Data de emissão da NF-e", p.data_emissao_nfe ? atlasFiscalEscapar(p.data_emissao_nfe.split("-").reverse().join("/")) : null)}
    ${bdrLinhaInfo("Chave de acesso da NF-e", atlasFiscalEscapar(p.chave_nfe))}
    ${bdrLinhaInfo("Descrição", p.descricao)}
    ${bdrLinhaInfo("Fornecedor", atlasFiscalEscapar(p.fornecedor))}
    ${bdrLinhaInfo("Data de aquisição", p.data_compra ? new Date(p.data_compra + "T00:00:00").toLocaleDateString("pt-BR") : null)}
    ${bdrLinhaInfo("Responsável", p.responsavel)}
    ${bdrLinhaInfo("Departamento / setor", p.departamento)}
    ${bdrLinhaInfo("Localização detalhada", p.endereco_estoque)}
    ${bdrLinhaInfo("Origem", p.origem_cadastro)}
    ${bdrLinhaInfo("Cadastrado por", p.usuario_cadastro)}
    ${bdrLinhaInfo("Status", p.status)}
    ${bdrLinhaInfo("Obra", atlasNomeObraPatrimonio(p))}
    ${bdrLinhaInfo("Tipo", bdrLabelTipo(p.tipo_item, p.tipo_outro))}
    ${bdrLinhasTipoPatrimonio(p)}
    ${bdrLinhaInfo("Valor", formatarMoeda(p.valor_bem))}
    ${bdrLinhaInfo("Estado de conservação", bdrLabelEstado(p.estado_conservacao))}
    ${bdrLinhaInfo("Observação", p.observacao)}
  `;

  window.AtlasGaleria?.montarPatrimonio(document.getElementById("atlasGaleriaPatrimonio"),p,{patrimonioId:p.id,editar:p.ativo===true && (usuarioOwnerBDR() || usuarioTemPermissao("PATRIMONIO_EDITAR"))});
  document.getElementById("observacaoMov").value = "";
  document.getElementById("novaObraSelect").value = "";
  atlasSincronizarDestinoTransferencia();

  aplicarPermissoesTela();

  const inativo = p.ativo === false || String(p.status || "").toUpperCase() === "INATIVO";
  const controlesAtivo = document.getElementById("atlasControlesPatrimonioAtivo");
  const botaoReativar = document.getElementById("btnReativarPatrimonio");

  // Patrimônio inativo fica somente para consulta, impressão e reativação.
  if(controlesAtivo){
    controlesAtivo.style.display = inativo ? "none" : "";
  }

  document.querySelectorAll(".acao-movimentar,.acao-editar,.acao-excluir").forEach(btn => {
    if(inativo){
      btn.style.display = "none";
      btn.disabled = true;
    }
  });

  if(botaoReativar){
    botaoReativar.style.display = inativo ? "" : "none";
    botaoReativar.disabled = !inativo;
  }

  try{
    const transferenciaAtiva = inativo ? null : await atlasBuscarTransferenciaAtivaPatrimonio(p.id);
    atlasAplicarBloqueioTransferencia(transferenciaAtiva);
  }catch(e){
    console.error("Atlas Patrimônio: não foi possível validar transferência ativa.", e);
    // Falha fechada: se não conseguimos validar, não liberamos movimentação manual.
    atlasAplicarBloqueioTransferencia({id:"?",codigo:"Validação indisponível",status:"EM_TRANSITO"});
  }

  document.getElementById("modalBg").style.display = "flex";
}

function atlasEscapeHtml(valor){
  return String(valor ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function atlasFormatarDataHora(valor){
  if(!valor) return "-";

  const texto = String(valor).trim();
  const possuiFuso = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(texto);

  // data_movimentacao é gravada no horário local de Cuiabá e não possui fuso.
  // Acrescentar "Z" faria o navegador subtrair quatro horas novamente.
  const textoData = possuiFuso
    ? texto
    : texto.replace(" ", "T") + "-04:00";

  const data = new Date(textoData);
  if(Number.isNaN(data.getTime())) return texto;

  return data.toLocaleString("pt-BR", {
    timeZone:"America/Cuiaba",
    day:"2-digit", month:"2-digit", year:"numeric",
    hour:"2-digit", minute:"2-digit"
  });
}

async function atlasBuscarMovimentacaoExclusao(patrimonioId){
  if(!db() || !patrimonioId) return null;

  const { data, error } = await db()
    .from("movimentacoes")
    .select("*")
    .eq("patrimonio_id", patrimonioId)
    .eq("status_novo", "INATIVO")
    .order("id", { ascending:false })
    .limit(1)
    .maybeSingle();

  if(error){
    console.warn("Atlas: não foi possível carregar os dados da exclusão:", error.message || error);
    return null;
  }
  return data || null;
}

async function atlasMontarBlocoExclusao(patrimonio){
  const mov = await atlasBuscarMovimentacaoExclusao(patrimonio?.id);
  const obraSetor = atlasNomeObraPatrimonio(patrimonio);
  const usuario = mov?.usuario || "-";
  const dataHora = atlasFormatarDataHora(mov?.data_movimentacao || mov?.created_at);
  const motivo = mov?.observacao || "-";

  return `
    <div style="margin:0 0 14px;padding:14px;border:1px solid #fecaca;border-left:5px solid #dc2626;border-radius:12px;background:#fff7f7;color:#7f1d1d;">
      <div style="display:inline-flex;align-items:center;gap:7px;margin-bottom:11px;padding:6px 10px;border-radius:999px;background:#fee2e2;color:#991b1b;font-weight:950;font-size:12px;">🚫 PATRIMÔNIO INATIVO</div>
      <div style="font-weight:950;font-size:14px;margin-bottom:10px;">Informações da exclusão</div>
      <div style="display:grid;gap:7px;font-size:12px;line-height:1.45;">
        <div><strong>Data:</strong> ${atlasEscapeHtml(dataHora)}</div>
        <div><strong>Usuário:</strong> ${atlasEscapeHtml(usuario)}</div>
        <div><strong>Obra / Setor:</strong> ${atlasEscapeHtml(obraSetor)}</div>
        <div><strong>Motivo:</strong> ${atlasEscapeHtml(motivo)}</div>
      </div>
    </div>`;
}

function abrirHistoricoPatrimonioAtual(){
  if(!patrimonioSelecionado?.id){ alert("Patrimônio não selecionado."); return; }
  if(!window.AtlasPatrimonioRemessas?.abrirHistoricoPatrimonio){ alert("Histórico patrimonial não está disponível."); return; }
  window.AtlasPatrimonioRemessas.abrirHistoricoPatrimonio(patrimonioSelecionado.id);
}

function fecharHistoricoPatrimonioAtual(){
  window.AtlasPatrimonioRemessas?.fechar?.("atlasHistoricoPatrimonioModal");
}

function fecharModal(){
  atlasSeletoresDestino.get(document.getElementById("novaObraSelect"))?.fechar();
  document.getElementById("modalBg").style.display = "none";
  patrimonioSelecionado = null;
}

function aplicarPermissoesTela(){
  const usuario = usuarioAtual();

  if(!usuario) return;

  const podeCadastrar =
    usuarioEhGestao() ||
    usuarioTemPermissao("PATRIMONIO_CRIAR");

  const podeMovimentar =
    usuarioEhGestao() ||
    usuarioTemPermissao("PATRIMONIO_MOVIMENTAR");

  const podeEditar =
    usuarioEhGestao() ||
    usuarioTemPermissao("PATRIMONIO_EDITAR") ||
    usuarioTemPermissao("PATRIMONIO_CRIAR");

  const podeImprimir =
    usuarioEhGestao() ||
    usuarioTemPermissao("PATRIMONIO_IMPRIMIR");

  // Quem já consegue trabalhar/movimentar patrimônio também pode excluí-lo.
  // A exclusão é lógica: o registro é preservado internamente.
  const podeExcluir =
    usuarioEhGestao() ||
    usuarioTemPermissao("PATRIMONIO_MOVIMENTAR") ||
    usuarioTemPermissao("PATRIMONIO_EXCLUIR") ||
    usuarioTemPermissao("PATRIMONIO_EDITAR") ||
    usuarioTemPermissao("PATRIMONIO_CRIAR");

  const cardEntrada = document.getElementById("cardEntradaPatrimonio");
  const cardObra = document.getElementById("cardObraLancamento");

  if(cardEntrada){
    cardEntrada.style.display = podeCadastrar ? "" : "none";
  }

  if(cardObra){
    cardObra.style.display = podeCadastrar ? "" : "none";
  }

  document.querySelectorAll(".acao-movimentar").forEach(btn => {
    btn.style.display = podeMovimentar ? "" : "none";
    btn.disabled = !podeMovimentar;
  });

  document.querySelectorAll(".acao-editar").forEach(btn => {
    btn.style.display = podeEditar ? "" : "none";
    btn.disabled = !podeEditar;
  });

  document.querySelectorAll(".acao-imprimir").forEach(btn => {
    btn.style.display = podeImprimir ? "" : "none";
    btn.disabled = !podeImprimir;
  });

  document.querySelectorAll(".acao-excluir").forEach(btn => {
    btn.style.display = podeExcluir ? "" : "none";
    btn.disabled = !podeExcluir;
  });

  const observacaoMov = document.getElementById("observacaoMov");
  const novaObraSelect = document.getElementById("novaObraSelect");

  if(observacaoMov){
    const podeJustificar = podeMovimentar || podeExcluir;
    observacaoMov.style.display = podeJustificar ? "" : "none";
    observacaoMov.disabled = !podeJustificar;
  }

  if(novaObraSelect){
    novaObraSelect.style.display = podeMovimentar ? "" : "none";
    novaObraSelect.disabled = !podeMovimentar;
    atlasSincronizarDestinoTransferencia();
  }

  atlasAtualizarBotaoInativos();
}

async function gravarMovimentacao(dados){

  const agoraLocal = new Date(Date.now() - 4 * 60 * 60 * 1000)
    .toISOString()
    .replace("T", " ")
    .slice(0, 19);
const usuarioLogado = JSON.parse(
  localStorage.getItem("usuario_logado")
);

  const payloadMovimentacao = {
    patrimonio_id: dados.patrimonio_id,
    empresa_id: dados.empresa_id,
    obra_origem_id: dados.obra_origem_id,
    obra_destino_id: dados.obra_destino_id,
    tipo: dados.tipo,
    status_anterior: dados.status_anterior,
    status_novo: dados.status_novo,
    observacao: dados.observacao,
    usuario: usuarioLogado?.nome || "Usuário não identificado",
    data_movimentacao: agoraLocal
  };

  const resp = await bdrSalvarPrimeiroNoTablet("movimentacoes", payloadMovimentacao, {
    acao:"MOVIMENTACAO_PATRIMONIO"
  });

  if(resp.error){
    console.error(resp.error);
    alert("Erro ao gravar movimentação: " + resp.error.message);
    return false;
  }

  return true;
}



function diasEntreDatasBDR(inicio, fim){
  if(!inicio) return 0;
  const a = new Date(String(inicio).replace(" ", "T"));
  const b = fim ? new Date(String(fim).replace(" ", "T")) : new Date();
  if(isNaN(a.getTime()) || isNaN(b.getTime())) return 0;
  return Math.max(0, Math.ceil((b.getTime() - a.getTime()) / 86400000));
}

async function carregarManutencoesPatrimonio(){
  try{
    if(!db()) return;
    const { data, error } = await db()
      .from("manutencoes_patrimonio")
      .select("*")
      .order("id", { ascending:false })
      .limit(500);

    if(error){
      console.warn("Não foi possível carregar manutenções:", error.message);
      manutencoesPatrimonio = [];
      return;
    }

    manutencoesPatrimonio = data || [];
    renderizarAnalyticsManutencao();
  }catch(e){
    console.warn("Analytics manutenção indisponível:", e);
  }
}

function renderizarAnalyticsManutencao(){
  const abertas = manutencoesPatrimonio.filter(m => String(m.status || "ABERTA").toUpperCase() !== "FECHADA");
  const fechadas = manutencoesPatrimonio.filter(m => String(m.status || "").toUpperCase() === "FECHADA");
  const diasLista = manutencoesPatrimonio.map(m => Number(m.dias_parado || diasEntreDatasBDR(m.data_entrada, m.data_saida))).filter(n => n > 0);
  const mediaDias = diasLista.length ? Math.round(diasLista.reduce((s,n)=>s+n,0) / diasLista.length) : 0;
  const custo = manutencoesPatrimonio.reduce((s,m) => s + Number(m.valor_orcamento || 0), 0);

  const set = (id, txt) => { const el = document.getElementById(id); if(el) el.innerText = txt; };
  set("kpiManutAbertas", abertas.length);
  set("kpiManutFechadas", fechadas.length);
  set("kpiManutDiasMedios", mediaDias);
  set("kpiManutCusto", formatarMoeda(custo));

  const ranking = {};
  manutencoesPatrimonio.forEach(m => {
    const chave = m.nome_patrimonio || m.codigo_patrimonio || ("ID " + m.patrimonio_id);
    if(!ranking[chave]) ranking[chave] = {qtd:0, dias:0, custo:0};
    ranking[chave].qtd++;
    ranking[chave].dias += Number(m.dias_parado || diasEntreDatasBDR(m.data_entrada, m.data_saida));
    ranking[chave].custo += Number(m.valor_orcamento || 0);
  });

  const top = Object.entries(ranking)
    .sort((a,b) => b[1].qtd - a[1].qtd || b[1].dias - a[1].dias)
    .slice(0,5);

  const box = document.getElementById("listaAnalyticsManutencao");
  if(!box) return;

  if(!manutencoesPatrimonio.length){
    box.innerHTML = `<div class="bdr-manutencao-item">Nenhuma manutenção registrada ainda.</div>`;
    return;
  }

  box.innerHTML = top.map(([nome, r]) => `
    <div class="bdr-manutencao-item">
      <b>${nome}</b><br>
      Ocorrências: <b>${r.qtd}</b> • Dias parado: <b>${r.dias}</b> • Orçamentos: <b>${formatarMoeda(r.custo)}</b>
    </div>
  `).join("");
}

function manutencaoAbertaDoPatrimonio(id){
  return manutencoesPatrimonio.find(m =>
    String(m.patrimonio_id) === String(id) &&
    String(m.status || "ABERTA").toUpperCase() !== "FECHADA"
  );
}

function abrirModalManutencao(){
  if(!patrimonioSelecionado) return;
  const info = document.getElementById("manutInfoAbertura");
  if(info){
    info.innerHTML = `<b>${patrimonioSelecionado.codigo_qr || "-"}</b> • ${patrimonioSelecionado.nome_bem || "-"}<br>Informe o motivo para enviar este patrimônio à manutenção.`;
  }
  document.getElementById("manut_motivo").value = valor("observacaoMov") || "";
  document.getElementById("modalManutencaoBg").style.display = "flex";
}

function fecharModalManutencao(){
  document.getElementById("modalManutencaoBg").style.display = "none";
}

function abrirModalFecharManutencao(novoStatus){
  if(!patrimonioSelecionado) return;
  statusDestinoDepoisManutencao = novoStatus || "ESTOQUE";
  const aberta = manutencaoAbertaDoPatrimonio(patrimonioSelecionado.id);
  const info = document.getElementById("manutInfoFechamento");
  if(info){
    info.innerHTML = `
      <b>${patrimonioSelecionado.codigo_qr || "-"}</b> • ${patrimonioSelecionado.nome_bem || "-"}<br>
      Aberta há <b>${diasEntreDatasBDR(aberta?.data_entrada)} dia(s)</b>. Para sair da manutenção informe orçamento/solução.
    `;
  }
  document.getElementById("manut_fornecedor").value = "";
  document.getElementById("manut_valor_orcamento").value = "";
  document.getElementById("manut_descricao_orcamento").value = "";
  document.getElementById("manut_solucao").value = "";
  document.getElementById("modalFecharManutencaoBg").style.display = "flex";
}

function fecharModalFecharManutencao(){
  document.getElementById("modalFecharManutencaoBg").style.display = "none";
  statusDestinoDepoisManutencao = null;
}

async function registrarEntradaManutencaoBDR(motivo){
  const usuario = usuarioAtual();
  const payload = {
    patrimonio_id: patrimonioSelecionado.id,
    codigo_patrimonio: patrimonioSelecionado.codigo_qr || patrimonioSelecionado.codigo_antigo || null,
    nome_patrimonio: patrimonioSelecionado.nome_bem || null,
    obra_id: patrimonioSelecionado.obra_id || null,
    status: "AGUARDANDO_ENVIO",
    motivo,
    usuario_abertura: usuario?.nome || "Usuário não identificado"
  };

  const { error } = await db().from("manutencoes_patrimonio").insert([payload]);
  if(error) throw error;
}

async function fecharManutencaoBDR(dados){
  const aberta = manutencaoAbertaDoPatrimonio(patrimonioSelecionado.id);
  if(!aberta){
    throw new Error("Não encontrei manutenção aberta para este patrimônio.");
  }

  const usuario = usuarioAtual();
  const dias = diasEntreDatasBDR(aberta.data_entrada, new Date().toISOString());

  const { error } = await db()
    .from("manutencoes_patrimonio")
    .update({
      status: "FECHADA",
      data_saida: new Date().toISOString(),
      dias_parado: dias,
      fornecedor: dados.fornecedor,
      valor_orcamento: dados.valor_orcamento,
      descricao_orcamento: dados.descricao_orcamento,
      solucao: dados.solucao,
      usuario_fechamento: usuario?.nome || "Usuário não identificado"
    })
    .eq("id", aberta.id);

  if(error) throw error;
}

async function confirmarEntradaManutencao(){
  const motivo = valor("manut_motivo");
  if(!motivo || motivo.length < 5){
    alert("Informe o motivo da manutenção com pelo menos 5 caracteres.");
    return;
  }
  document.getElementById("observacaoMov").value = motivo;

  try{
    if(patrimonioOffline()){
      alert("Para registrar manutenção inteligente, é necessário estar online.");
      return;
    }
    await registrarEntradaManutencaoBDR(motivo);
    fecharModalManutencao();
    await alterarStatusBaseBDR("MANUTENCAO", motivo);
    await carregarManutencoesPatrimonio();
  }catch(e){
    console.error(e);
    alert(e.message || "Erro ao abrir manutenção.");
  }
}

async function confirmarFechamentoManutencao(){
  const fornecedor = valor("manut_fornecedor");
  const valorOrcamento = moedaParaNumero(valor("manut_valor_orcamento"));
  const descricao = valor("manut_descricao_orcamento");
  const solucao = valor("manut_solucao");

  if(!fornecedor || fornecedor.length < 2){ alert("Informe o fornecedor/oficina."); return; }
  if(!valorOrcamento || valorOrcamento <= 0){ alert("Informe o valor do orçamento."); return; }
  if(!descricao || descricao.length < 5){ alert("Informe a descrição do orçamento."); return; }
  if(!solucao || solucao.length < 5){ alert("Informe a solução/resultado da manutenção."); return; }

  const obs = `Saída da manutenção | Fornecedor: ${fornecedor} | Orçamento: ${formatarMoeda(valorOrcamento)} | ${descricao} | Solução: ${solucao}`;
  document.getElementById("observacaoMov").value = obs;

  try{
    if(patrimonioOffline()){
      alert("Para fechar manutenção inteligente, é necessário estar online.");
      return;
    }
    await fecharManutencaoBDR({
      fornecedor,
      valor_orcamento: valorOrcamento,
      descricao_orcamento: descricao,
      solucao
    });
    const destino = statusDestinoDepoisManutencao || "ESTOQUE";
    fecharModalFecharManutencao();
    await alterarStatusBaseBDR(destino, obs);
    await carregarManutencoesPatrimonio();
  }catch(e){
    console.error(e);
    alert(e.message || "Erro ao fechar manutenção.");
  }
}


async function alterarStatus(novoStatus){
  if(!usuarioTemPermissao("PATRIMONIO_MOVIMENTAR")){
    alert("Você não tem permissão para movimentar patrimônio.");
    return;
  }

  if(!patrimonioSelecionado){
    alert("Selecione um patrimônio.");
    return;
  }

  const statusAtual = String(patrimonioSelecionado.status || "").toUpperCase();

  const transferenciaAtiva = await atlasBuscarTransferenciaAtivaPatrimonio(patrimonioSelecionado.id);
  if(transferenciaAtiva){
    alert("Este patrimônio está vinculado à remessa " + (transferenciaAtiva.codigo || ("#" + transferenciaAtiva.id)) + ". Status e obra só podem mudar pelo fluxo da transferência.");
    return;
  }

  if(novoStatus === "MANUTENCAO"){
    abrirModalManutencao();
    return;
  }

  if(statusAtual === "MANUTENCAO" && novoStatus !== "MANUTENCAO"){
    abrirModalFecharManutencao(novoStatus);
    return;
  }

  return alterarStatusBaseBDR(novoStatus);
}

async function alterarStatusBaseBDR(novoStatus, observacaoForcada=null){

  if(!usuarioTemPermissao("PATRIMONIO_MOVIMENTAR")){
    alert("Você não tem permissão para movimentar patrimônio.");
    return;
  }


  if(!patrimonioSelecionado){
    alert("Selecione um patrimônio.");
    return;
  }

  const transferenciaAtiva = await atlasBuscarTransferenciaAtivaPatrimonio(patrimonioSelecionado.id);
  if(transferenciaAtiva){
    alert("Alteração manual bloqueada: este patrimônio está vinculado à remessa " + (transferenciaAtiva.codigo || ("#" + transferenciaAtiva.id)) + ".");
    return;
  }

  const obs = observacaoForcada || valor("observacaoMov");

  if(!obs || obs.length < 5){
    alert("Informe uma justificativa da movimentação.");
    return;
  }

  const statusAnterior = patrimonioSelecionado.status || null;

  
  if(patrimonioOffline()){
    await salvarOperacaoPatrimonioOffline("update", "patrimonio", {
      status: novoStatus
    }, {
      filtro:{ id: patrimonioSelecionado.id }
    });

    await salvarOperacaoPatrimonioOffline("insert", "movimentacoes", [{
      patrimonio_id: patrimonioSelecionado.id,
      empresa_id: patrimonioSelecionado.empresa_id,
      obra_origem_id: patrimonioSelecionado.obra_id,
      obra_destino_id: patrimonioSelecionado.obra_id,
      tipo: "ALTERACAO_STATUS",
      status_anterior: statusAnterior,
      status_novo: novoStatus,
      observacao: obs,
      usuario: usuarioAtual()?.nome || "Usuário não identificado",
      data_movimentacao: new Date().toISOString()
    }]);

    patrimonios = patrimonios.map(p =>
      Number(p.id) === Number(patrimonioSelecionado.id)
        ? {...p, status:novoStatus, __offline_pendente:!!respStatus.offlineFirst}
        : p
    );

    alert("📦 Sem internet. Alteração de status salva no aparelho e será sincronizada quando a internet voltar.");

    fecharModal();
    renderizarPatrimonios();
    return;
  }

  const respStatus = await bdrAtualizarPrimeiroNoTablet(
    "patrimonio",
    { id: patrimonioSelecionado.id },
    { status: novoStatus },
    { acao:"ALTERACAO_STATUS_PATRIMONIO" }
  );

  if(respStatus.error){
    console.error(respStatus.error);
    alert(respStatus.error.message || "Erro ao alterar status.");
    return;
  }

  patrimonios = patrimonios.map(p =>
    Number(p.id) === Number(patrimonioSelecionado.id)
      ? {...p, status:novoStatus, __offline_pendente:!!respStatus.offlineFirst}
      : p
  );

  await gravarMovimentacao({
    patrimonio_id: patrimonioSelecionado.id,
    empresa_id: patrimonioSelecionado.empresa_id,
    obra_origem_id: patrimonioSelecionado.obra_id,
    obra_destino_id: patrimonioSelecionado.obra_id,
    tipo: "ALTERACAO_STATUS",
    status_anterior: statusAnterior,
    status_novo: novoStatus,
    observacao: obs
  });

  if(respStatus.offlineFirst){ bdrAvisoSalvoTablet("Status alterado offline. Será sincronizado automaticamente quando a internet voltar."); }

  fecharModal();
  renderizarPatrimonios();
}

async function trocarObra(){
  if(!usuarioTemPermissao("PATRIMONIO_MOVIMENTAR")){
    alert("Você não tem permissão para transferir patrimônio.");
    return;
  }
  if(!patrimonioSelecionado){
    alert("Selecione um patrimônio.");
    return;
  }
  const transferenciaAtiva = await atlasBuscarTransferenciaAtivaPatrimonio(patrimonioSelecionado.id);
  if(transferenciaAtiva){
    alert("Este patrimônio já possui uma transferência ativa (" + (transferenciaAtiva.codigo || ("#" + transferenciaAtiva.id)) + "). Conclua ou cancele a remessa antes de criar outra.");
    return;
  }
  const obs = valor("observacaoMov");
  if(!obs || obs.length < 5){
    alert("Informe uma justificativa da transferência.");
    return;
  }
  const novaObraId = document.getElementById("novaObraSelect")?.value;
  if(!novaObraId){
    alert("Selecione a obra/setor de destino.");
    return;
  }
  const novaObra = atlasObrasTransferenciaCarregadas.find(o => String(o.id) === String(novaObraId));
  if(!novaObra){
    alert("Obra destino não encontrada.");
    return;
  }
  if(String(patrimonioSelecionado.obra_id || "") === String(novaObra.id)){
    alert("Este patrimônio já pertence à obra/setor selecionado.");
    return;
  }
  if(patrimonioOffline()){
    alert("A transferência patrimonial precisa de internet para criar a remessa com segurança.");
    return;
  }
  if(!window.AtlasPatrimonioRemessas?.abrirComPatrimonios){
    alert("O módulo de transferências patrimoniais não foi carregado.");
    return;
  }
  // A mesma remessa atende individual e lote. Não há gravação nesta etapa.
  // A confirmação e a gravação continuam sob responsabilidade do módulo de remessas.
  const patrimonioId = patrimonioSelecionado.id;
  await window.AtlasPatrimonioRemessas.abrirComPatrimonios([patrimonioId], {
    destinoId:novaObra.id,
    observacao:obs
  });
}



/* =========================================================
   ATLAS PATRIMÔNIO — DESTINATÁRIOS DAS NOTIFICAÇÕES

   Regra oficial:
   - somente usuário ativo;
   - precisa ter RECEBER_NOTIFICACOES marcado;
   - quem executou a ação não recebe o próprio alerta azul;
   - a confirmação verde local continua aparecendo normalmente.
========================================================= */
async function atlasBuscarDestinatariosNotificacaoPatrimonio(empresaId, obraId){
  try{
    const banco = db();
    const autor = usuarioAtual();
    const autorId = autor?.id || autor?.usuario_id || null;

    if(!banco || !Number.isSafeInteger(Number(obraId)) || Number(obraId)<=0) return [];

    // Filtra vínculos da obra ANTES de criar notificações. A ausência de
    // permissão para consultar vínculos não deve provocar envio global.
    const {data:vinculos,error:erroVinculos}=await banco.from('usuario_obras')
      .select('usuario_id').eq('obra_id',Number(obraId));
    if(erroVinculos)throw erroVinculos;
    const idsDaObra=new Set((vinculos||[]).map(v=>String(v.usuario_id)));

    let query = banco
      .from("usuarios_sistema")
      .select("id,nome,usuario,email,empresa_id,ativo,permissoes,owner_sistema");

    if(empresaId){
      query = query.eq("empresa_id", empresaId);
    }

    const { data, error } = await query;

    if(error){
      console.warn(
        "Atlas Patrimônio: não foi possível buscar destinatários das notificações.",
        error.message || error
      );
      return [];
    }

    return (data || []).filter(usuario => {
      if(!usuario || usuario.ativo === false) return false;
      if(!(Number(usuario.id)===1 && usuario.owner_sistema===true) &&
         !idsDaObra.has(String(usuario.id))) return false;

      if(
        autorId != null &&
        String(usuario.id || "") === String(autorId)
      ){
        return false;
      }

      const permissoes = String(usuario.permissoes || "")
        .split(",")
        .map(item => item.trim().toUpperCase())
        .filter(Boolean);

      return permissoes.includes("RECEBER_NOTIFICACOES");
    });
  }catch(e){
    console.warn(
      "Atlas Patrimônio: falha ao preparar destinatários.",
      e?.message || e
    );
    return [];
  }
}

async function atlasNotificarExclusaoPatrimonio({ patrimonio, motivo, usuarioNome, obraSetor, dataHora }){
  try{
    const gestor = window.AtlasGestorNotificacoes;
    if(!gestor || typeof gestor.criarNotificacao !== "function"){
      console.warn("Atlas: Gestor de Notificações não carregado. A exclusão foi concluída sem notificação.");
      return false;
    }

    const codigo = patrimonio?.codigo_qr || patrimonio?.codigo_bem || "-";
    const descricao = patrimonio?.nome_bem || patrimonio?.descricao || "Patrimônio";
    const mensagem = [
      `Código: ${codigo}`,
      `Descrição: ${descricao}`,
      `Usuário: ${usuarioNome}`,
      `Obra / Setor: ${obraSetor}`,
      `Data: ${dataHora}`,
      `Motivo: ${motivo}`
    ].join(" | ");

    const empresaId =
      patrimonio?.empresa_id ||
      usuarioAtual()?.empresa_id ||
      null;

    const destinatarios =
      await atlasBuscarDestinatariosNotificacaoPatrimonio(empresaId, patrimonio?.obra_id);

    if(!destinatarios.length){
      return true;
    }

    await gestor.notificarLista(destinatarios, {
      empresa_id:empresaId,
      tipo:"PATRIMONIO_INATIVADO",
      titulo:"🚫 Patrimônio excluído",
      mensagem,
      link:"patrimonio.html?filtro=INATIVO&patrimonio=" +
        encodeURIComponent(patrimonio?.id || ""),
      patrimonio_id:patrimonio?.id || null,
      obra_origem_id:patrimonio?.obra_id || null,
      obra_destino_id:patrimonio?.obra_id || null
    });
    return true;
  }catch(e){
    console.warn("Atlas: falha ao criar notificação da exclusão:", e?.message || e);
    return false;
  }
}

async function inativarPatrimonio(){
  const usuario = usuarioAtual();
  const podeExcluir =
    usuarioEhGestao() ||
    usuarioTemPermissao("PATRIMONIO_MOVIMENTAR") ||
    usuarioTemPermissao("PATRIMONIO_EXCLUIR") ||
    usuarioTemPermissao("PATRIMONIO_EDITAR") ||
    usuarioTemPermissao("PATRIMONIO_CRIAR");

  if(!podeExcluir){
    alert("Você não tem permissão para excluir patrimônio.");
    return;
  }

  if(!patrimonioSelecionado){
    alert("Selecione um patrimônio.");
    return;
  }

  const motivo = valor("observacaoMov");
  if(!motivo || motivo.length < 5){
    alert("Informe o motivo da exclusão com pelo menos 5 caracteres.");
    document.getElementById("observacaoMov")?.focus();
    return;
  }

  const codigo = patrimonioSelecionado.codigo_qr || patrimonioSelecionado.codigo_bem || "-";
  const confirma = await bdrConfirmarAtlas(`Confirma excluir o patrimônio ${codigo}?

Esta ação removerá o patrimônio das consultas do sistema.`);
  if(!confirma) return;

  const statusAnterior = patrimonioSelecionado.status || null;
  const patrimonioExcluido = { ...patrimonioSelecionado };
  const usuarioNome = usuario?.nome || usuario?.usuario || usuario?.email || "Usuário não identificado";
  const obraSetor = atlasNomeObraPatrimonio(patrimonioExcluido);
  const agoraIso = new Date().toISOString();
  const dataHora = new Date().toLocaleString("pt-BR", {
    timeZone:"America/Cuiaba",
    day:"2-digit", month:"2-digit", year:"numeric",
    hour:"2-digit", minute:"2-digit"
  });

  const resp = await bdrAtualizarPrimeiroNoTablet(
    "patrimonio",
    { id: patrimonioExcluido.id },
    { ativo:false, status:"INATIVO" },
    { acao:"INATIVACAO_PATRIMONIO", motivo }
  );

  if(resp.error){
    console.error("Atlas: erro técnico ao excluir patrimônio:", resp.error);
    atlasAvisoPatrimonio(
      "Não foi possível excluir",
      "O patrimônio continua ativo. Tente novamente ou entre em contato com o administrador."
    );
    return;
  }

  await gravarMovimentacao({
    patrimonio_id: patrimonioExcluido.id,
    empresa_id: patrimonioExcluido.empresa_id,
    obra_origem_id: patrimonioExcluido.obra_id,
    obra_destino_id: patrimonioExcluido.obra_id,
    tipo:"INATIVACAO",
    status_anterior:statusAnterior,
    status_novo:"INATIVO",
    observacao:motivo
  });

  // A notificação é enviada somente quando houver conexão real.
  if(!resp.offlineFirst){
    await atlasNotificarExclusaoPatrimonio({
      patrimonio:patrimonioExcluido,
      motivo,
      usuarioNome,
      obraSetor,
      dataHora,
      criadoEm:agoraIso
    });
  }

  patrimonios = patrimonios.filter(p => String(p.id) !== String(patrimonioExcluido.id));
  atlasAvisoPatrimonio(
    "✅ Patrimônio excluído",
    "O patrimônio foi removido das consultas do sistema."
  );
  fecharModal();
  renderizarPatrimonios();
}

async function atlasNotificarReativacaoPatrimonio({ patrimonio, usuarioNome, obraSetor, dataHora }){
  try{
    const gestor = window.AtlasGestorNotificacoes;
    if(!gestor || typeof gestor.criarNotificacao !== "function"){
      console.warn("Atlas: Gestor de Notificações não carregado. A reativação foi concluída sem notificação.");
      return false;
    }

    const codigo = patrimonio?.codigo_qr || patrimonio?.codigo_bem || "-";
    const descricao = patrimonio?.nome_bem || patrimonio?.descricao || "Patrimônio";
    const mensagem = [
      `Código: ${codigo}`,
      `Descrição: ${descricao}`,
      `Usuário: ${usuarioNome}`,
      `Obra / Setor: ${obraSetor}`,
      `Data: ${dataHora}`,
      "Novo status: ESTOQUE"
    ].join(" | ");

    const empresaId =
      patrimonio?.empresa_id ||
      usuarioAtual()?.empresa_id ||
      null;

    const destinatarios =
      await atlasBuscarDestinatariosNotificacaoPatrimonio(empresaId, patrimonio?.obra_id);

    if(!destinatarios.length){
      return true;
    }

    await gestor.notificarLista(destinatarios, {
      empresa_id:empresaId,
      tipo:"PATRIMONIO_REATIVADO",
      titulo:"♻️ Patrimônio reativado",
      mensagem,
      link:"patrimonio.html?patrimonio=" +
        encodeURIComponent(patrimonio?.id || ""),
      patrimonio_id:patrimonio?.id || null,
      obra_origem_id:patrimonio?.obra_id || null,
      obra_destino_id:patrimonio?.obra_id || null
    });
    return true;
  }catch(e){
    console.warn("Atlas: falha ao criar notificação da reativação:", e?.message || e);
    return false;
  }
}

async function reativarPatrimonio(){
  const usuario = usuarioAtual();
  const podeReativar =
    usuarioEhGestao() ||
    usuarioTemPermissao("PATRIMONIO_MOVIMENTAR") ||
    usuarioTemPermissao("PATRIMONIO_EXCLUIR") ||
    usuarioTemPermissao("PATRIMONIO_EDITAR") ||
    usuarioTemPermissao("PATRIMONIO_CRIAR");

  if(!podeReativar){
    alert("Você não tem permissão para reativar patrimônio.");
    return;
  }

  if(!patrimonioSelecionado){
    alert("Selecione um patrimônio.");
    return;
  }

  const estaInativo = patrimonioSelecionado.ativo === false ||
    String(patrimonioSelecionado.status || "").toUpperCase() === "INATIVO";

  if(!estaInativo){
    alert("Este patrimônio já está ativo.");
    return;
  }

  const codigo = patrimonioSelecionado.codigo_qr || patrimonioSelecionado.codigo_bem || "-";
  const confirma = await bdrConfirmarAtlas(`Confirma reativar o patrimônio ${codigo}?

Ele voltará ao status ESTOQUE e ficará disponível nas consultas do sistema.`);
  if(!confirma) return;

  const patrimonioReativado = { ...patrimonioSelecionado };
  const usuarioNome = usuario?.nome || usuario?.usuario || usuario?.email || "Usuário não identificado";
  const obraSetor = atlasNomeObraPatrimonio(patrimonioReativado);
  const dataHora = new Date().toLocaleString("pt-BR", {
    timeZone:"America/Cuiaba",
    day:"2-digit", month:"2-digit", year:"numeric",
    hour:"2-digit", minute:"2-digit"
  });

  const resp = await bdrAtualizarPrimeiroNoTablet(
    "patrimonio",
    { id: patrimonioReativado.id },
    { ativo:true, status:"ESTOQUE" },
    { acao:"REATIVACAO_PATRIMONIO" }
  );

  if(resp.error){
    console.error("Atlas: erro técnico ao reativar patrimônio:", resp.error);
    atlasAvisoPatrimonio(
      "Não foi possível reativar",
      "O patrimônio continua inativo. Tente novamente ou entre em contato com o administrador."
    );
    return;
  }

  await gravarMovimentacao({
    patrimonio_id:patrimonioReativado.id,
    empresa_id:patrimonioReativado.empresa_id,
    obra_origem_id:patrimonioReativado.obra_id,
    obra_destino_id:patrimonioReativado.obra_id,
    tipo:"REATIVACAO",
    status_anterior:"INATIVO",
    status_novo:"ESTOQUE",
    observacao:"Patrimônio reativado e devolvido ao estoque."
  });

  if(!resp.offlineFirst){
    await atlasNotificarReativacaoPatrimonio({
      patrimonio:patrimonioReativado,
      usuarioNome,
      obraSetor,
      dataHora
    });
  }

  patrimonios = patrimonios.filter(p => String(p.id) !== String(patrimonioReativado.id));
  atlasAvisoPatrimonio(
    "♻️ Patrimônio reativado",
    "O patrimônio voltou ao estoque e já está disponível nas consultas do sistema."
  );
  fecharModal();
  renderizarPatrimonios();
}

window.reativarPatrimonio = reativarPatrimonio;

// Compatibilidade temporária com chamadas antigas externas.
async function excluirPatrimonio(){
  return inativarPatrimonio();
}

window.inativarPatrimonio = inativarPatrimonio;



let atlasEtiquetaPronta = false;
let atlasEtiquetaToken = 0;
let atlasEtiquetaTimer = null;

function atlasAvisoEtiqueta(mensagem){
  if(typeof window.AtlasDialog?.alert === "function"){
    window.AtlasDialog.alert({ titulo:"Etiqueta", mensagem, tipo:"aviso" });
    return;
  }
  alert(mensagem);
}

function atlasDefinirEstadoImpressao(pronta, texto){
  atlasEtiquetaPronta = Boolean(pronta);
  const botao = document.getElementById("btnImprimirEtiquetaOficial");
  const status = document.getElementById("statusEtiquetaOficial");

  if(botao){
    botao.disabled = !atlasEtiquetaPronta;
    botao.setAttribute("aria-busy", atlasEtiquetaPronta ? "false" : "true");
    botao.innerHTML = atlasEtiquetaPronta
      ? "🖨 Imprimir etiqueta"
      : "⏳ Carregando etiqueta...";
  }

  if(status){
    status.textContent = texto || (atlasEtiquetaPronta ? "Prévia pronta para impressão." : "Carregando configuração e QR Code...");
    status.classList.toggle("pronto", atlasEtiquetaPronta);
  }
}

/* =========================================================
   ATLAS QR LOCAL — CARREGAMENTO E PRÉ-GERAÇÃO
   O patrimônio já aquece o QR depois do cadastro, sem atrasar o salvamento.
========================================================= */
let atlasQRCodeCarregandoPromise=null;
function atlasCarregarScriptLocal(src,id){
  return new Promise((resolve,reject)=>{
    if(id&&document.getElementById(id)){
      const existente=document.getElementById(id);
      if(existente.dataset.carregado==="1")return resolve();
      existente.addEventListener("load",resolve,{once:true});
      existente.addEventListener("error",reject,{once:true});
      return;
    }
    const script=document.createElement("script");
    script.src=src;
    if(id)script.id=id;
    script.onload=()=>{script.dataset.carregado="1";resolve();};
    script.onerror=()=>reject(new Error("Não foi possível carregar "+src));
    document.head.appendChild(script);
  });
}
async function atlasGarantirQRCodeLocal(){
  if(window.AtlasQRCode)return window.AtlasQRCode;
  if(atlasQRCodeCarregandoPromise)return atlasQRCodeCarregandoPromise;
  atlasQRCodeCarregandoPromise=(async()=>{
    if(!window.AtlasQRCodeCore){
      await atlasCarregarScriptLocal("./JS/atlasQRCode/qrcode.min.js?v=1.0.0","atlasQRCodeCoreScript");
    }
    if(!window.AtlasQRCode){
      await atlasCarregarScriptLocal("./JS/atlasQRCode.js?v=1.0.0","atlasQRCodeScript");
    }
    return window.AtlasQRCode;
  })();
  return atlasQRCodeCarregandoPromise;
}
async function atlasPreGerarQRCodePatrimonio(codigo){
  if(!codigo)return null;
  const QR=await atlasGarantirQRCodeLocal();
  return QR.preGerar(codigo,{tamanho:220,nivel:"M"});
}

document.addEventListener("DOMContentLoaded",()=>{
  atlasGarantirQRCodeLocal().catch(error=>console.warn("Atlas QR local não pré-carregado.",error));
});

function imprimirEtiqueta(){
  if(!usuarioTemPermissao("PATRIMONIO_IMPRIMIR")){
    atlasAvisoEtiqueta("Você não tem permissão para imprimir etiqueta.");
    return;
  }

  if(!patrimonioSelecionado){
    atlasAvisoEtiqueta("Selecione um patrimônio.");
    return;
  }

  abrirModalEtiquetaBDR();
}

function bdrCodigoEtiquetaAtual(){
  const p = patrimonioSelecionado || {};
  return p.codigo_qr || p.codigo_antigo || "";
}

function bdrUrlEtiquetaAtual(){
  const p = patrimonioSelecionado || {};
  const codigo = bdrCodigoEtiquetaAtual();
  if(!codigo) return "";

  const params = new URLSearchParams({
    id: codigo,
    local: p.localizacao || p.obra_nome || "SEM OBRA",
    item: p.nome_bem || "ITEM"
  });

  if(p.obra_id) params.set("obra_id", p.obra_id);
  return "etiqueta-impressao.html?" + params.toString();
}

window.addEventListener("message", event => {
  if(event.origin !== location.origin) return;
  if(event.data?.tipo !== "ATLAS_ETIQUETA_PRONTA") return;

  const frame = document.getElementById("bdrEtiquetaFrame");
  if(!frame || event.source !== frame.contentWindow) return;

  clearTimeout(atlasEtiquetaTimer);
  atlasDefinirEstadoImpressao(true, "Prévia pronta. Confira e clique em imprimir.");
});

function abrirModalEtiquetaBDR(){
  const codigo = bdrCodigoEtiquetaAtual();
  if(!codigo){
    atlasAvisoEtiqueta("Esse patrimônio não possui código para imprimir etiqueta.");
    return;
  }

  const modal = document.getElementById("modalEtiquetaBg");
  const frame = document.getElementById("bdrEtiquetaFrame");
  if(!modal || !frame){
    atlasAvisoEtiqueta("A área de impressão não foi carregada corretamente.");
    return;
  }

  atlasEtiquetaToken += 1;
  const tokenAtual = atlasEtiquetaToken;
  clearTimeout(atlasEtiquetaTimer);
  atlasDefinirEstadoImpressao(false, "Carregando configuração oficial da etiqueta...");

  frame.onload = () => {
    if(tokenAtual !== atlasEtiquetaToken) return;
    atlasDefinirEstadoImpressao(false, "Gerando QR Code local...");

    // Fallback seguro: normalmente o postMessage chega em poucos milissegundos.
    atlasEtiquetaTimer = setTimeout(() => {
      if(tokenAtual !== atlasEtiquetaToken) return;
      try{
        const doc = frame.contentDocument;
        const qr = doc?.getElementById("qr");
        const pronto = doc?.body?.classList.contains("ready") &&
          String(qr?.src || "").startsWith("data:image/png");
        if(pronto){
          atlasDefinirEstadoImpressao(true, "Prévia pronta. Confira e clique em imprimir.");
        }else{
          atlasDefinirEstadoImpressao(false, "QR local ainda não ficou pronto. Feche e tente novamente.");
        }
      }catch(e){
        atlasDefinirEstadoImpressao(false, "Não foi possível confirmar a prévia.");
      }
    }, 2000);
  };

  frame.onerror = () => {
    if(tokenAtual !== atlasEtiquetaToken) return;
    atlasDefinirEstadoImpressao(false, "Falha ao carregar a etiqueta.");
    atlasAvisoEtiqueta("Não foi possível carregar a prévia. A impressão foi bloqueada.");
  };

  frame.src = bdrUrlEtiquetaAtual() + "&preview=1&t=" + Date.now();
  modal.classList.add("ativo");
}

function fecharModalEtiqueta(){
  atlasEtiquetaToken += 1;
  clearTimeout(atlasEtiquetaTimer);
  atlasDefinirEstadoImpressao(false, "Prévia encerrada.");
  document.getElementById("modalEtiquetaBg")?.classList.remove("ativo");
}

function imprimirEtiquetaModalBDR(){
  if(!atlasEtiquetaPronta){
    atlasAvisoEtiqueta("A etiqueta ainda está carregando. Aguarde a mensagem “Prévia pronta”.");
    return;
  }

  const frame = document.getElementById("bdrEtiquetaFrame");
  if(!frame || !frame.contentWindow){
    atlasDefinirEstadoImpressao(false, "Prévia indisponível.");
    atlasAvisoEtiqueta("A prévia da etiqueta não está disponível.");
    return;
  }

  try{
    atlasDefinirEstadoImpressao(false, "Enviando etiqueta para a impressora...");
    frame.contentWindow.focus();
    frame.contentWindow.print();

    setTimeout(() => {
      fecharModalEtiqueta();
    }, 700);
  }catch(error){
    console.error("ATLAS: falha ao imprimir etiqueta", error);
    atlasDefinirEstadoImpressao(false, "Falha na impressão.");
    atlasAvisoEtiqueta("Não foi possível imprimir a etiqueta. Tente novamente.");
  }
}

document.addEventListener("keydown", event => {
  const modal = document.getElementById("modalEtiquetaBg");
  if(!modal?.classList.contains("ativo")) return;

  if(event.key === "Escape"){
    event.preventDefault();
    event.stopPropagation();
    fecharModalEtiqueta();
    return;
  }

  if(event.key === "Enter"){
    event.preventDefault();
    event.stopPropagation();
    imprimirEtiquetaModalBDR();
  }
});


// Fecha o modal aberto com ESC.
// A etiqueta/configuração/lote possuem seus próprios controles; aqui cuidamos
// dos modais principais do Patrimônio, do mais interno para o mais externo.
document.addEventListener("keydown", event => {
  if(event.key !== "Escape") return;

  const visivel = id => {
    const el = document.getElementById(id);
    if(!el) return false;
    const estilo = getComputedStyle(el);
    return estilo.display !== "none" && estilo.visibility !== "hidden";
  };

  if(visivel("modalFecharManutencaoBg")){
    event.preventDefault();
    fecharModalFecharManutencao();
    return;
  }

  if(visivel("modalManutencaoBg")){
    event.preventDefault();
    fecharModalManutencao();
    return;
  }

  if(visivel("modalEdicaoBg")){
    event.preventDefault();
    fecharEdicao();
    return;
  }

  if(visivel("modalBg")){
    event.preventDefault();
    fecharModal();
  }
});


function montarCamposEdicaoPorTipo(){
  const tipo = valor("edit_tipo_item") || String(patrimonioSelecionado?.tipo_item || "");
  const box = document.getElementById("editCamposExtras");
  if(!box) return;

  box.innerHTML = "";

  if(
    tipo === "ELETRONICO" ||
    tipo === "FERRAMENTA" ||
    tipo === "ELETRODOMESTICO" ||
    tipo === "INFORMATICA" ||
    tipo === "EQUIPAMENTO"
  ){
    box.innerHTML = `
      <input id="edit_marca" placeholder="Marca">
      <input id="edit_modelo" placeholder="Modelo">
      <input id="edit_numero_serie" name="atlas_identificador_edicao" autocomplete="off" spellcheck="false" placeholder="Número de série">
    `;
  }

  if(tipo === "VEICULO"){
    box.innerHTML = `
      <input id="edit_placa" placeholder="Placa">
      <input id="edit_renavam" placeholder="RENAVAM">
      <input id="edit_chassi" placeholder="Chassi">
      <input id="edit_marca" placeholder="Marca">
      <input id="edit_modelo" placeholder="Modelo">
      <input id="edit_cor" placeholder="Cor">
      <input id="edit_ano_fabricacao" placeholder="Ano fabricação">
      <input id="edit_ano_modelo" placeholder="Ano modelo">
      <input id="edit_combustivel" placeholder="Combustível">
      <input id="edit_horimetro" placeholder="KM / Horímetro">
    `;
  }

  if(tipo === "MAQUINA"){
    box.innerHTML = `
      <input id="edit_marca" placeholder="Marca">
      <input id="edit_modelo" placeholder="Modelo">
      <input id="edit_numero_serie" name="atlas_identificador_edicao" autocomplete="off" spellcheck="false" placeholder="Número de série">
      <input id="edit_potencia" placeholder="Potência">
      <input id="edit_horimetro" placeholder="Horímetro">
      <input id="edit_combustivel" placeholder="Combustível">
      <input id="edit_ano_fabricacao" placeholder="Ano fabricação">
      <input id="edit_ano_modelo" placeholder="Ano modelo">
    `;
  }

  if(tipo === "MOBILIARIO"){
    box.innerHTML = `
      <textarea id="edit_descricao" class="atlas-campo-largo" placeholder="Descrição detalhada do imobilizado"></textarea>
      <input id="edit_marca" placeholder="Marca / fabricante">
      <input id="edit_modelo" placeholder="Modelo">
      <input id="edit_numero_serie" name="atlas_identificador_edicao" autocomplete="off" spellcheck="false" placeholder="Número de série, patrimônio do fabricante ou identificação">
      <input id="edit_data_compra" type="date" title="Data de aquisição">
      <input id="edit_responsavel" placeholder="Responsável pelo bem">
      <input id="edit_departamento" placeholder="Departamento / setor">
      <input id="edit_endereco_estoque" placeholder="Localização detalhada">
    `;
  }

  if(tipo === "MATERIAL_APOIO"){
    box.innerHTML = `
      <input id="edit_marca" placeholder="Marca/Fabricante">
      <input id="edit_modelo" placeholder="Modelo/Descrição">
      <input id="edit_numero_serie" name="atlas_identificador_edicao" autocomplete="off" spellcheck="false" placeholder="Número de série">
    `;
  }

  if(tipo === "OUTRO"){
    box.innerHTML = `
      <input id="edit_tipo_outro" placeholder="Descreva o tipo do ativo">
      <input id="edit_marca" placeholder="Marca/Fabricante">
      <input id="edit_modelo" placeholder="Modelo/Descrição">
      <input id="edit_numero_serie" name="atlas_identificador_edicao" autocomplete="off" spellcheck="false" placeholder="Número de série">
    `;
  }
}

function bdrSetValorCampo(id, valorCampo){
  const el = document.getElementById(id);
  if(el) el.value = valorCampo || "";
}

function bdrEstadoParaSelect(estado){
  const v = String(estado || "").toUpperCase().trim();
  if(["1","NOVO","OTIMO","ÓTIMO"].includes(v)) return "OTIMO";
  if(["3","REGULAR"].includes(v)) return "REGULAR";
  if(["4","5","RUIM","INSERVIVEL","INSERVÍVEL"].includes(v)) return "RUIM";
  return "BOM";
}

function abrirEdicao(){

  if(!usuarioTemPermissao("PATRIMONIO_EDITAR")){
    alert("Você não tem permissão para editar patrimônio.");
    return;
  }

  if(!patrimonioSelecionado){
    alert("Selecione um patrimônio.");
    return;
  }

  bdrSetValorCampo("edit_nome_bem", patrimonioSelecionado.nome_bem || "");
  bdrSetValorCampo("edit_tipo_item", patrimonioSelecionado.tipo_item || "");
  bdrSetValorCampo("edit_estado_conservacao", bdrEstadoParaSelect(patrimonioSelecionado.estado_conservacao));

  bdrSetValorCampo("edit_valor_bem",
    patrimonioSelecionado.valor_bem
      ? Number(patrimonioSelecionado.valor_bem).toLocaleString("pt-BR", {
          minimumFractionDigits:2,
          maximumFractionDigits:2
        })
      : ""
  );

  bdrSetValorCampo("edit_codigo_antigo", patrimonioSelecionado.codigo_antigo || "");
  bdrSetValorCampo("edit_ncm", patrimonioSelecionado.ncm || "");
  bdrSetValorCampo("edit_numero_nfe", patrimonioSelecionado.numero_nfe || "");
  bdrSetValorCampo("edit_observacao", patrimonioSelecionado.observacao || "");
  bdrSetValorCampo("motivo_correcao", "");

  montarCamposEdicaoPorTipo();

  bdrSetValorCampo("edit_tipo_outro", patrimonioSelecionado.tipo_outro || "");
  bdrSetValorCampo("edit_marca", patrimonioSelecionado.marca || "");
  bdrSetValorCampo("edit_modelo", patrimonioSelecionado.modelo || "");
  bdrSetValorCampo("edit_numero_serie", patrimonioSelecionado.numero_serie || "");
  bdrSetValorCampo("edit_descricao", patrimonioSelecionado.descricao || "");
  atlasFiscalCarregar("edit_", patrimonioSelecionado);
  bdrSetValorCampo("edit_data_compra", patrimonioSelecionado.data_compra || "");
  bdrSetValorCampo("edit_responsavel", patrimonioSelecionado.responsavel || "");
  bdrSetValorCampo("edit_departamento", patrimonioSelecionado.departamento || "");
  bdrSetValorCampo("edit_endereco_estoque", patrimonioSelecionado.endereco_estoque || "");
  bdrSetValorCampo("edit_placa", patrimonioSelecionado.placa || "");
  bdrSetValorCampo("edit_renavam", patrimonioSelecionado.renavam || "");
  bdrSetValorCampo("edit_chassi", patrimonioSelecionado.chassi || "");
  bdrSetValorCampo("edit_cor", patrimonioSelecionado.cor || "");
  bdrSetValorCampo("edit_combustivel", patrimonioSelecionado.combustivel || "");
  bdrSetValorCampo("edit_potencia", patrimonioSelecionado.potencia || "");
  bdrSetValorCampo("edit_ano_fabricacao", patrimonioSelecionado.ano_fabricacao || "");
  bdrSetValorCampo("edit_ano_modelo", patrimonioSelecionado.ano_modelo || "");
  bdrSetValorCampo("edit_horimetro", patrimonioSelecionado.horimetro || patrimonioSelecionado.quilometragem || "");

  document.getElementById("modalEdicaoBg").style.display = "flex";
  atlasNcmResetar("edit_");
  if(!valor("edit_ncm"))void atlasNcmPesquisar("edit_");
}

function fecharEdicao(){
  atlasNcmResetar("edit_");
  document.getElementById("modalEdicaoBg").style.display = "none";
}

async function salvarEdicaoPatrimonio(){

  if(!usuarioTemPermissao("PATRIMONIO_EDITAR")){
    alert("Você não tem permissão para salvar edição de patrimônio.");
    return;
  }

  if(!patrimonioSelecionado){
    alert("Selecione um patrimônio.");
    return;
  }

  const motivo = valor("motivo_correcao");

  if(!motivo || motivo.length < 5){
    alert("Informe o motivo da correção cadastral.");
    return;
  }

  if(!await atlasValidarDadosFiscais("edit_")) return;
  const tipoEditado = valor("edit_tipo_item") || patrimonioSelecionado.tipo_item;

  const dadosAtualizados = {
    nome_bem: valor("edit_nome_bem"),
    tipo_item: tipoEditado || null,
    tipo_outro: valor("edit_tipo_outro") || null,
    valor_bem: moedaParaNumero(valor("edit_valor_bem")),
    estado_conservacao: valor("edit_estado_conservacao") || "BOM",
    marca: valor("edit_marca") || null,
    modelo: valor("edit_modelo") || null,
    numero_serie: valor("edit_numero_serie") || null,
    descricao: valor("edit_descricao") || null,
    fornecedor: valor("edit_fornecedor") || null,
    data_compra: valor("edit_data_compra") || null,
    responsavel: valor("edit_responsavel") || null,
    departamento: valor("edit_departamento") || null,
    endereco_estoque: valor("edit_endereco_estoque") || null,
    placa: valor("edit_placa") || null,
    renavam: valor("edit_renavam") || null,
    chassi: valor("edit_chassi") || null,
    cor: valor("edit_cor") || null,
    combustivel: valor("edit_combustivel") || null,
    potencia: valor("edit_potencia") || null,
    ano_fabricacao: valor("edit_ano_fabricacao") ? parseInt(valor("edit_ano_fabricacao")) : null,
    ano_modelo: valor("edit_ano_modelo") ? parseInt(valor("edit_ano_modelo")) : null,
    horimetro: moedaParaNumero(valor("edit_horimetro")),
    quilometragem: moedaParaNumero(valor("edit_horimetro")),
    codigo_antigo: valor("edit_codigo_antigo") || null,
    ncm: valor("edit_ncm") || null,
    numero_nfe: valor("edit_numero_nfe") || null,
    ...atlasFiscalDados("edit_"),
    observacao: valor("edit_observacao") || null
  };

  const podeContinuarDuplicidadeEdicao = await bdrVerificarDuplicidadePatrimonio({
    id: patrimonioSelecionado.id,
    nome_bem: dadosAtualizados.nome_bem,
    tipo_item: dadosAtualizados.tipo_item,
    placa: dadosAtualizados.placa,
    renavam: dadosAtualizados.renavam,
    chassi: dadosAtualizados.chassi,
    codigo_antigo: dadosAtualizados.codigo_antigo,
    marca: dadosAtualizados.marca,
    modelo: dadosAtualizados.modelo,
    obra_id: patrimonioSelecionado.obra_id || null
  }, { confirmar:true });

  if(!podeContinuarDuplicidadeEdicao) return;

  if(patrimonioOffline()){
    await salvarOperacaoPatrimonioOffline("update", "patrimonio", dadosAtualizados, {
      filtro:{ id: patrimonioSelecionado.id }
    });

    await salvarOperacaoPatrimonioOffline("insert", "movimentacoes", [{
      patrimonio_id: patrimonioSelecionado.id,
      empresa_id: patrimonioSelecionado.empresa_id,
      obra_origem_id: patrimonioSelecionado.obra_id,
      obra_destino_id: patrimonioSelecionado.obra_id,
      tipo: "CORRECAO_CADASTRAL",
      status_anterior: patrimonioSelecionado.status,
      status_novo: patrimonioSelecionado.status,
      observacao: motivo,
      usuario: usuarioAtual()?.nome || "Usuário não identificado",
      data_movimentacao: new Date().toISOString()
    }]);

    patrimonios = patrimonios.map(p =>
      Number(p.id) === Number(patrimonioSelecionado.id)
        ? {...p, ...dadosAtualizados, __offline_pendente:true}
        : p
    );

    alert("📦 Sem internet. Correção salva no aparelho e será sincronizada quando a internet voltar.");

    fecharEdicao();
    fecharModal();
    renderizarPatrimonios();
    return;
  }

  const respEdicao = await bdrAtualizarPrimeiroNoTablet(
    "patrimonio",
    { id: patrimonioSelecionado.id },
    dadosAtualizados,
    { acao:"CORRECAO_CADASTRAL_PATRIMONIO", motivo }
  );

  if(respEdicao.error){
    console.error(respEdicao.error);
    alert(respEdicao.error.message || "Erro ao salvar correção.");
    return;
  }

  patrimonios = patrimonios.map(p =>
    Number(p.id) === Number(patrimonioSelecionado.id)
      ? {...p, ...dadosAtualizados, ...(respEdicao.data?.[0] || {}), __offline_pendente:!!respEdicao.offlineFirst}
      : p
  );

  const historicoGravado = await gravarMovimentacao({
    patrimonio_id: patrimonioSelecionado.id,
    empresa_id: patrimonioSelecionado.empresa_id,
    obra_origem_id: patrimonioSelecionado.obra_id,
    obra_destino_id: patrimonioSelecionado.obra_id,
    tipo: "CORRECAO_CADASTRAL",
    status_anterior: patrimonioSelecionado.status,
    status_novo: patrimonioSelecionado.status,
    observacao: motivo
  });

  if(respEdicao.offlineFirst){
    bdrAvisoSalvoTablet("Correção cadastral salva offline. Será sincronizada automaticamente quando a internet voltar.");
  }else if(historicoGravado){
    atlasAvisoPatrimonio(
      "Patrimônio atualizado",
      "Dados e histórico da alteração salvos com sucesso."
    );
  }

  fecharEdicao();
  fecharModal();
  renderizarPatrimonios();
}

async function iniciar(){
  // Antes de aplicar permissões ou montar a lista de obras, atualiza o
  // contexto do usuário autenticado a partir da fonte oficial. Assim,
  // alterações de obras/permissões feitas por um administrador passam a
  // valer no próximo carregamento do módulo sem depender de logout/cache.
  const motor=atlasPatMotorCentral();
  if(motor?.confirmarPerfil && usuarioAtual()?.auth_user_id && navigator.onLine!==false){
    try{
      await motor.confirmarPerfil();
      atlasPatMotorConfirmado=motor;
    }catch(_){
      // Não transformar uma falha de autenticação em acesso por cache.
      atlasPatValidacaoCentralFalhou=true;
      atlasPatAcessoNegado=true;
      patrimonios=[];
      const lista=document.getElementById("lista");
      if(lista){
        lista.textContent="Não foi possível confirmar sua sessão. Recarregue a página para tentar novamente.";
        lista.inert=false;
        lista.removeAttribute("aria-busy");
      }
      return;
    }
  }else if(window.BDRAcessoObras?.sincronizarUsuarioAtual){
    await window.BDRAcessoObras.sincronizarUsuarioAtual();
  }

  if(!bloquearPatrimonioSemPermissaoBDR()) return;
  aplicarMenuPorPermissaoBDR();

  carregarUsuarioTopo();

  if(!db()){
    console.warn("Supabase não carregado. Tentando cache local.");
  }

  const inicio=performance.now();
  atlasTemposPatrimonio={};
  const [onlineReal] = await Promise.all([patrimonioOnlineReal(),atlasCarregarEscoposPatrimonio()]);
  atlasTemposPatrimonio.escopo_e_conexao_ms=Math.round(performance.now()-inicio);

  if(!onlineReal){
    BDR_PATRIMONIO_ONLINE_REAL = false;
    mostrarAvisoModoOffline();
  }

  const prepararObras=(async()=>{
  await carregarObras(onlineReal,true);

  if(usuarioPodeLancarQualquerObra()){
    const obraSalva = localStorage.getItem("obraAtivaId");
    const travada = localStorage.getItem("obraTravada");

    if(obraSalva && travada === "SIM"){
      const existe = obras.find(
        o => String(o.id) === String(obraSalva)
      );

      if(existe){
        window.obraAtiva = existe;
        window.obraTravada = true;
        document.getElementById("obraSelect").value = obraSalva;
      }else if(BDR_PATRIMONIO_ONLINE_REAL){
        // Seleção persistida não existe mais na lista autorizada e atualizada.
        window.obraAtiva = null;
        window.obraTravada = false;
        localStorage.removeItem("obraAtivaId");
        localStorage.removeItem("obraTravada");
      }
    }
  }else{
    localStorage.removeItem("obraAtivaId");
    localStorage.removeItem("obraTravada");
    aplicarRegraObraLancamentoBDR();
  }

  atualizarVisualTrava();
  if(!usuarioPodeLancarQualquerObra()) aplicarRegraObraLancamentoBDR();
  atlasCompactarObraPatrimonio();
  aplicarPermissoesTela();
  aplicarMenuPorPermissaoBDR();
  window.atlasSincronizarCombosPatrimonio?.();
  const buscaObra=document.getElementById("obraBusca");
  if(buscaObra) buscaObra.placeholder=idsObrasAtuacaoUsuarioBDR().length===0 && !usuarioPodeVerTodasObras() ? "Nenhuma obra autorizada" : "Digite o codigo ou nome da obra...";
  document.getElementById("cardObraLancamento")?.removeAttribute("data-obras-pendentes");
  document.documentElement.classList.remove("atlas-previa-obra-unica");
  document.getElementById("cardEntradaPatrimonio")?.removeAttribute("inert");
  document.getElementById("cardBuscaPatrimonio")?.removeAttribute("inert");

  atlasTemposPatrimonio.obras_ms=Math.round(performance.now()-inicio);
  })();

  // Quando a notificação for clicada, abre diretamente o patrimônio excluído.
  const parametros = new URLSearchParams(window.location.search);
  const abrirInativoId = parametros.get("patrimonio");
  const filtroUrl = String(parametros.get("filtro") || "").toUpperCase();

  if(filtroUrl === "INATIVO" && atlasPodeVerInativos()){
    atlasMostrarInativos = true;
    const filtroStatus = document.getElementById("filtroStatus");
    if(filtroStatus) filtroStatus.value = "INATIVO";
  }

  await carregarPatrimonios(onlineReal,{inicial:true,antesRenderizar:prepararObras});
  atlasTemposPatrimonio.total_apos_sessao_ms=Math.round(performance.now()-inicio);
  await Promise.all([atlasCarregarCatalogoGlobalPatrimonio(),carregarManutencoesPatrimonio()]);
  aplicarPermissoesTela();

  if(abrirInativoId && atlasMostrarInativos && atlasPodeVerInativos()){
    await abrirModal(abrirInativoId);
  }
}


async function bdrTentarSincronizarPendenciasPatrimonio(){
  if(atlasPatSyncEmCurso)return;
  atlasPatSyncEmCurso=true;
  try{
    const onlineReal = await patrimonioOnlineReal();
    if(!onlineReal) return;
    if(typeof BDRSyncCenter?.atualizar === "function"){
      await BDRSyncCenter.atualizar();
    }

    if(typeof BDRSync?.sincronizar === "function"){
      await BDRSync.sincronizar();
    }

    if(typeof sincronizarOffline === "function"){
      await sincronizarOffline();
    }

    await carregarPatrimonios(undefined,{silenciosa:atlasPatPaginaOnline});
    await Promise.all([atlasCarregarCatalogoGlobalPatrimonio(),carregarManutencoesPatrimonio()]);
  }catch(e){
    console.warn("Patrimônio: tentativa de sincronização automática falhou:", e);
  }finally{atlasPatSyncEmCurso=false;}
}

// Reconsulta leve da página autorizada; não baixa a base inteira, não sincroniza
// fila offline e não substitui a tela durante a edição ou seleção em lote.
function atlasPatPodeAtualizarSilencioso(emConsulta=false,duranteSync=false){
  if(document.hidden||window.frameElement?.getAttribute("aria-hidden")==="true")return false;
  if(!atlasPatPaginaOnline||!atlasPatAuthUid||!atlasPatSessao||atlasPatAcessoNegado||patrimonioOffline()||!bdrPatrimonioOnlineLocalRapido())return false;
  if((!emConsulta&&atlasPatConsultaAbort)||bdrBuscaPatrimonioTimer||bdrModoSelecaoEtiquetas||bdrSelecaoGlobalEmCurso)return false;
  if(!emConsulta&&!duranteSync&&atlasPatSyncEmCurso)return false;
  const modal=document.getElementById("modalBg");
  if(modal&&getComputedStyle(modal).display!=="none")return false;
  const lista=document.getElementById("lista");
  if(!lista||lista.contains(document.activeElement))return false;
  return !patrimonios.some(p=>p.__offline_pendente);
}
function atlasPatAtualizarSilencioso(){
  if(!atlasPatPodeAtualizarSilencioso()||Date.now()-atlasPatUltimaConsultaEm<1800)return;
  void atlasPatConsultarPagina({silenciosa:true});
}
window.addEventListener("atlas:ativar",atlasPatAtualizarSilencioso);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)atlasPatAtualizarSilencioso();});
setInterval(atlasPatAtualizarSilencioso,6000);

function bdrPatrimonioOnlineLocalRapido(){
  // Não consulta Supabase aqui. Evita flood offline.
  if(navigator.onLine === false) return false;

  if(typeof window.bdrOnline === "function"){
    try{
      return window.bdrOnline() !== false;
    }catch(e){
      return navigator.onLine !== false;
    }
  }

  return navigator.onLine !== false;
}

window.addEventListener("offline", () => {
  BDR_PATRIMONIO_ONLINE_REAL = false;
  window.BDR_PATRIMONIO_ONLINE_REAL = false;
  void atlasPatCarregarOffline();
  mostrarAvisoModoOffline();
});

window.addEventListener("online", () => {
  if(typeof window.bdrResetOnlineReal === "function"){
    try{ window.bdrResetOnlineReal(); }catch(e){}
  }
  setTimeout(bdrTentarSincronizarPendenciasPatrimonio, 1200);
});

setInterval(async () => {
  // Regra limpa: offline não chama bdrOnlineReal nem Supabase.
  if(!bdrPatrimonioOnlineLocalRapido()){
    BDR_PATRIMONIO_ONLINE_REAL = false;
    window.BDR_PATRIMONIO_ONLINE_REAL = false;
    mostrarAvisoModoOffline();
    if(typeof BDRSyncCenter?.atualizar === "function"){
      BDRSyncCenter.atualizar();
    }
    return;
  }

  await bdrTentarSincronizarPendenciasPatrimonio();
}, 30000);

iniciar().catch(erro=>{
  console.error("Patrimônio: falha na inicialização.",erro);
  const lista=document.getElementById("lista");
  if(lista) lista.textContent="Não foi possível inicializar o Patrimônio. Recarregue a página para tentar novamente.";
});

// Interface oficial do módulo Patrimônio para Remessas, Histórico e demais módulos integrados.
// A memória contém os itens visitados e selecionados; a listagem online usa a RPC.
window.AtlasPatrimonioAPI = Object.freeze({
  listar: () => patrimonios,
  todosFiltrados: atlasPatTodosFiltrados,
  obras: () => obras,
  destinosTransferencia: () => [...atlasObrasTransferenciaCarregadas],
  selecionado: () => patrimonioSelecionado,
  recarregar: () => carregarPatrimonios(),
  renderizar: () => renderizarPatrimonios(),
  desempenho: () => ({...atlasTemposPatrimonio})
});

/* =========================================================
   COMBOBOX PESQUISÁVEL DOS FILTROS DO PATRIMÔNIO
   Mantém os <select> originais como fonte de verdade.
   Assim não quebramos filtros, permissões ou rotinas existentes.
   ========================================================= */
(function(){
  const IDS = ["filtroObra","filtroStatus","filtroTipo","filtroUsuario"];

  function textoOpcaoSelecionada(select){
    const op = select?.options?.[select.selectedIndex];
    return op ? String(op.textContent || "").trim() : "";
  }

  function opcoesVisiveis(select){
    return [...(select?.options || [])].filter(op => !op.hidden && !op.disabled);
  }

  function fecharCombo(combo){
    combo.classList.remove("aberto");
    combo.querySelector(".atlas-combo-input")?.setAttribute("aria-expanded", "false");
    sincronizarCombo(document.getElementById(combo.dataset.select));
  }

  function fecharTodos(exceto){
    document.querySelectorAll(".atlas-combo.aberto").forEach(c => {
      if(c !== exceto) fecharCombo(c);
    });
  }

  function abrirCombo(combo, select, termo=""){
    if(select.disabled) return;
    fecharTodos(combo);
    combo.classList.add("aberto");
    combo.querySelector(".atlas-combo-input")?.setAttribute("aria-expanded", "true");
    montarMenu(combo, select, termo);
  }

  function montarMenu(combo, select, termo=""){
    const menu = combo.querySelector(".atlas-combo-menu");

    if(!menu) return;

    const normaliza = s => String(s || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();

    const q = normaliza(termo);
    const ops = opcoesVisiveis(select).filter(op => !q || normaliza(op.textContent).includes(q));

    menu.innerHTML = "";

    if(!ops.length){
      const vazio = document.createElement("div");
      vazio.className = "atlas-combo-vazio";
      vazio.textContent = "Nenhuma opção encontrada";
      menu.appendChild(vazio);
      return;
    }

    ops.forEach(op => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "atlas-combo-opcao" + (String(op.value) === String(select.value) ? " ativo" : "");
      btn.textContent = String(op.textContent || "").trim();
      btn.dataset.value = op.value;

      // Não tira o foco do campo ao selecionar com o mouse.
      btn.addEventListener("mousedown", e => e.preventDefault());
      btn.addEventListener("click", () => {
        select.value = op.value;
        fecharCombo(combo);
        select.dispatchEvent(new Event("change", {bubbles:true}));
      });

      menu.appendChild(btn);
    });
  }

  function sincronizarCombo(select){
    const combo = select?._atlasCombo;
    if(!combo) return;
    const input = combo.querySelector(".atlas-combo-input");
    if(!input) return;

    input.value = textoOpcaoSelecionada(select);
    input.disabled = !!select.disabled;
    combo.classList.toggle("desabilitado", !!select.disabled);
  }

  function criarCombo(select){
    if(!select || select._atlasCombo) return;

    select.classList.add("atlas-combo-native");

    const combo = document.createElement("div");
    combo.className = "atlas-combo";
    combo.dataset.select = select.id;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "atlas-combo-input";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", select.options?.[0]?.textContent || select.id);
    input.setAttribute("aria-expanded", "false");

    const menu = document.createElement("div");
    menu.className = "atlas-combo-menu";

    combo.append(input, menu);
    select.parentNode.insertBefore(combo, select);
    select._atlasCombo = combo;

    sincronizarCombo(select);

    // O clique é a única origem da alternância pelo mouse/toque.
    // Foco e clique não podem abrir a mesma lista duas vezes.
    input.addEventListener("click", () => {
      if(input.disabled) return;
      if(combo.classList.contains("aberto")) fecharCombo(combo);
      else abrirCombo(combo, select);
    });

    // A opção genérica (valor vazio) é estado do filtro, não texto de pesquisa.
    // Ao começar a digitar/apagar, remove esse rótulo antes da edição nativa do navegador.
    input.addEventListener("beforeinput", (e) => {
      if(input.disabled || String(select.value || "") !== "") return;

      const rotuloPadrao = textoOpcaoSelecionada(select);
      if(input.value === rotuloPadrao && (
        e.inputType.startsWith("insert") ||
        e.inputType.startsWith("delete")
      )){
        input.value = "";
      }
    });

    // Digitação abre a lista e filtra normalmente.
    input.addEventListener("input", () => {
      if(input.disabled) return;
      abrirCombo(combo, select, input.value);
    });

    // Sem fechamento por blur: a barra de rolagem pode retirar o foco
    // do input sem que o usuário tenha saído do componente.
    input.addEventListener("keydown", e => {
      if(e.key === "Escape"){
        fecharCombo(combo);
      }
      if(e.key === "ArrowDown" && !combo.classList.contains("aberto")){
        e.preventDefault();
        abrirCombo(combo, select);
      }
      if(e.key === "Enter"){
        e.preventDefault();
        if(!combo.classList.contains("aberto")) abrirCombo(combo, select);
        else menu.querySelector(".atlas-combo-opcao")?.click();
      }
    });

    select.addEventListener("change", () => sincronizarCombo(select));

    new MutationObserver(() => {
      sincronizarCombo(select);
      if(combo.classList.contains("aberto")) montarMenu(combo, select, "");
    }).observe(select, {childList:true, subtree:true, attributes:true});

    // disabled pode ser alterado por regra de permissão/obra.
    const obsDisabled = new MutationObserver(() => sincronizarCombo(select));
    obsDisabled.observe(select, {attributes:true, attributeFilter:["disabled"]});
  }

  function iniciar(){
    IDS.forEach(id => criarCombo(document.getElementById(id)));

    // Só fecha ao iniciar interação fora da lista ou mudar o foco
    // para outro componente (Tab). Arrastar a rolagem não fecha.
    const fecharFora = e => fecharTodos(e.target.closest?.(".atlas-combo"));
    document.addEventListener("pointerdown", fecharFora, true);
    document.addEventListener("focusin", fecharFora, true);
    document.addEventListener("keydown", e => {
      if(e.key === "Escape") fecharTodos();
    });
  }

  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", iniciar, {once:true});
  }else{
    iniciar();
  }

  window.atlasSincronizarCombosPatrimonio = function(){
    IDS.forEach(id => sincronizarCombo(document.getElementById(id)));
  };
})();



/* Nome do patrimônio: autocomplete interno removido.
   Mantemos somente o outro modelo de sugestão escolhido para o campo. */
(function removerAutocompleteInternoNomePatrimonio(){
  const campo = document.getElementById("nomeBem") ||
    [...document.querySelectorAll("input")].find(el =>
      /nome do patrimônio/i.test(el.getAttribute("placeholder") || "")
    );
  if(!campo) return;

  campo.removeAttribute("list");

  const removerCaixasDoNome = () => {
    const candidatos = document.querySelectorAll(
      ".sugestoes, .sugestoes-nome, .autocomplete-suggestions, .autocomplete-list, [data-autocomplete-nome]"
    );
    candidatos.forEach(el => {
      if(el.closest(".atlas-combo")) return;
      const rCampo = campo.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const proximoDoCampo =
        Math.abs(r.left - rCampo.left) < Math.max(80, rCampo.width) &&
        r.top >= rCampo.top - 10 &&
        r.top <= rCampo.bottom + 260;
      if(proximoDoCampo) el.remove();
    });
  };

  campo.addEventListener("input", removerCaixasDoNome, true);
  campo.addEventListener("focus", removerCaixasDoNome, true);
})();
