/* Escala visual monotônica, sem alterar valores patrimoniais ou ordem. */
let dashboardEscalaReal = false;
function larguraValorDashboard(valor, maximo){
  if(!(valor > 0) || !(maximo > 0)) return 0;
  const proporcao = Math.min(1,valor/maximo);
  return 100 * (dashboardEscalaReal ? proporcao : Math.pow(proporcao,0.25));
}
function alternarEscalaValorDashboard(){
  if(!dashboardPrincipalPronto || !usuarioPodeVerValoresBDR()) return;
  dashboardEscalaReal = !dashboardEscalaReal;
  const btn = document.getElementById("dashboardEscalaBtn");
  const nota = document.getElementById("dashboardEscalaNota");
  if(btn){btn.textContent=dashboardEscalaReal?"Escala comprimida":"Escala real";btn.setAttribute("aria-pressed",String(dashboardEscalaReal));}
  if(nota) nota.textContent=dashboardEscalaReal?"Escala linear · valores em reais":"Escala comprimida (não linear) · valor real ao passar o mouse";
  gerarGraficoValorDashboard(rankingObrasPatrimonio());
}
function mostrarEstadoGraficosDashboard(mensagem){
  for(const id of ["graficoValorObra","graficoObras","graficoStatus","graficoTipos"]){
    const el=document.getElementById(id+"Estado");
    if(el){el.hidden=!mensagem;el.textContent=mensagem||"";}
  }
}
function contarPor(lista, fn){
  const obj = {};
  lista.forEach(item => {
    const k = fn(item) || "-";
    obj[k] = (obj[k] || 0) + 1;
  });
  return obj;
}

function somarPor(lista, fn, val){
  const obj = {};
  lista.forEach(item => {
    const k = fn(item) || "-";
    obj[k] = (obj[k] || 0) + Number(val(item) || 0);
  });
  return obj;
}

function destruir(id){
  if(charts[id]){
    charts[id].destroy();
    charts[id] = null;
  }
}

function bar(id, labels, data, horizontal=false, color="#d71920", meta={}){
  destruir(id);
  const canvas = document.getElementById(id);
  if(!canvas || typeof Chart !== "function") return;
  const comprimida = meta.tipo === "valor" && !dashboardEscalaReal;
  const maximo = Math.max(0,...data);
  const visual = comprimida ? data.map(v=>larguraValorDashboard(v,maximo)) : data;

  charts[id] = new Chart(canvas,{
    type:"bar",
    data:{
      labels,
      datasets:[{
        data:visual,
        backgroundColor:color,
        borderRadius:6,
        hoverBackgroundColor:"#a4161a"
      }]
    },
    options:{
      indexAxis:horizontal ? "y" : "x",
      animation:false,
      interaction:{mode:"nearest",axis:horizontal?"y":"x",intersect:true},
      responsive:true,
      maintainAspectRatio:false,
      plugins:{
        legend:{display:false},
        tooltip:{mode:"nearest",axis:horizontal?"y":"x",intersect:false,callbacks:{label:(ctx)=> meta.tipo === "valor" ? moeda(data[ctx.dataIndex]) : (ctx.raw + " item(ns)")}}
      },
      onClick:(evt, elements)=>{
        if(!elements || !elements.length) return;
        const index = elements[0].index;
        if(typeof meta.onClick === "function") meta.onClick(index, labels[index], data[index]);
      },
      scales:{
        x:{
          beginAtZero:true,
          ...(comprimida ? {max:100,display:false} : {}),
          grid:{color:"#eef2f7"},
          ticks: horizontal
            ? {font:{size:10}}
            : {font:{size:10},autoSkip:false,maxRotation:32,minRotation:32}
        },
        y:{
          beginAtZero:true,
          grid:{color:"#eef2f7"},
          ticks: horizontal
            ? {font:{size:10},autoSkip:false}
            : {font:{size:10}}
        }
      }
    }
  });
}

function doughnut(id, labels, data, meta={}){
  destruir(id);
  const canvas = document.getElementById(id);
  if(!canvas || typeof Chart !== "function") return;

  charts[id] = new Chart(canvas,{
    type:"doughnut",
    data:{
      labels,
      datasets:[{
        data,
        backgroundColor:meta.cores||["#2563eb","#16a34a","#f97316","#d71920","#7c3aed","#f59e0b","#0d9488"]
      }]
    },
    options:{
      responsive:true,
      maintainAspectRatio:false,
      animation:false,
      cutout:"62%",
      radius:"82%",
      layout:{padding:{top:8,right:4,bottom:8,left:4}},
      onClick:(evt, elements)=>{
        if(!elements || !elements.length) return;
        const index = elements[0].index;
        if(typeof meta.onClick === "function") meta.onClick(index, labels[index], data[index]);
      },
      plugins:{
        legend:{position:"right",labels:{boxWidth:10,font:{size:10},padding:10}},
        tooltip:{callbacks:{label:(ctx)=> `${ctx.label}: ${ctx.raw} item(ns)`}}
      }
    }
  });
}

function gerarGraficos(){
  if(typeof Chart !== "function"){
    mostrarEstadoGraficosDashboard(document.getElementById("dashboardChartLib")?.dataset.failed ? "Gráficos indisponíveis." : "Carregando gráficos…");
    return;
  }
  mostrarEstadoGraficosDashboard("");
  const ranking = rankingObrasPatrimonio();

  const qtdObra = [...ranking]
    .sort((a,b) => b.qtd - a.qtd)
    .slice(0,10);

  bar(
    "graficoObras",
    qtdObra.map(o => o.nome),
    qtdObra.map(o => o.qtd),
    true,
    "#d71920",
    {
      tipo:"quantidade",
      onClick:(index)=> aplicarFiltroObraDashboard(qtdObra[index]?.obra_id)
    }
  );

  const porStatus = contarPor(filtrados, p => p.status || "-");
  const statusLabels = Object.keys(porStatus);
  const coresStatus={"ESTOQUE":"#15803d","EM_USO":"#2563eb","ANALISE_FISCAL":"#b45309","AGUARDANDO_NFE":"#a21caf","AGUARDANDO_EXPEDICAO":"#be185d","EM_TRANSITO":"#c2410c","MANUTENCAO":"#927000","BAIXADO":"#dc2626","RESERVADO":"#64748b"};
  doughnut("graficoStatus", statusLabels, Object.values(porStatus), {
    cores:statusLabels.map(st=>coresStatus[st]||"#64748b"),
    onClick:(index)=> aplicarFiltroKPI(statusLabels[index] || "TODOS")
  });

  gerarGraficoValorDashboard(ranking);

  const tipos = contarPor(filtrados, p => p.tipo_item || "SEM TIPO");
  const tipoLabels = Object.keys(tipos);
  doughnut("graficoTipos", tipoLabels, Object.values(tipos), {
    onClick:(index)=> aplicarFiltroTipoDashboard(tipoLabels[index] || "SEM TIPO")
  });
}

function gerarGraficoValorDashboard(ranking){
  if(!usuarioPodeVerValoresBDR()){destruir("graficoValorObra");return;}
  const valorObra = [...ranking]
    .filter(o => o.valor > 0)
    .sort((a,b) => b.valor - a.valor)
    .slice(0,10);

  bar(
    "graficoValorObra",
    valorObra.map(o => o.nome),
    valorObra.map(o => Number(o.valor.toFixed(2))),
    true,
    "#d71920",
    {
      tipo:"valor",
      onClick:(index)=> aplicarFiltroObraDashboard(valorObra[index]?.obra_id)
    }
  );

}
