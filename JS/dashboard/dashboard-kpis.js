let valorPatrimonialExatoVisivel = false;
let valorPatrimonialAtualDashboard = 0;
let listaItensDashboardAtual = [];
let tituloItensDashboardAtual = "";
let paginaItensDashboard = 1;
let tamanhoPaginaItensDashboard = 25;

function baseValorPatrimonialAtivo(){
  return patrimonioPorFiltrosTela().filter(window.AtlasPatrimonial.ativo);
}

function alternarValorPatrimonial(event){
  if(event) event.stopPropagation();
  if(!usuarioPodeVerValoresBDR()) return;
  valorPatrimonialExatoVisivel = !valorPatrimonialExatoVisivel;
  const card = document.querySelector('.kpi-card[data-kpi="VALOR"]');
  if(card) card.classList.toggle('valor-exato', valorPatrimonialExatoVisivel);
  atualizarTextoValorPatrimonial();
}

function atualizarTextoValorPatrimonial(){
  const el = document.getElementById("kpiValor");
  if(!el) return;
  if(!usuarioPodeVerValoresBDR()){
    el.innerText = "R$ •••";
    return;
  }
  el.innerText = valorPatrimonialExatoVisivel ? moeda(valorPatrimonialAtualDashboard) : moedaCurta(valorPatrimonialAtualDashboard);
}

function abrirResumoValorPatrimonial(event){
  if(event){ event.preventDefault(); event.stopPropagation(); }
  if(!usuarioPodeVerValoresBDR()) return;
  const base = patrimonioPorFiltrosTela();
  const ativos = base.filter(window.AtlasPatrimonial.ativo);
  const baixados = base.filter(p => p.status === "BAIXADO");
  const valorAtivo = window.AtlasPatrimonial.total(ativos);
  const valorBaixado = baixados.reduce((s,p) => s + valorPatrimonio(p), 0);
  const resumo = document.getElementById("resumoItensAlerta");
  if(resumo){
    resumo.style.display = "block";
    resumo.innerHTML = `
      <div>Valor patrimonial ativo</div>
      <strong>${moeda(valorAtivo)}</strong>
      <div class="resumo-linha">
        <span><b>${ativos.length}</b> patrimônios considerados</span>
        <span><b>${baixados.length}</b> baixados desconsiderados · ${moeda(valorBaixado)}</span>
      </div>`;
  }
  renderizarListaItensDashboard(ativos, "💰 Patrimônios que compõem o valor patrimonial ativo", false);
}

function mudarPaginaDashboard(delta){
  const totalPaginas = Math.max(1, Math.ceil(listaItensDashboardAtual.length / tamanhoPaginaItensDashboard));
  paginaItensDashboard = Math.min(totalPaginas, Math.max(1, paginaItensDashboard + Number(delta || 0)));
  renderizarPaginaItensDashboard();
}

function alterarTamanhoPaginaDashboard(valor){
  tamanhoPaginaItensDashboard = [25,50,100].includes(Number(valor)) ? Number(valor) : 25;
  paginaItensDashboard = 1;
  renderizarPaginaItensDashboard();
}

function renderizarPaginaItensDashboard(){
  const tbody = document.getElementById("listaItensAlerta");
  const pag = document.getElementById("paginacaoItensDashboard");
  if(!tbody || !pag) return;
  const total = listaItensDashboardAtual.length;
  const totalPaginas = Math.max(1, Math.ceil(total / tamanhoPaginaItensDashboard));
  paginaItensDashboard = Math.min(totalPaginas, Math.max(1, paginaItensDashboard));
  const inicio = (paginaItensDashboard - 1) * tamanhoPaginaItensDashboard;
  const fim = Math.min(inicio + tamanhoPaginaItensDashboard, total);
  const pagina = listaItensDashboardAtual.slice(inicio, fim);

  if(total === 0){
    tbody.innerHTML = `<tr><td colspan="6">Nenhum item encontrado.</td></tr>`;
  }else{
    tbody.innerHTML = pagina.map(p => `
      <tr>
        <td><b>${p.codigo_qr || "-"}</b></td>
        <td>${p.nome_bem || "-"}</td>
        <td>${p.status || "-"}</td>
        <td>${p.tipo_item || "-"}</td>
        <td>${nomeObraCurto(p.obra_id)}</td>
        <td>${usuarioPodeVerValoresBDR() ? moeda(valorPatrimonio(p)) : "R$ •••"}</td>
      </tr>`).join("");
  }

  pag.style.display = total > 0 ? "flex" : "none";
  const info = document.getElementById("infoPaginacaoDashboard");
  const atual = document.getElementById("paginaAtualDashboard");
  const ant = document.getElementById("btnPaginaAnteriorDashboard");
  const prox = document.getElementById("btnProximaPaginaDashboard");
  if(info) info.textContent = total ? `Exibindo ${inicio + 1}–${fim} de ${total}` : "";
  if(atual) atual.textContent = `Página ${paginaItensDashboard} de ${totalPaginas}`;
  if(ant) ant.disabled = paginaItensDashboard <= 1;
  if(prox) prox.disabled = paginaItensDashboard >= totalPaginas;
}

function atualizarKPIs(){
  const base = patrimonioPorFiltrosTela();

  const total = base.length || 1;
  const totalReal = base.length;

  const uso = base.filter(p => p.status === "EM_USO").length;
  const estoque = base.filter(p => p.status === "ESTOQUE").length;
  const manut = base.filter(p => p.status === "MANUTENCAO").length;
  const baixado = base.filter(p => p.status === "BAIXADO").length;
  const semValor = base.filter(p => valorPatrimonio(p) <= 0).length;
  // Patrimônio baixado permanece contabilizado no card "Baixados", mas não compõe o valor patrimonial ativo.
  const valorTotal = window.AtlasPatrimonial.total(base);
  valorPatrimonialAtualDashboard = valorTotal;

  document.getElementById("kpiTotal").innerText = totalReal;
  document.getElementById("kpiUso").innerText = uso;
  document.getElementById("kpiEstoque").innerText = estoque;
  document.getElementById("kpiManutencao").innerText = manut;
  document.getElementById("kpiBaixado").innerText = baixado;
  document.getElementById("kpiSemValor").innerText = semValor;
  atualizarTextoValorPatrimonial();

  document.getElementById("percUso").innerText = ((uso/total)*100).toFixed(1).replace(".",",") + "% da seleção";
  document.getElementById("percEstoque").innerText = ((estoque/total)*100).toFixed(1).replace(".",",") + "% da seleção";
  document.getElementById("percManutencao").innerText = ((manut/total)*100).toFixed(1).replace(".",",") + "% da seleção";
  document.getElementById("percBaixado").innerText = ((baixado/total)*100).toFixed(1).replace(".",",") + "% da seleção";
  document.getElementById("percSemValor").innerText = ((semValor/total)*100).toFixed(1).replace(".",",") + "% da seleção";
}

function gerarAlertas(){
  const base = patrimonioPorFiltrosTela();
  const semValor = base.filter(p => !valorPatrimonio(p)).length;
  const semSerie = base.filter(p => !p.numero_serie && !p.placa).length;
  const manut = base.filter(p => p.status === "MANUTENCAO").length;
  const baixado = base.filter(p => p.status === "BAIXADO").length;

  document.getElementById("alertas").innerHTML = `
    <div class="alert-row" onclick="mostrarItensAlerta('SEM_VALOR')">
      <span>⚠️ Sem valor informado</span><span class="badge">${semValor}</span>
    </div>
    <div class="alert-row" onclick="mostrarItensAlerta('SEM_SERIE')">
      <span>📊 Sem número de série/placa</span><span class="badge">${semSerie}</span>
    </div>
    <div class="alert-row" onclick="mostrarItensAlerta('MANUTENCAO')">
      <span>🛠 Em manutenção</span><span class="badge">${manut}</span>
    </div>
    <div class="alert-row" onclick="mostrarItensAlerta('BAIXADO')">
      <span>🗑 Itens baixados</span><span class="badge">${baixado}</span>
    </div>
  `;
}

function mostrarItensAlerta(tipo){
  let lista = [];
  let titulo = "📋 Itens filtrados";

  if(tipo === "TODOS"){
    lista = filtrados.length ? filtrados : patrimonioPorFiltrosTela();
    titulo = "📊 Patrimônios da análise atual";
  }

  if(tipo === "ESTOQUE"){
    lista = itensEmEstoqueGeral();
    titulo = "📦 Estoque geral";
  }

  if(tipo === "ESTOQUE_BAIXO" || tipo === "ESTOQUE_MEDIO" || tipo === "ESTOQUE_MUITO"){
    const nivel = tipo.replace("ESTOQUE_", "");
    const grupos = gruposEstoque().filter(g => nivelEstoqueGrupo(g) === nivel);

    lista = grupos.flatMap(g => g.itens);

    if(nivel === "BAIXO") titulo = "🔴 Itens com estoque baixo";
    if(nivel === "MEDIO") titulo = "🟡 Itens com estoque médio";
    if(nivel === "MUITO") titulo = "🟢 Itens com estoque alto";
  }

  if(tipo === "SEM_VALOR"){
    lista = patrimonioPorFiltrosTela().filter(p => !valorPatrimonio(p));
    titulo = "⚠️ Patrimônios sem valor informado";
  }

  if(tipo === "SEM_SERIE"){
    lista = patrimonioPorFiltrosTela().filter(p => !p.numero_serie && !p.placa);
    titulo = "📊 Patrimônios sem número de série ou placa";
  }

  if(tipo === "MANUTENCAO"){
    lista = patrimonioPorFiltrosTela().filter(p => p.status === "MANUTENCAO");
    titulo = "🛠 Patrimônios em manutenção";
  }

  if(tipo === "EM_USO"){
    lista = patrimonioPorFiltrosTela().filter(p => p.status === "EM_USO");
    titulo = "✅ Patrimônios em uso";
  }

  if(tipo === "BAIXADO"){
    lista = patrimonioPorFiltrosTela().filter(p => p.status === "BAIXADO");
    titulo = "🗑 Patrimônios baixados";
  }

  if(tipo === "RISCO"){
    lista = basePatrimoniosDashboard().filter(p =>
      !valorPatrimonio(p) ||
      (!p.numero_serie && !p.placa) ||
      p.status === "MANUTENCAO"
    );
    titulo = "🚨 Patrimônios com risco operacional";
  }

  renderizarListaItensDashboard(lista, titulo);
}

function itensEmEstoqueGeral(){
  return patrimonioPorFiltrosTela().filter(p => p.status === "ESTOQUE");
}

function chaveAgrupamentoEstoque(p){
  /*
    Agrupa por tipo + nome + marca + modelo.
    Assim itens repetidos contam quantidade.
  */
  return [
    p.tipo_item || "",
    p.nome_bem || "",
    p.marca || "",
    p.modelo || ""
  ].join("|").toUpperCase();
}

function gruposEstoque(){
  const itens = itensEmEstoqueGeral();
  const mapa = {};

  itens.forEach(p => {
    const chave = chaveAgrupamentoEstoque(p);

    if(!mapa[chave]){
      mapa[chave] = {
        chave,
        nome_bem:p.nome_bem || "-",
        tipo_item:p.tipo_item || "-",
        marca:p.marca || "-",
        modelo:p.modelo || "-",
        obra_id:p.obra_id,
        qtd:0,
        itens:[]
      };
    }

    mapa[chave].qtd++;
    mapa[chave].itens.push(p);
  });

  return Object.values(mapa);
}

function nivelEstoqueGrupo(g){
  /*
    Regra simples:
    Baixo: 1 unidade
    Médio: 2 a 4 unidades
    Muito: 5 ou mais unidades
  */
  if(g.qtd <= 1) return "BAIXO";
  if(g.qtd <= 4) return "MEDIO";
  return "MUITO";
}

function gerarEstoqueNivel(){
  // O antigo indicador Baixo/Médio/Muito foi removido: não representava
  // uma regra real de estoque mínimo/máximo para patrimônio.
}

let cacheRankingDashboard = null;
function rankingObrasPatrimonio(){
  const base = patrimonioPorFiltrosTela();
  if(cacheRankingDashboard?.base === base) return [...cacheRankingDashboard.lista];
  /*
    Ranking oficial:
    QUANTIDADE = número de patrimônios por obra/setor.
    VALOR = soma oficial de valorPatrimonio(p).
  */
  const mapa = {};

  base.forEach(p => {
    const obraId = String(p.obra_id || "SEM_OBRA");
    const obraNome = nomeObraCurto(p.obra_id);

    if(!mapa[obraId]){
      mapa[obraId] = { obra_id:obraId, nome:obraNome, qtd:0, valor:0, valorCentavos:0, semValor:0, itens:[] };
    }

    const v = valorPatrimonio(p);
    mapa[obraId].qtd++;
    if(window.AtlasPatrimonial.ativo(p)){ mapa[obraId].valorCentavos += window.AtlasPatrimonial.centavos(p); mapa[obraId].valor = mapa[obraId].valorCentavos / 100; }
    if(v <= 0) mapa[obraId].semValor++;
    mapa[obraId].itens.push(p);
  });

  const lista = Object.values(mapa);
  cacheRankingDashboard = {base,lista};
  return [...lista];
}

function gerarTopObrasValor(){
  const el = document.getElementById("topObrasValor");
  if(!el) return;
  if(!usuarioPodeVerValoresBDR()){el.replaceChildren();return;}

  const lista = rankingObrasPatrimonio()
    .filter(o => o.valor > 0)
    .sort((a,b) => b.valor - a.valor)
    .slice(0,10);

  if(lista.length === 0){
    el.innerHTML = `<div class="info-row">Nenhuma obra com valor informado.</div>`;
    return;
  }

  const maxValor = lista[0]?.valor || 1;
  el.innerHTML = lista.map((o,i) => `
    <div class="info-row" onclick="mostrarItensObraRanking('${o.obra_id}','VALOR')" style="cursor:pointer;">
      <span title="${escapeHtmlBDR(o.nome)}">${i+1}. ${escapeHtmlBDR(o.nome)}</span>
      <b>${usuarioPodeVerValoresBDR() ? moedaCurta(o.valor) : "R$ •••"}</b>
      <div class="ranking-bar"><i style="width:${Math.max(3,(o.valor/maxValor)*100)}%"></i></div>
    </div>
  `).join("");
}

function gerarTopObrasQuantidade(){
  const el = document.getElementById("topObrasQuantidade");
  if(!el) return;

  const lista = rankingObrasPatrimonio()
    .sort((a,b) => b.qtd - a.qtd)
    .slice(0,10);

  if(lista.length === 0){
    el.innerHTML = `<div class="info-row">Nenhum patrimônio encontrado.</div>`;
    return;
  }

  const maxQtd = lista[0]?.qtd || 1;
  el.innerHTML = lista.map((o,i) => `
    <div class="info-row" onclick="mostrarItensObraRanking('${o.obra_id}','QTD')" style="cursor:pointer;">
      <span title="${escapeHtmlBDR(o.nome)}">${i+1}. ${escapeHtmlBDR(o.nome)}</span>
      <b>${o.qtd} item(ns)</b>
      <div class="ranking-bar"><i style="width:${Math.max(3,(o.qtd/maxQtd)*100)}%"></i></div>
    </div>
  `).join("");
}

function mostrarItensObraRanking(obraId, modo){
  const obra = rankingObrasPatrimonio().find(o => String(o.obra_id) === String(obraId));
  if(!obra) return;

  const lista = (modo === "VALOR" ? obra.itens.filter(window.AtlasPatrimonial.ativo) : [...obra.itens]).sort((a,b) => {
    if(modo === "VALOR") return valorPatrimonio(b) - valorPatrimonio(a);
    return String(a.nome_bem || "").localeCompare(String(b.nome_bem || ""));
  });

  const titulo = modo === "VALOR"
    ? `💰 ${obra.nome} - ${usuarioPodeVerValoresBDR() ? moeda(obra.valor) : "R$ •••"} em patrimônio (${lista.length} item(ns))`
    : `📦 ${obra.nome} - ${obra.qtd} patrimônio(s)`;

  renderizarListaItensDashboard(lista, titulo);
}

function renderizarListaItensDashboard(lista, titulo, ocultarResumo = true){
  const card = document.getElementById("cardItensAlerta");
  const title = document.getElementById("tituloItensAlerta");
  const resumo = document.getElementById("resumoItensAlerta");
  if(!card || !title) return;

  listaItensDashboardAtual = Array.isArray(lista) ? [...lista] : [];
  tituloItensDashboardAtual = titulo || "📋 Itens filtrados";
  paginaItensDashboard = 1;
  title.innerText = `${tituloItensDashboardAtual} (${listaItensDashboardAtual.length})`;
  if(ocultarResumo && resumo) resumo.style.display = "none";
  renderizarPaginaItensDashboard();
  card.style.display = "block";
  card.scrollIntoView({behavior:"smooth", block:"start"});
}
