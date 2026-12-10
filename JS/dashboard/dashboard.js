let patrimonios = [];
let manutencoesAtlas = [];
let orcamentosManutencaoAtlas = [];
let preventivasManutencaoAtlas = [];
let historicoManutencaoAtlas = [];
let insightsAtlas = [];
let movimentacoes = [];
let obras = [];
let filtrados = [];
let filtroKPIAtual = "TODOS";
let periodoAtual = "ATUAL";
let modoDashboard = "ATUAL";
let obrasSelecionadasDashboard = [];
let tiposSelecionadosDashboard = [];
let charts = {};
let dashboardPrincipalPronto = false;
let dashboardManutencaoEstado = "aguardando";
let dashboardMovimentacoesEstado = "aguardando";
let dashboardCarregando = false;
let patrimonioPorIdDashboard = new Map();
let obraPorIdDashboard = new Map();

function ir(pagina){ window.location.href = pagina; }
function db(){ return window.client || window.supabaseClient; }
function valor(id){ const el = document.getElementById(id); return el ? String(el.value || "").trim() : ""; }
function usuarioAtual(){
  try{
    const raw = localStorage.getItem("usuario_logado") || localStorage.getItem("usuarioLogado");
    return raw ? JSON.parse(raw) : null;
  }catch(e){
    return null;
  }
}

/* =========================================================
   BDR PATCH SEGURO - PERMISSÕES SEPARADAS
   MENU: DASHBOARD, PATRIMONIO, USUARIOS...
   DADOS: TODAS_OBRAS_VER, PROPRIA_OBRA_VER, VALORES_VER
========================================================= */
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

function usuarioTemPermissaoBDR(permissao, usuario = usuarioAtual()){
  if(!usuario) return false;
  if(usuarioOwnerBDR(usuario)) return true;

  const ps = permissoesUsuarioBDR(usuario);
  const p = String(permissao || "").toUpperCase();

  const aliases = {
    DASHBOARD: "DASHBOARD_VER",
    ENTRADA: "ENTRADA_VER",
    TRIAGEM: "TRIAGEM_VER",
    ESTOQUE: "ESTOQUE_VER",
    PATRIMONIO: "PATRIMONIO_VER",
    EXPEDICAO: "EXPEDICAO_VER",
    RELATORIOS: "RELATORIOS_VER",
    EMPRESAS: "EMPRESAS_VER",
    USUARIOS: "USUARIOS_VER",
    CONFIGURACOES: "CONFIGURACOES_VER",
    VER_TODAS_OBRAS: "TODAS_OBRAS_VER",
    VER_ESTOQUE_PROPRIA_OBRA: "PROPRIA_OBRA_VER",
    VER_VALORES: "VALORES_VER"
  };

  return ps.includes(p) || (aliases[p] && ps.includes(aliases[p]));
}

function bloquearPaginaSemPermissaoBDR(permissao, usuario = usuarioAtual()){
  if(usuarioTemPermissaoBDR(permissao, usuario)) return true;
  console.warn('[Atlas permissões] Dashboard sem DASHBOARD_VER; conteúdo bloqueado.');
  if (window.self === window.top) {
    alert("Você não tem permissão para acessar esta tela.");
  } else {
    document.body.replaceChildren();
    const aviso = document.createElement('p');
    aviso.textContent = 'Acesso ao Dashboard não autorizado.';
    aviso.style.cssText = 'font:16px Arial;padding:32px;color:#991b1b';
    document.body.appendChild(aviso);
  }
  return false;
}

function aplicarMenuPorPermissaoBDR(){
  document.querySelectorAll("[data-permissao]").forEach(el => {
    const permissao = el.getAttribute("data-permissao");
    el.style.display = usuarioTemPermissaoBDR(permissao) ? "" : "none";
  });
}

function usuarioPodeVerTodasObrasBDR(usuario = usuarioAtual()){
  return window.BDRAcessoObras?.podeVerTodasObras(usuario) === true;
}

function idsObrasPermitidasDashboard(usuario = usuarioAtual()){
  return window.BDRAcessoObras?.idsObrasPermitidas(usuario) || [];
}

function usuarioPodeVerPropriaObraBDR(usuario = usuarioAtual()){
  return usuarioTemPermissaoBDR("PROPRIA_OBRA_VER", usuario);
}

function usuarioPodeVerValoresBDR(usuario = usuarioAtual()){
  return usuarioTemPermissaoBDR("VALORES_VER", usuario);
}

function aplicarVisibilidadeValoresBDR(){
  const pode = usuarioPodeVerValoresBDR();
  document.querySelector('[data-kpi="VALOR"]')?.style.setProperty("display", pode ? "" : "none");
  document.querySelector(".valor-principal")?.style.setProperty("display", pode ? "" : "none");
  const graficoValor = document.querySelector(".dash-area-valor");
  if(graficoValor){
    graficoValor.hidden = !pode;
    graficoValor.style.display = pode ? "" : "none";
  }
  const topValor = document.getElementById("topObrasValor")?.closest("section");
  if(topValor) topValor.style.display = pode ? "" : "none";
}
function toggleUserMenu(event){
  if(event) event.stopPropagation();

  const menu = document.getElementById("userDropdown");
  const box = document.getElementById("userMenuTop");

  if(!menu || !box) return;

  menu.classList.toggle("show");
  box.classList.toggle("open");
}

function fecharUserMenu(){
  document.getElementById("userDropdown")?.classList.remove("show");
  document.getElementById("userMenuTop")?.classList.remove("open");
}

function toggleNotificacoes(event){
  if(event) event.stopPropagation();
  document.getElementById("notifDropdown")?.classList.toggle("ativo");
  fecharUserMenu();
}

function fecharNotificacoes(){
  document.getElementById("notifDropdown")?.classList.remove("ativo");
}

function sairSistema(){
  fecharUserMenu();

  if(typeof logout === "function"){
    logout();
    return;
  }

  localStorage.removeItem("usuario_logado");
  localStorage.removeItem("usuarioLogado");
  window.location.href = "login.html";
}

document.addEventListener("click", () => { fecharUserMenu(); fecharNotificacoes(); });
document.addEventListener("keydown", e => {
  if(e.key === "Escape"){ fecharUserMenu(); fecharNotificacoes(); }
});

function moeda(v){
  return Number(v || 0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
}

function moedaCurta(v){
  const n = Number(v || 0);
  if(n >= 1000000) return "R$ " + (n/1000000).toFixed(1).replace(".",",") + "M";
  if(n >= 1000) return "R$ " + (n/1000).toFixed(1).replace(".",",") + "K";
  return moeda(n);
}

/* =========================================================
   VALOR OFICIAL DO PATRIMÔNIO
   Usa valor_bem primeiro. Se não tiver, usa valor_aquisicao.
   Converte número BR tipo "70.000,00" corretamente.
========================================================= */
function numeroBR(v){
  if(v === null || v === undefined || v === "") return 0;

  if(typeof v === "number"){
    return isNaN(v) ? 0 : v;
  }

  let s = String(v).trim();

  if(!s) return 0;

  s = s.replace(/R\$/gi, "").replace(/\s/g, "");

  if(s.includes(",") && s.includes(".")){
    s = s.replace(/\./g, "").replace(",", ".");
  }else if(s.includes(",")){
    s = s.replace(",", ".");
  }

  const n = Number(s);
  return isNaN(n) ? 0 : n;
}

function valorPatrimonio(p){
  return window.AtlasPatrimonial.valor(p) ?? 0;
}

function dataBR(data){
  if(!data) return "-";
  const d = new Date(String(data).replace(" ","T"));
  return isNaN(d.getTime()) ? data : d.toLocaleString("pt-BR");
}

function nomeObraCurto(id){
  const o = obraPorIdDashboard.get(String(id));
  return o ? (o.nome || o.codigo_obra || "-") : "-";
}

function nomePatrimonio(id){
  const p = patrimonioPorIdDashboard.get(String(id));
  return p ? `${p.nome_bem || "-"} | ${p.codigo_qr || "-"}` : "-";
}

function normalizarBusca(txt){
  return String(txt || "")
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function escapeHtmlBDR(str){
  return String(str || "").replace(/[&<>'"]/g, c => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", "'":"&#39;", '"':"&quot;"
  }[c]));
}

function escapeJsBDR(str){
  return String(str || "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function aplicarFiltros(){
  if(!dashboardPrincipalPronto) return;
  const base = patrimonioPorFiltrosTela();
  filtrados = aplicarFiltroKPILista(base);
  atualizarResumoFiltrosPremium();
  atualizarTudo();
}

function atualizarTudo(){
  atualizarKPIs();
  gerarGraficos();
  if(dashboardManutencaoEstado === "pronto") gerarIA();
  gerarAlertas();
  gerarEstoqueNivel();
  if(dashboardMovimentacoesEstado === "pronto") gerarUltimasMov();
  gerarTopObrasValor();
  gerarTopObrasQuantidade();
  const elPeriodo = document.getElementById('periodoSelecionadoTexto');
  if(elPeriodo) elPeriodo.innerText = nomePeriodoAtual();
}

function iniciarDashboard(){
  // O shell valida a sessão antes de abrir o iframe; o acesso direto conserva a validação original.
  if(window.self === window.top && !verificarLogin()) return;
  if(!bloquearPaginaSemPermissaoBDR("DASHBOARD_VER")) return;
  aplicarMenuPorPermissaoBDR();
  aplicarVisibilidadeValoresBDR();
  const lib = document.getElementById("dashboardChartLib");
  if(lib){
    lib.addEventListener("load", () => { if(dashboardPrincipalPronto) gerarGraficos(); });
    lib.addEventListener("error", () => mostrarEstadoGraficosDashboard("Gráficos indisponíveis."));
  }
  carregarDados();
}
iniciarDashboard();
