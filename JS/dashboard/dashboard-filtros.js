/* Obras do piloto já identificadas no Atlas (relatórios): Laboratório 999 e SATH 1440.
   O modo de teste é apenas de visualização do Dashboard; nunca concede acesso a obras. */
const OBRAS_PILOTO_DASHBOARD = Object.freeze({"22":"999","33":"1440"});
let incluirObrasTesteDashboard = false;
let idsObrasTesteDashboard = new Set(Object.keys(OBRAS_PILOTO_DASHBOARD));

function identificarObrasTesteDashboard(){
  const ids = new Set(Object.keys(OBRAS_PILOTO_DASHBOARD));
  for(const obra of obras){
    const id = String(obra.id);
    const codigoBruto = String(obra.codigo_obra ?? "").trim();
    const codigo = /^\d+$/.test(codigoBruto) ? String(Number(codigoBruto)) : codigoBruto;
    const nome = normalizarBusca(obra.nome);
    // Não ocultar outra obra se, em outro ambiente, o identificador foi reutilizado.
    if(Object.hasOwn(OBRAS_PILOTO_DASHBOARD,id) && codigo && codigo !== OBRAS_PILOTO_DASHBOARD[id]) ids.delete(id);
    const lab = codigo === "999" && /LABORATORIO|LAB ATLAS|TESTE/.test(nome);
    const sath = codigo === "1440" && /^SATH(?:\s|$)/.test(nome);
    if(lab || sath) ids.add(id);
  }
  idsObrasTesteDashboard = ids;
  // A lista de obras retornada já está limitada pelas permissões do usuário.
  incluirObrasTesteDashboard = somenteObrasTesteDashboard();
  obrasSelecionadasDashboard = obrasSelecionadasDashboard.filter(id => obraVisivelDashboard(id));
  atualizarModoTesteDashboard();
}

function obraVisivelDashboard(id){
  return incluirObrasTesteDashboard || !idsObrasTesteDashboard.has(String(id));
}

// Patrimônio de teste identificado individualmente, inclusive em obra operacional.
const CODIGOS_PATRIMONIOS_TESTE_DASHBOARD = new Set(["PAT-100130027"]);
function patrimonioVisivelDashboard(p){
  if(!obraVisivelDashboard(p.obra_id)) return false;
  return incluirObrasTesteDashboard || ![p.codigo_qr,p.codigo_bem].some(c=>CODIGOS_PATRIMONIOS_TESTE_DASHBOARD.has(String(c??"").trim().toUpperCase()));
}

function somenteObrasTesteDashboard(){
  return obras.length > 0 && obras.every(o=>idsObrasTesteDashboard.has(String(o.id)));
}

function atualizarModoTesteDashboard(){
  const faixa = document.getElementById("dashboardModoTeste");
  const btn = document.getElementById("dashboardToggleTeste");
  const texto = document.getElementById("dashboardModoTesteTexto");
  if(!faixa || !btn || !texto) return;
  const qtd = obras.filter(o=>idsObrasTesteDashboard.has(String(o.id))).length;
  faixa.hidden = !qtd;
  const somenteTeste = somenteObrasTesteDashboard();
  btn.hidden = somenteTeste || !qtd;
  btn.setAttribute("aria-checked", String(incluirObrasTesteDashboard));
  faixa.classList.toggle("modo-teste-ativo",incluirObrasTesteDashboard);
  texto.textContent = somenteTeste ? "Ambiente de teste · obras autorizadas exibidas automaticamente" : incluirObrasTesteDashboard
    ? "Modo de teste ativo · obras de teste incluídas na análise"
    : "Visão operacional · " + (qtd === 1 ? "1 obra de teste oculta" : qtd + " obras de teste ocultas");
}

function alternarModoTesteDashboard(){
  if(!dashboardPrincipalPronto || somenteObrasTesteDashboard() || !obras.some(o=>idsObrasTesteDashboard.has(String(o.id)))) return;
  incluirObrasTesteDashboard = !incluirObrasTesteDashboard;
  obrasSelecionadasDashboard = obrasSelecionadasDashboard.filter(id=>obraVisivelDashboard(id));
  const detalhes=document.getElementById("cardItensAlerta");
  if(detalhes) detalhes.style.display="none";
  atualizarModoTesteDashboard();
  carregarFiltros();
  aplicarFiltros();
}

function nomePeriodoAtual(){
  if(periodoAtual === "ATUAL") return "Atual";
  if(periodoAtual === "15DIAS") return "Últimos 15 dias";
  if(periodoAtual === "30DIAS") return "Últimos 30 dias";
  if(periodoAtual === "MES") return "Este mês";
  if(periodoAtual === "ANO") return "Este ano";
  return "Período selecionado";
}

function aplicarPeriodo(periodo, botao){
  periodoAtual = periodo;
  modoDashboard = "CADASTRO_PERIODO";

  document.querySelectorAll(".pill-btn").forEach(btn => {
    btn.classList.remove("active");
  });

  if(botao){
    botao.classList.add("active");
  }

  carregarFiltros();
  aplicarFiltros();
}

function dataDentroPeriodo(dataTexto){
  if(!dataTexto) return true;

  const data = new Date(String(dataTexto).replace(" ", "T"));

  if(isNaN(data.getTime())){
    return true;
  }

  const agora = new Date();

  const inicioHoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const inicioData = new Date(data.getFullYear(), data.getMonth(), data.getDate());

  if(periodoAtual === "HOJE"){
    return inicioData.getTime() === inicioHoje.getTime();
  }

  if(periodoAtual === "15DIAS"){
    const limite = new Date(inicioHoje);
    limite.setDate(limite.getDate() - 14);
    return inicioData >= limite;
  }

  if(periodoAtual === "30DIAS"){
    const limite = new Date(inicioHoje);
    limite.setDate(limite.getDate() - 29);
    return inicioData >= limite;
  }

  if(periodoAtual === "MES"){
    return data.getFullYear() === agora.getFullYear() &&
           data.getMonth() === agora.getMonth();
  }

  if(periodoAtual === "ANO"){
    return data.getFullYear() === agora.getFullYear();
  }

  return true;
}

function movimentacoesPeriodo(){
  return movimentacoes.filter(m => {
    if(!obraVisivelDashboard(m.obra_origem_id) || !obraVisivelDashboard(m.obra_destino_id)) return false;
    const patrimonio = patrimonioPorIdDashboard.get(String(m.patrimonio_id));
    if(patrimonio && !patrimonioVisivelDashboard(patrimonio)) return false;
    const dentroPeriodo = modoDashboard === "ATUAL"
      ? true
      : dataDentroPeriodo(m.data_movimentacao || m.criado_em);

    const dentroObra = obrasSelecionadasDashboard.length === 0 ||
      obrasSelecionadasDashboard.includes(String(m.obra_origem_id)) ||
      obrasSelecionadasDashboard.includes(String(m.obra_destino_id));

    return dentroPeriodo && dentroObra;
  });
}

/* =========================================================
   BASE OFICIAL DO DASHBOARD
   Patrimônio mostra a posição atual do cadastro.
   O período serve para "Últimas movimentações", não para zerar o total patrimonial.
========================================================= */
function patrimoniosDoPeriodo(){
  return patrimonios.filter(p=>patrimonioVisivelDashboard(p));
}

let cacheBaseDashboard = null;
let cacheFiltroDashboard = null;
function chavePeriodoDashboard(){
  return JSON.stringify([modoDashboard,periodoAtual,incluirObrasTesteDashboard,new Date().toDateString()]);
}
function basePatrimoniosDashboard(){
  const chave = chavePeriodoDashboard();
  if(cacheBaseDashboard?.dados === patrimonios && cacheBaseDashboard.chave === chave) return cacheBaseDashboard.lista;
  const lista = calcularBasePatrimoniosDashboard();
  cacheBaseDashboard = {dados:patrimonios,chave,lista};
  return lista;
}
function calcularBasePatrimoniosDashboard(){
  const base = patrimonios.filter(p=>patrimonioVisivelDashboard(p) && window.AtlasPatrimonial.cadastrado(p));

  if(modoDashboard === "ATUAL"){
    return base;
  }

  return base.filter(p => {
    const data = p.criado_em || p.created_at || p.data_cadastro || p.data_lancamento || p.data_aquisicao || p.data || null;
    if(!data) return false;
    return dataDentroPeriodo(data);
  });
}

function patrimonioPorFiltrosTela(){
  const base = basePatrimoniosDashboard();
  const chave = JSON.stringify([obrasSelecionadasDashboard,tiposSelecionadosDashboard]);
  if(cacheFiltroDashboard?.base === base && cacheFiltroDashboard.chave === chave) return cacheFiltroDashboard.lista;
  const lista = base.filter(p => {
    const passaObra = obrasSelecionadasDashboard.length === 0 ||
      obrasSelecionadasDashboard.includes(String(p.obra_id));

    const tipoAtual = p.tipo_item || "SEM TIPO";
    const passaTipo = tiposSelecionadosDashboard.length === 0 ||
      tiposSelecionadosDashboard.includes(String(tipoAtual));

    return passaObra && passaTipo;
  });
  cacheFiltroDashboard = {base,chave,lista};
  return lista;
}

function aplicarFiltroKPILista(lista){
  return lista.filter(p => {
    if(filtroKPIAtual === "EM_USO") return p.status === "EM_USO";
    if(filtroKPIAtual === "ESTOQUE") return p.status === "ESTOQUE";
    if(filtroKPIAtual === "MANUTENCAO") return p.status === "MANUTENCAO";
    if(filtroKPIAtual === "BAIXADO") return p.status === "BAIXADO";
    if(filtroKPIAtual === "VALOR") return window.AtlasPatrimonial.ativo(p) && valorPatrimonio(p) > 0;
    if(filtroKPIAtual === "SEM_VALOR") return valorPatrimonio(p) <= 0;
    return true;
  });
}

function carregarFiltros(){
  atualizarResumoFiltrosPremium();
  if(document.getElementById("modalObrasFiltro")?.classList.contains("ativo")) renderizarModalObras();
  if(document.getElementById("modalTiposFiltro")?.classList.contains("ativo")) renderizarModalTipos();
}

function atualizarResumoFiltrosPremium(){
  const resumoObras = document.getElementById("resumoObrasFiltro");
  const resumoTipos = document.getElementById("resumoTiposFiltro");
  const modo = document.getElementById("modoDashboardTexto");

  if(resumoObras){
    if(obrasSelecionadasDashboard.length === 0){
      resumoObras.innerText = somenteObrasTesteDashboard() ? "Obras de teste" : incluirObrasTesteDashboard ? "Todas" : "Operacionais";
    }else if(obrasSelecionadasDashboard.length === 1){
      const o = obras.find(x => String(x.id) === String(obrasSelecionadasDashboard[0]));
      resumoObras.innerText = o ? `${o.codigo_obra || ""} ${o.nome || "-"}`.trim() : "1 selecionada";
    }else{
      resumoObras.innerText = `${obrasSelecionadasDashboard.length} selecionadas`;
    }
  }

  if(resumoTipos){
    if(tiposSelecionadosDashboard.length === 0){
      resumoTipos.innerText = "Todos";
    }else if(tiposSelecionadosDashboard.length === 1){
      resumoTipos.innerText = tiposSelecionadosDashboard[0];
    }else{
      resumoTipos.innerText = `${tiposSelecionadosDashboard.length} selecionados`;
    }
  }

  if(modo){
    modo.innerText = modoDashboard === "ATUAL" ? "Modo: Atual" : "Modo: Cadastros";
    modo.classList.toggle("periodo", modoDashboard !== "ATUAL");
  }
}

function abrirModalObras(event){
  if(event) event.stopPropagation();
  renderizarModalObras();
  document.getElementById("modalObrasFiltro")?.classList.add("ativo");
}

function fecharModalObras(){
  document.getElementById("modalObrasFiltro")?.classList.remove("ativo");
}

function abrirModalTipos(event){
  if(event) event.stopPropagation();
  renderizarModalTipos();
  document.getElementById("modalTiposFiltro")?.classList.add("ativo");
}

function fecharModalTipos(){
  document.getElementById("modalTiposFiltro")?.classList.remove("ativo");
}

function limparObrasSelecionadas(){
  obrasSelecionadasDashboard = [];
  renderizarModalObras();
  renderizarModalTipos();
  aplicarFiltros();
}

function limparTiposSelecionados(){
  tiposSelecionadosDashboard = [];
  renderizarModalTipos();
  aplicarFiltros();
}

function selecionarTodasObras(){
  limparObrasSelecionadas();
}

function selecionarTodosTipos(){
  limparTiposSelecionados();
}

function alternarObraDashboard(id){
  id = String(id);
  if(!obraVisivelDashboard(id) || !obras.some(o=>String(o.id)===id)) return;

  if(obrasSelecionadasDashboard.includes(id)){
    obrasSelecionadasDashboard = obrasSelecionadasDashboard.filter(x => x !== id);
  }else{
    obrasSelecionadasDashboard.push(id);
  }

  renderizarModalObras();
  renderizarModalTipos();
  aplicarFiltros();
}

function alternarTipoDashboard(tipo){
  tipo = String(tipo || "SEM TIPO");

  if(tiposSelecionadosDashboard.includes(tipo)){
    tiposSelecionadosDashboard = tiposSelecionadosDashboard.filter(x => x !== tipo);
  }else{
    tiposSelecionadosDashboard.push(tipo);
  }

  renderizarModalTipos();
  aplicarFiltros();
}

function renderizarModalObras(){
  const lista = document.getElementById("listaObrasModal");
  if(!lista) return;

  const busca = normalizarBusca(document.getElementById("buscaObraModal")?.value || "");
  const baseContagem = basePatrimoniosDashboard();
  const baseTotal = patrimonios.filter(p=>patrimonioVisivelDashboard(p) && window.AtlasPatrimonial.cadastrado(p));

  const qtdPorObra = contarPor(baseContagem,p=>String(p.obra_id));
  const totalPorObra = contarPor(baseTotal,p=>String(p.obra_id));
  const obrasComQtd = obras
    .filter(o=>obraVisivelDashboard(o.id))
    .map(o => ({
      ...o,
      qtd: qtdPorObra[String(o.id)] || 0,
      total: totalPorObra[String(o.id)] || 0
    }))
    .filter(o => o.total > 0)
    .filter(o => {
      const txt = normalizarBusca(`${o.codigo_obra || ""} ${o.nome || ""}`);
      return !busca || txt.includes(busca);
    })
    .sort((a,b) => String(a.codigo_obra || a.nome || "").localeCompare(String(b.codigo_obra || b.nome || "")));

  lista.innerHTML = `
    <div class="bdr-filter-option ${obrasSelecionadasDashboard.length === 0 ? "ativo" : ""}" onclick="selecionarTodasObras()">
      <strong>🏢 ${somenteObrasTesteDashboard() ? "OBRAS DE TESTE" : incluirObrasTesteDashboard ? "TODAS" : "OBRAS OPERACIONAIS"}</strong>
      <span>${baseContagem.length}</span>
    </div>
  `;

  obrasComQtd.forEach(o => {
    const ativo = obrasSelecionadasDashboard.includes(String(o.id)) ? "ativo" : "";
    const label = `${o.codigo_obra || ""} - ${o.nome || "-"}`.replace(/^ - /,"").trim() + (idsObrasTesteDashboard.has(String(o.id)) ? " · TESTE" : "");

    lista.innerHTML += `
      <div class="bdr-filter-option ${ativo}" onclick="alternarObraDashboard('${o.id}')">
        <strong>${escapeHtmlBDR(label)}</strong>
        <span>${o.qtd}</span>
      </div>
    `;
  });

  atualizarResumoFiltrosPremium();
}

function renderizarModalTipos(){
  const lista = document.getElementById("listaTiposModal");
  if(!lista) return;

  const busca = normalizarBusca(document.getElementById("buscaTipoModal")?.value || "");
  const base = basePatrimoniosDashboard().filter(p => {
    return obrasSelecionadasDashboard.length === 0 ||
      obrasSelecionadasDashboard.includes(String(p.obra_id));
  });

  const tipos = [...new Set(base.map(p => p.tipo_item || "SEM TIPO"))]
    .sort()
    .filter(t => !busca || normalizarBusca(t).includes(busca))
    .map(t => ({
      tipo:t,
      qtd:base.filter(p => (p.tipo_item || "SEM TIPO") === t).length
    }));

  lista.innerHTML = `
    <div class="bdr-filter-option ${tiposSelecionadosDashboard.length === 0 ? "ativo" : ""}" onclick="selecionarTodosTipos()">
      <strong>🧩 TODOS</strong>
      <span>${base.length}</span>
    </div>
  `;

  tipos.forEach(t => {
    const ativo = tiposSelecionadosDashboard.includes(String(t.tipo)) ? "ativo" : "";
    lista.innerHTML += `
      <div class="bdr-filter-option ${ativo}" onclick="alternarTipoDashboard('${escapeJsBDR(t.tipo)}')">
        <strong>${escapeHtmlBDR(t.tipo)}</strong>
        <span>${t.qtd}</span>
      </div>
    `;
  });

  atualizarResumoFiltrosPremium();
}

function aplicarFiltroKPI(tipo){
  filtroKPIAtual = tipo;

  document.querySelectorAll(".kpi-card").forEach(k => k.classList.remove("active"));
  document.querySelector(`.kpi-card[data-kpi="${tipo}"]`)?.classList.add("active");

  aplicarFiltros();

  if(tipo === "SEM_VALOR"){
    setTimeout(() => mostrarItensAlerta("SEM_VALOR"), 120);
  }

  if(tipo === "ESTOQUE"){
    setTimeout(() => mostrarItensAlerta("ESTOQUE"), 120);
  }

  if(tipo === "MANUTENCAO"){
    setTimeout(() => mostrarItensAlerta("MANUTENCAO"), 120);
  }

  if(tipo === "BAIXADO"){
    setTimeout(() => mostrarItensAlerta("BAIXADO"), 120);
  }

  if(tipo === "EM_USO"){
    setTimeout(() => mostrarItensAlerta("EM_USO"), 120);
  }

  if(tipo === "TODOS"){
    setTimeout(() => mostrarItensAlerta("TODOS"), 120);
  }
}


function aplicarFiltroObraDashboard(obraId){
  if(!obraId || !obraVisivelDashboard(obraId) || (String(obraId)!=="SEM_OBRA" && !obras.some(o=>String(o.id)===String(obraId)))) return;
  obrasSelecionadasDashboard = [String(obraId)];
  renderizarModalObras();
  renderizarModalTipos();
  aplicarFiltros();
  mostrarItensObraRanking(String(obraId), "QTD");
}

function aplicarFiltroTipoDashboard(tipo){
  tipo = String(tipo || "SEM TIPO");
  tiposSelecionadosDashboard = [tipo];
  renderizarModalTipos();
  aplicarFiltros();
  renderizarListaItensDashboard(filtrados, `🧩 Tipo: ${tipo}`);
}

function limparFiltrosDashboard(){
  filtroKPIAtual = "TODOS";
  periodoAtual = "ATUAL";
  modoDashboard = "ATUAL";
  obrasSelecionadasDashboard = [];
  tiposSelecionadosDashboard = [];

  document.querySelectorAll(".kpi-card").forEach(k => k.classList.remove("active"));
  document.querySelector('.kpi-card[data-kpi="TODOS"]')?.classList.add("active");
  document.querySelectorAll(".pill-btn").forEach(btn => btn.classList.remove("active"));

  const card = document.getElementById("cardItensAlerta");
  if(card) card.style.display = "none";

  carregarFiltros();
  aplicarFiltros();
}
