function atlasData(v){
  if(!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}
function atlasDiasEntre(a,b=new Date()){
  const da=atlasData(a), dbb=atlasData(b);
  if(!da || !dbb) return null;
  return Math.max(0, Math.floor((dbb-da)/86400000));
}
function atlasMoeda(v){
  return Number(v||0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
}
function atlasPatrimonioPorId(id){
  return patrimonioPorIdDashboard.get(String(id)) || null;
}
function atlasNomePat(p){
  if(!p) return "Patrimônio";
  return `${p.codigo_qr || p.codigo_bem || ("ID "+p.id)}${p.nome_bem ? " · "+p.nome_bem : ""}`;
}
function atlasStatusFinalManut(s){
  return ["FINALIZADA","FECHADA"].includes(String(s||"").toUpperCase());
}
function atlasCustoManut(m){
  const interno=Number(m.custo_total_interno||0);
  const orcs=orcamentosManutencaoAtlas.filter(o=>String(o.manutencao_id)===String(m.id));
  const aprovado=orcs.filter(o=>["APROVADO","ACEITO","FINALIZADO","FINALIZADA"].includes(String(o.status||"").toUpperCase()));
  const fonte=aprovado.length ? aprovado : orcs;
  const externo=fonte.length ? Math.max(...fonte.map(o=>Number(o.valor_total||0))) : Number(m.valor_orcamento||0);
  return Math.max(interno,externo,Number(m.valor_orcamento||0));
}
function atlasManutencoesVisiveis(){
  const ids = new Set(patrimonioPorFiltrosTela().map(p=>String(p.id)));
  return manutencoesAtlas.filter(m=>m.patrimonio_id && ids.has(String(m.patrimonio_id)));
}
function atlasAdicionarInsight(lista, insight){
  insight.id = `ins-${lista.length}-${String(insight.tipo||"x").toLowerCase()}`;
  insight.score = Number(insight.score||0);
  insight.nivel = insight.nivel || (insight.score>=90?"CRITICO":insight.score>=60?"ATENCAO":"INFO");
  lista.push(insight);
}
function construirInsightsAtlas(){
  const agora=new Date(), lista=[], manut=atlasManutencoesVisiveis();
  const porPat=new Map();
  manut.forEach(m=>{
    const k=String(m.patrimonio_id);
    if(!porPat.has(k)) porPat.set(k,[]);
    porPat.get(k).push(m);
  });
  porPat.forEach(arr=>arr.sort((a,b)=>(atlasData(b.data_entrada||b.data_criacao||b.created_at)?.getTime()||0)-(atlasData(a.data_entrada||a.data_criacao||a.created_at)?.getTime()||0)));

  // Reincidência 30/60/90 dias
  for(const [pid, arr] of porPat){
    const p=atlasPatrimonioPorId(pid);
    const ult90=arr.filter(m=>{
      const d=atlasData(m.data_entrada||m.data_criacao||m.created_at);
      return d && (agora-d)<=90*86400000 && (agora-d)>=0;
    });
    if(ult90.length>=2){
      const ult30=ult90.filter(m=>(agora-atlasData(m.data_entrada||m.data_criacao||m.created_at))<=30*86400000).length;
      const ult60=ult90.filter(m=>(agora-atlasData(m.data_entrada||m.data_criacao||m.created_at))<=60*86400000).length;
      const n=ult30>=2?ult30:ult60>=2?ult60:ult90.length;
      const janela=ult30>=2?30:ult60>=2?60:90;
      atlasAdicionarInsight(lista,{
        tipo:"REINCIDENCIA",score:Math.min(100,55+n*12+(janela===30?15:janela===60?8:0)),
        titulo:`Reincidência · ${atlasNomePat(p)}`,
        texto:`${n} entradas em manutenção nos últimos ${janela} dias.`,
        patrimonio_id:pid,evidencias:ult90.slice(0,10)
      });
    }

    // Retorno precoce após uma finalização
    for(let i=0;i<arr.length-1;i++){
      const atual=arr[i], anterior=arr[i+1];
      const entrada=atlasData(atual.data_entrada||atual.data_criacao||atual.created_at);
      const fim=atlasData(anterior.data_finalizacao||anterior.data_saida||anterior.data_conclusao_servico);
      if(entrada && fim && entrada>=fim){
        const dias=atlasDiasEntre(fim,entrada);
        if(dias!==null && dias<=30){
          atlasAdicionarInsight(lista,{
            tipo:"RETORNO_PRECOCE",score:95-dias,
            titulo:`Retorno precoce · ${atlasNomePat(p)}`,
            texto:`Voltou à manutenção ${dias} dia${dias===1?"":"s"} após a finalização anterior.`,
            patrimonio_id:pid,evidencias:[atual,anterior]
          });
          break;
        }
      }
    }

    // Custo acumulado x valor do bem. Valor ausente ou claramente inconsistente
    // vira alerta de qualidade cadastral e não gera percentual enganoso.
    const custo=arr.reduce((s,m)=>s+atlasCustoManut(m),0);
    const valor=valorPatrimonio(p);
    const valorClaramenteInconsistente = valor > 0 && valor <= 10 && custo >= 100;
    if(custo>0 && (valor<=0 || valorClaramenteInconsistente)){
      atlasAdicionarInsight(lista,{
        tipo:"QUALIDADE_DADO",score:valor<=0?82:88,
        titulo:`Valor patrimonial a conferir · ${atlasNomePat(p)}`,
        texto:valor<=0
          ? `${atlasMoeda(custo)} já registrados em manutenção, mas o patrimônio está sem valor válido para comparação.`
          : `Valor patrimonial de ${atlasMoeda(valor)} parece inconsistente diante de ${atlasMoeda(custo)} registrados em manutenção. Confira o cadastro antes de analisar percentuais.`,
        patrimonio_id:pid,evidencias:arr.slice(0,12)
      });
    }else if(custo>0 && valor>0){
      const perc=(custo/valor)*100;
      if(perc>=50){
        atlasAdicionarInsight(lista,{
          tipo:"CUSTO",score:perc>=90?Math.min(100,90+(perc-90)/5):Math.min(89,55+(perc-50)*0.85),
          titulo:`Custo acumulado · ${atlasNomePat(p)}`,
          texto:`${atlasMoeda(custo)} em manutenção (${perc.toFixed(0)}% do valor patrimonial de ${atlasMoeda(valor)}).${perc>=90?" Limite crítico de 90% atingido ou ultrapassado.":""}`,
          patrimonio_id:pid,evidencias:arr.slice(0,12)
        });
      }
    }
  }

  // Manutenções abertas/paradas, atraso de retorno e orçamento
  manut.filter(m=>!atlasStatusFinalManut(m.status)).forEach(m=>{
    const p=atlasPatrimonioPorId(m.patrimonio_id);
    const inicio=m.data_entrada||m.data_criacao||m.created_at;
    const dias=atlasDiasEntre(inicio,agora);
    if(dias!==null && dias>=15){
      atlasAdicionarInsight(lista,{
        tipo:"PARADO",score:Math.min(92,55+dias),
        titulo:`Tempo parado · ${atlasNomePat(p)}`,
        texto:`Manutenção aberta há ${dias} dias · status ${m.status||"sem status"}.`,
        patrimonio_id:m.patrimonio_id,evidencias:[m]
      });
    }
    const prev=atlasData(m.previsao_retorno);
    if(prev && agora>prev && !m.data_recebimento && !m.data_finalizacao){
      const atraso=atlasDiasEntre(prev,agora);
      atlasAdicionarInsight(lista,{
        tipo:"ATRASO_RETORNO",score:Math.min(100,72+atraso*2),
        titulo:`Retorno atrasado · ${atlasNomePat(p)}`,
        texto:`Previsão de retorno vencida há ${atraso} dia${atraso===1?"":"s"}.`,
        patrimonio_id:m.patrimonio_id,evidencias:[m]
      });
    }
    if(String(m.status||"").toUpperCase()==="AGUARDANDO_ORCAMENTO"){
      const base=m.data_envio||m.data_saida_manutencao||inicio;
      const espera=atlasDiasEntre(base,agora);
      if(espera!==null && espera>=3){
        atlasAdicionarInsight(lista,{
          tipo:"ORCAMENTO",score:Math.min(88,50+espera*3),
          titulo:`Orçamento aguardando · ${atlasNomePat(p)}`,
          texto:`Aguardando orçamento há ${espera} dias${m.fornecedor_nome||m.fornecedor ? " · "+(m.fornecedor_nome||m.fornecedor) : ""}.`,
          patrimonio_id:m.patrimonio_id,evidencias:[m]
        });
      }
    }
  });

  // Preventivas vencidas / próximas
  preventivasManutencaoAtlas.filter(x=>x.ativo!==false).forEach(pr=>{
    const p=atlasPatrimonioPorId(pr.patrimonio_id);
    if(!p) return;
    const ids=new Set(patrimonioPorFiltrosTela().map(x=>String(x.id)));
    if(!ids.has(String(pr.patrimonio_id))) return;
    const prox=atlasData(pr.proxima_manutencao_em||pr.proxima_manutencao);
    if(!prox) return;
    const diff=Math.ceil((prox-agora)/86400000);
    if(diff<0){
      atlasAdicionarInsight(lista,{
        tipo:"PREVENTIVA",score:Math.min(98,70+Math.abs(diff)*2),
        titulo:`Preventiva vencida · ${atlasNomePat(p)}`,
        texto:`Programação preventiva vencida há ${Math.abs(diff)} dia${Math.abs(diff)===1?"":"s"}.`,
        patrimonio_id:pr.patrimonio_id,evidencias:[pr]
      });
    }else if(diff<=Number(pr.aviso_dias||7)){
      atlasAdicionarInsight(lista,{
        tipo:"PREVENTIVA",score:45,
        titulo:`Preventiva próxima · ${atlasNomePat(p)}`,
        texto:`Manutenção preventiva prevista em ${diff} dia${diff===1?"":"s"}.`,
        patrimonio_id:pr.patrimonio_id,evidencias:[pr]
      });
    }
  });

  // Remove duplicidades do mesmo tipo/patrimônio, mantendo a maior prioridade
  const uniq=new Map();
  lista.forEach(i=>{
    const k=`${i.tipo}:${i.patrimonio_id||i.titulo}`;
    if(!uniq.has(k) || uniq.get(k).score<i.score) uniq.set(k,i);
  });
  return [...uniq.values()].sort((a,b)=>b.score-a.score).slice(0,50);
}
function escaparHTMLAtlas(v){
  return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]));
}
function gerarIA(){
  const el=document.getElementById("analiseIA");
  if(!el) return;
  insightsAtlas=construirInsightsAtlas();

  // Resumo gerencial: prioriza severidade, mas evita ocupar os três espaços
  // com a mesma categoria quando existem descobertas relevantes diferentes.
  const top=[];
  const tiposEscolhidos=new Set();
  for(const insight of insightsAtlas){
    if(top.length>=3) break;
    if(!tiposEscolhidos.has(insight.tipo)){
      top.push(insight);
      tiposEscolhidos.add(insight.tipo);
    }
  }
  if(top.length<3){
    for(const insight of insightsAtlas){
      if(top.length>=3) break;
      if(!top.includes(insight)) top.push(insight);
    }
  }
  if(!top.length){
    el.innerHTML=`<div class="insight-vazio"><strong>Nenhum alerta relevante detectado.</strong><br>O Atlas analisou manutenção, custos e preventivas disponíveis para a seleção atual.</div>`;
    return;
  }
  el.innerHTML=`<div class="insight-atlas">${top.map(i=>`
    <div class="insight-item" data-nivel="${i.nivel}" onclick="abrirInsightAtlas('${i.id}')">
      <div class="insight-top"><strong>${escaparHTMLAtlas(i.titulo)}</strong><span class="insight-badge ${i.nivel}">${i.nivel==="CRITICO"?"CRÍTICO":i.nivel==="ATENCAO"?"ATENÇÃO":"INFO"}</span></div>
      <div class="insight-texto">${escaparHTMLAtlas(i.texto)}</div>
      <div class="insight-footer"><span>${escaparHTMLAtlas(i.tipo.replaceAll("_"," "))}</span><span class="insight-link">Ver análise →</span></div>
    </div>`).join("")}</div>`;
}
function abrirInsightAtlas(id){
  const i=insightsAtlas.find(x=>x.id===id);
  if(!i) return;
  const ev=i.evidencias||[];
  const linhas=ev.map(e=>{
    const m=e.manutencao_id ? manutencoesAtlas.find(x=>String(x.id)===String(e.manutencao_id)) : e;
    const data=e.data_entrada||e.data_criacao||e.created_at||e.criado_em||e.proxima_manutencao_em||e.proxima_manutencao;
    const status=e.status||m?.status||"-";
    const motivo=e.motivo||e.diagnostico||e.diagnostico_interno||e.descricao_servico||e.observacao||"-";
    const valor=e.valor_total??e.valor_orcamento??e.custo_total_interno??e.valor;
    return `<tr><td>${escaparHTMLAtlas(dataBR(data))}</td><td>${escaparHTMLAtlas(status)}</td><td>${escaparHTMLAtlas(motivo)}</td><td>${valor!=null?escaparHTMLAtlas(atlasMoeda(valor)):"-"}</td></tr>`;
  }).join("");
  const bg=document.createElement("div");
  bg.className="insight-modal-bg";
  bg.onclick=e=>{if(e.target===bg) bg.remove();};
  bg.innerHTML=`<div class="insight-modal">
    <div class="insight-modal-head"><h3>🧠 Insight do Atlas</h3><button class="insight-modal-close" aria-label="Fechar">×</button></div>
    <div class="insight-modal-body">
      <div class="insight-resumo"><h4>${escaparHTMLAtlas(i.titulo)}</h4><p>${escaparHTMLAtlas(i.texto)}</p></div>
      <table class="insight-evidencias"><thead><tr><th>Data</th><th>Status</th><th>Motivo / evidência</th><th>Valor</th></tr></thead><tbody>${linhas||'<tr><td colspan="4">Sem registros detalhados para exibir.</td></tr>'}</tbody></table>
      <div class="insight-meta">Regra objetiva do Atlas · dados registrados no sistema · prioridade ${Math.round(i.score)}/100</div>
    </div>
  </div>`;
  bg.querySelector(".insight-modal-close").onclick=()=>bg.remove();
  document.body.appendChild(bg);
}
function gerarUltimasMov(){
  const tbody = document.getElementById("ultimasMov");
  tbody.innerHTML = "";

  const movs = movimentacoesPeriodo()
    .sort((a,b) => new Date(b.data_movimentacao || 0) - new Date(a.data_movimentacao || 0));

  if(movs.length === 0){
    tbody.innerHTML = `<tr><td colspan="6">Nenhuma movimentação encontrada no período selecionado.</td></tr>`;
    return;
  }

  movs.slice(0,9).forEach(m => {
    tbody.innerHTML += `
      <tr>
        <td>${dataBR(m.data_movimentacao)}</td>
        <td>${m.tipo || "-"}</td>
        <td>${nomePatrimonio(m.patrimonio_id)}</td>
        <td>${m.status_anterior || "-"}</td>
        <td>${m.status_novo || "-"}</td>
        <td>${m.usuario || "-"}</td>
      </tr>
    `;
  });
}
