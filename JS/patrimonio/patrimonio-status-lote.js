/* Atlas Patrimônio — status em lote; reutiliza a seleção e os filtros da lista. */
(function(){
  "use strict";
  let filtrados=[], ocupado=false, modal=null, selecao=null;
  const statusPermitidos=new Set(["ESTOQUE","EM_USO","MANUTENCAO"]);
  const destinosPermitidos=new Set([...statusPermitidos,"BAIXADO"]);
  const motivosBaixa=["Descarte / Inservível","Sucata","Avaria sem recuperação","Perda","Extravio","Outro"];
  const rotulo=s=>({BAIXADO:"Baixado",ESTOQUE:"Em estoque",EM_USO:"Em uso",MANUTENCAO:"Manutenção",MISTO:"Status variados"})[s]||s;
  const permitido=()=>usuarioTemPermissao("PATRIMONIO_MOVIMENTAR");
  const apto=p=>p && p.ativo===true && statusPermitidos.has(p.status) &&
    !p.__offline_pendente && !p.__atlas_remessa && p.id && p.obra_id && p.codigo_qr;
  const aviso=(msg)=>alert(msg);
  const el=id=>document.getElementById(id);

  function atualizarBotoes(){
    const pode=bdrModoSelecaoEtiquetas && !bdrSelecaoGlobalEmCurso && permitido();
    const ajuda=el("bdrLoteAjuda");
    if(pode&&ajuda&&bdrEtiquetasSelecionadas.size){
      ajuda.textContent="Clique no status de um item marcado para alterar toda a seleção.";
    }
    atualizarStatusLinhas(pode);
  }

  function atualizarStatusLinhas(pode){
    const porCodigo=new Map(filtrados.map(p=>[String(p.codigo_qr||""),p]));
    const total=bdrEtiquetasSelecionadas.size;
    document.querySelectorAll("#lista .linha-patrimonio").forEach(linha=>{
      const check=linha.querySelector(".bdr-etiqueta-check"), status=linha.querySelector(".pat-status");
      if(!check||!status)return;
      const codigo=String(check.dataset.codigo||"");
      const p=porCodigo.get(codigo);
      const habilitado=pode&&bdrEtiquetasSelecionadas.has(codigo)&&apto(p);
      const jaBotao=status.matches("button.atlas-status-lote-botao");
      if(habilitado){
        let botao=status;
        if(!jaBotao){
          botao=document.createElement("button");
          botao.type="button";
          botao.className=status.className+" atlas-status-lote-botao";
          botao.dataset.rotulo=status.textContent.trim();
          botao.textContent=botao.dataset.rotulo;
          const seta=document.createElement("span");
          seta.className="atlas-status-lote-seta";
          seta.setAttribute("aria-hidden","true");
          seta.textContent="▾";
          botao.appendChild(seta);
          botao.addEventListener("click",evento=>{
            evento.stopPropagation();
            if(!bdrEtiquetasSelecionadas.has(codigo)||ocupado||!permitido())return;
            abrir();
          });
          status.replaceWith(botao);
        }
        botao.disabled=ocupado;
        botao.title="Alterar status de "+total+" patrimônio(s) selecionado(s)";
        botao.setAttribute("aria-label",botao.dataset.rotulo+". "+botao.title);
        botao.setAttribute("aria-haspopup","dialog");
      }else if(jaBotao){
        const indicador=document.createElement("div");
        indicador.className=status.className;
        indicador.classList.remove("atlas-status-lote-botao");
        indicador.textContent=status.dataset.rotulo||"";
        status.replaceWith(indicador);
      }
    });
  }

  function definirFiltrados(itens){ filtrados=Array.isArray(itens)?itens:[]; }
  function criarModal(){
    if(modal)return modal;
    modal=document.createElement("dialog");
    modal.id="atlasStatusLoteDialog";
    modal.setAttribute("aria-labelledby","atlasStatusLoteTitulo");
    modal.innerHTML='<header class="asl-head"><span class="asl-icon" aria-hidden="true">⇄</span><div class="asl-head-text"><h2 id="atlasStatusLoteTitulo">Alterar status em lote</h2><div class="asl-sub" id="atlasStatusLoteResumo"></div></div><button type="button" class="asl-close" id="atlasStatusLoteFechar" aria-label="Fechar">×</button></header>'+
      '<div class="asl-body"><div class="asl-summary"><div><strong id="atlasStatusLoteQtd" class="asl-count">0</strong><span class="asl-count-label">Patrimônios selecionados</span></div><div class="asl-route"><span class="asl-pill" id="atlasStatusLoteOrigemVisual"></span><span aria-hidden="true">→</span><span class="asl-pill" id="atlasStatusLoteDestinoVisual"></span></div></div>'+
      '<details class="asl-items"><summary>Conferir patrimônios selecionados</summary><ul id="atlasStatusLoteGrupos" class="asl-groups"></ul></details>'+
      '<div class="asl-field"><span class="asl-label" id="aslNovoStatus">Novo status</span><div class="asl-status-options" role="group" aria-labelledby="aslNovoStatus">'+
      [['EM_USO','▶','Em uso'],['ESTOQUE','▤','Em estoque'],['MANUTENCAO','⚒','Manutenção'],['BAIXADO','↓','Baixado']].map(([v,icon,label])=>'<button type="button" class="asl-status-option" data-status="'+v+'" aria-pressed="false"><span aria-hidden="true">'+icon+'</span> '+label+'</button>').join('')+'</div><input type="hidden" id="atlasStatusLoteDestino"><span class="asl-help" id="atlasStatusLoteInfo"></span></div>'+
      '<div class="asl-field" id="aslBaixaCampo" hidden><label for="aslBaixaMotivo">Motivo da baixa *</label><select id="aslBaixaMotivo"><option value="">Selecione o motivo...</option>'+motivosBaixa.map(m=>'<option>'+m+'</option>').join('')+'</select></div>'+
      '<fieldset class="asl-modo"><legend>Modo da justificativa</legend><div class="asl-modo-grid"><label><input type="radio" name="aslModoJustificativa" value="geral" checked> Geral para todos</label><label><input type="radio" name="aslModoJustificativa" value="individual"> Individual por patrimônio</label></div></fieldset>'+
      '<div class="asl-field" id="aslGeral"><label for="atlasStatusLoteMotivo">Justificativa obrigatória *</label><textarea id="atlasStatusLoteMotivo" maxlength="500" rows="3" placeholder="Informe o motivo da movimentação..."></textarea></div>'+
      '<div class="asl-field" id="aslIndividual" hidden><span class="asl-label">Justificativa por patrimônio *</span><div id="aslIndividualLista" class="asl-individual-lista"></div></div>'+
      '<div class="asl-help asl-note">A justificativa será registrada no histórico de cada patrimônio. A baixa não exclui o cadastro.</div>'+
      '<div id="atlasStatusLoteErro" class="asl-error" role="alert"></div></div>'+
      '<footer class="asl-footer"><button type="button" class="asl-cancel" id="atlasStatusLoteCancelar">Cancelar</button><button type="button" class="asl-confirm" id="atlasStatusLoteConfirmar">Confirmar alteração</button></footer>';
    document.body.appendChild(modal);
    el("atlasStatusLoteCancelar").addEventListener("click",()=>{if(!ocupado)modal.close();});
    el("atlasStatusLoteFechar").addEventListener("click",()=>{if(!ocupado)modal.close();});
    modal.querySelectorAll('.asl-status-option').forEach(b=>b.addEventListener('click',()=>{if(ocupado||b.disabled)return;el('atlasStatusLoteDestino').value=b.dataset.status;atualizarDestinoVisual();}));
    modal.querySelectorAll('input[name="aslModoJustificativa"]').forEach(r=>r.addEventListener('change',atualizarModo));

    el("atlasStatusLoteConfirmar").addEventListener("click",confirmar);
    modal.addEventListener("cancel",e=>{if(ocupado)e.preventDefault();});
    modal.addEventListener("close",()=>{selecao=null;});
    return modal;
  }

  const modoIndividual=()=>modal.querySelector('input[name="aslModoJustificativa"]:checked')?.value==='individual';
  function atualizarModo(){
    const individual=modoIndividual();
    el('aslGeral').hidden=individual;el('aslIndividual').hidden=!individual;
    if(!selecao)return;
    const novo=el('atlasStatusLoteDestino').value;
    for(const campo of el('aslIndividualLista').querySelectorAll('[data-item-id]')){
      campo.hidden=selecao.itens.find(i=>i.id===campo.dataset.itemId)?.status===novo;
    }
  }
  function atualizarDestinoVisual(){
    const destino=el("atlasStatusLoteDestino").value;
    const visual=el("atlasStatusLoteDestinoVisual");
    visual.dataset.status=destino;visual.textContent=rotulo(destino);
    if(!selecao)return;
    modal.querySelectorAll('.asl-status-option').forEach(b=>{b.setAttribute('aria-pressed',String(b.dataset.status===destino));b.disabled=ocupado||b.dataset.status===selecao.origem;});
    const baixa=destino==='BAIXADO';el('aslBaixaCampo').hidden=!baixa;
    const qtd=selecao.itens.filter(i=>i.status!==destino).length;
    const iguais=selecao.itens.length-qtd;
    const btn=el("atlasStatusLoteConfirmar");btn.textContent=(baixa?'Confirmar baixa (':'Confirmar alteração (')+qtd+")";
    btn.classList.toggle('asl-baixa',baixa);btn.disabled=qtd===0||ocupado;
    el("atlasStatusLoteInfo").textContent=(iguais?iguais+" já estão neste status e serão mantidos. ":"")+(baixa?'A baixa mantém o cadastro e o histórico. Nenhum vínculo aberto pode ser baixado.':"Somente o status será alterado; nenhuma remessa ou ordem de serviço será criada."+(destino==="MANUTENCAO"?" Para abrir uma ordem de manutenção, use a ação Manutenção.":""));
    atualizarModo();
  }

  function abrir(){
    if(ocupado||!permitido())return;
    if(patrimonioOffline())return aviso("Conecte-se à internet para alterar status em lote.");
    const itens=bdrPatrimoniosSelecionadosAtuais();
    if(!itens.length||itens.length!==bdrEtiquetasSelecionadas.size)return aviso("Seleção desatualizada. Cancele e selecione novamente.");
    if(itens.length>1000)return aviso("Selecione até 1.000 patrimônios por operação.");
    if(itens.some(p=>!apto(p)))return aviso("Selecione somente patrimônios ativos em estoque, em uso ou manutenção, sem remessa ou sincronização pendente.");
    const obrasIds=[...new Set(itens.map(p=>String(p.obra_id)))];
    const obraId=obrasIds.length===1?obrasIds[0]:null;
    const autorizadas=new Set(idsObrasAtuacaoUsuarioBDR().map(String));
    if(!usuarioPodeVerTodasObras()&&obrasIds.some(id=>!autorizadas.has(id)))return aviso("Você não tem acesso a uma das obras selecionadas.");
    const origem=new Set(itens.map(p=>p.status)).size===1?itens[0].status:"MISTO";
    selecao={obraId,origem,itens:itens.map(p=>({id:String(p.id),obra_id:String(p.obra_id),status:p.status})),ids:itens.map(p=>String(p.id)),codigos:itens.map(p=>String(p.codigo_qr))};
    criarModal();
    const obra=obras.find(o=>String(o.id)===obraId);
    el("atlasStatusLoteResumo").textContent=obraId?(obra?(obra.codigo_obra+" - "+obra.nome):"Obra "+obraId):obrasIds.length+" obras • Cada patrimônio permanece na sua origem";
    el("atlasStatusLoteQtd").textContent=itens.length;
    const origemVisual=el("atlasStatusLoteOrigemVisual");
    origemVisual.dataset.status=origem;
    origemVisual.textContent=rotulo(origem);
    modal.querySelector(".asl-items").open=false;
    const grupos=new Map();
    itens.forEach(p=>{const o=obras.find(x=>String(x.id)===String(p.obra_id));const nome=(obrasIds.length>1?(o?(o.codigo_obra+" - "+o.nome):"Obra "+p.obra_id)+" • ":"")+(p.nome_bem||"Sem descrição");if(!grupos.has(nome))grupos.set(nome,[]);grupos.get(nome).push(String(p.codigo_qr));});
    const lista=el("atlasStatusLoteGrupos");lista.replaceChildren();
    [...grupos].sort((a,b)=>a[0].localeCompare(b[0],"pt-BR")).forEach(([nome,codigos])=>{
      const li=document.createElement("li"), detalhes=document.createElement("details"), titulo=document.createElement("summary"), cod=document.createElement("div");
      titulo.textContent=nome+" ("+codigos.length+")";cod.textContent=codigos.join(", ");
      cod.className="asl-codes";
      detalhes.append(titulo,cod);li.append(detalhes);lista.append(li);
    });
    const destino=el("atlasStatusLoteDestino");
    const listaIndividual=el('aslIndividualLista');listaIndividual.replaceChildren();
    for(const p of itens){
      const bloco=document.createElement('div');bloco.className='asl-individual-item';bloco.dataset.itemId=String(p.id);
      const label=document.createElement('label'),campo=document.createElement('textarea');
      campo.id='aslObs-'+p.id;campo.rows=2;campo.maxLength=500;campo.placeholder='Justificativa deste patrimônio...';
      label.htmlFor=campo.id;label.textContent=String(p.codigo_qr)+' — '+(p.nome_bem||'Sem descrição');bloco.append(label,campo);listaIndividual.append(bloco);
    }
    modal.querySelector('input[name="aslModoJustificativa"][value="geral"]').checked=true;
    el('aslBaixaMotivo').value='';
    destino.value=origem==="ESTOQUE"?"EM_USO":"ESTOQUE";
    atualizarDestinoVisual();
    el("atlasStatusLoteMotivo").value="";
    el("atlasStatusLoteErro").textContent="";
    el("atlasStatusLoteTitulo").textContent=itens.length===1?"Alterar status":"Alterar status em lote";
    modal.scrollTop=0;
    if(!modal.open)modal.showModal();
  }

  // Diagnóstico somente quando a RPC bloquear o lote; não altera nem libera vínculos.
  async function detalharBloqueios(atual){
    const banco=db();
    const terminaisPedido=new Set(["CANCELADO","CANCELADA","NEGADO","RECUSADO","ENTREGUE","RECEBIDO","RECEBIDO_COM_DIVERGENCIA"]);
    const terminaisRemessa=new Set(["CANCELADA","CANCELADO","RECEBIDA","RECEBIDA_DIVERGENCIA"]);
    const terminaisManut=new Set(["FECHADA","FINALIZADA","CANCELADA","CANCELADO","CONCLUIDA","CONCLUIDO","ENCERRADA","ENCERRADO","FINALIZADO","RECEBIDO"]);
    const codigos=new Map(atual.ids.map((id,i)=>[String(id),atual.codigos[i]]));
    const vinculos=new Map();
    async function consultar(tabela,colunas,campo,ids){
      const unicos=[...new Set(ids.map(String))], dados=[];
      for(let i=0;i<unicos.length;i+=80){
        const {data,error}=await banco.from(tabela).select(colunas).in(campo,unicos.slice(i,i+80));
        if(error)throw error;
        dados.push(...(data||[]));
      }
      return dados;
    }
    const [pedidosItens,remessaItens,manutencoes]=await Promise.all([
      consultar("itens_retirada","patrimonio_id,pedido_id,status","patrimonio_id",atual.ids),
      consultar("atlas_patrimonio_remessa_itens","patrimonio_id,remessa_id","patrimonio_id",atual.ids),
      consultar("manutencoes_patrimonio","id,patrimonio_id,codigo,status","patrimonio_id",atual.ids)
    ]);
    const [pedidos,remessas]=await Promise.all([
      consultar("pedidos_retirada","id,codigo,status","id",pedidosItens.map(i=>i.pedido_id).filter(Boolean)),
      consultar("atlas_patrimonio_remessas","id,codigo,status","id",remessaItens.map(i=>i.remessa_id).filter(Boolean))
    ]);
    const porPedido=new Map(pedidos.map(p=>[String(p.id),p]));
    const porRemessa=new Map(remessas.map(p=>[String(p.id),p]));
    function add(id,tipo,registro){
      const chave=String(id);
      if(!codigos.has(chave))return;
      if(!vinculos.has(chave))vinculos.set(chave,new Set());
      vinculos.get(chave).add(tipo+" "+(registro.codigo||("#"+registro.id))+" ("+String(registro.status||"status não informado").replaceAll("_"," ")+")");
    }
    pedidosItens.forEach(i=>{const p=porPedido.get(String(i.pedido_id));if(p&&!["CANCELADO","CANCELADA"].includes(i.status)&&!terminaisPedido.has(p.status))add(i.patrimonio_id,"Expedição",p);});
    remessaItens.forEach(i=>{const r=porRemessa.get(String(i.remessa_id));if(r&&!terminaisRemessa.has(r.status))add(i.patrimonio_id,"Remessa",r);});
    manutencoes.forEach(m=>{if(!terminaisManut.has(m.status))add(m.patrimonio_id,"Manutenção",m);});
    return [...vinculos].map(([id,registros])=>codigos.get(id)+": "+[...registros].join("; "));
  }

  async function confirmar(){
    if(ocupado||!selecao)return;
    const erro=el("atlasStatusLoteErro"), btn=el("atlasStatusLoteConfirmar"), cancelar=el("atlasStatusLoteCancelar");
    const destino=el("atlasStatusLoteDestino"), motivo=el("atlasStatusLoteMotivo");
    const novo=destino.value, justificativa=motivo.value.trim(), atual=selecao;
    const baixa=novo==='BAIXADO', individual=modoIndividual(), motivoBaixa=el('aslBaixaMotivo').value;
    erro.textContent="";
    if(!permitido()||patrimonioOffline()){erro.textContent="Sem permissão ou conexão. Nenhuma alteração realizada.";return;}
    const mudancas=atual.itens.filter(i=>i.status!==novo);
    if(!destinosPermitidos.has(novo)||!mudancas.length){erro.textContent='Escolha um novo status válido.';return;}
    if(baixa&&!motivosBaixa.includes(motivoBaixa)){erro.textContent='Selecione o motivo da baixa.';return;}
    const payload=atual.itens.map(i=>({...i,...(i.status!==novo?{observacao:individual?el('aslObs-'+i.id).value.trim():justificativa,...(baixa?{motivo_baixa:motivoBaixa}:{})}:{})}));
    const incompleto=payload.find(i=>i.status!==novo&&(i.observacao.length<5||i.observacao.length>500));
    if(incompleto){erro.textContent='Informe uma justificativa de 5 a 500 caracteres'+(individual?' para '+atual.codigos[atual.ids.indexOf(incompleto.id)]: '')+'.';if(individual)el('aslObs-'+incompleto.id)?.focus();else motivo.focus();return;}

    ocupado=true;const controles=[...modal.querySelectorAll('button,input,textarea,select')];const estados=controles.map(c=>c.disabled);controles.forEach(c=>c.disabled=true);btn.textContent="Salvando...";atualizarBotoes();
    let gravado=false;
    try{
      const {data,error}=await db().rpc("atlas_classificar_status_patrimonio_lote",{
        p_itens:payload,p_obra_id:atual.obraId,p_status_novo:novo,p_observacao:individual?null:justificativa
      });
      if(error)throw error;
      if(Number(data)!==mudancas.length)throw Error("Resposta inesperada. Recarregue e confira antes de repetir.");
      gravado=true;
      // Atualiza a lista local antes de recarregar, inclusive se a conexão cair.
      const ids=new Set(mudancas.map(i=>i.id));
      patrimonios=patrimonios.map(p=>ids.has(String(p.id))?{...p,status:novo}:p);
      modal.close();
      bdrCancelarSelecaoEtiquetas();
      renderizarPatrimonios();
      atlasAvisoPatrimonio(baixa?'Baixa registrada':"Status atualizado",mudancas.length+" patrimônio(s) alterado(s) para "+rotulo(novo)+".");
      await carregarPatrimonios();
    }catch(e){
      if(gravado){aviso("Status salvo. Atualize a página para conferir a lista.");}
      else if(String(e?.message||"").includes("O lote contém patrimônio vinculado")){
        const mensagem="Alteração bloqueada. Nenhum patrimônio do lote foi alterado. Resolva os vínculos abertos ou desmarque os itens bloqueados.";
        erro.textContent=mensagem+" Consultando os vínculos...";
        try{
          const mudar=new Set(mudancas.map(i=>i.id));
          const detalhes=await detalharBloqueios({ids:atual.ids.filter(id=>mudar.has(id)),codigos:atual.codigos.filter((_,i)=>mudar.has(atual.ids[i]))});
          erro.textContent=mensagem+(detalhes.length?"\n\n"+detalhes.join("\n"):"\n\nNão foi possível identificar os vínculos na consulta. Confira a expedição, remessas e manutenção.");
        }catch(_){erro.textContent=mensagem+"\n\nNão foi possível consultar os detalhes dos vínculos.";}
      }else erro.textContent=(e?.message||"Não foi possível concluir.")+" Confira os status antes de tentar novamente.";
    }finally{
      ocupado=false;controles.forEach((c,i)=>c.disabled=estados[i]);if(modal.open&&selecao)atualizarDestinoVisual();atualizarBotoes();
    }
  }

  window.AtlasStatusLote={definirFiltrados,atualizarBotoes,abrir};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",atualizarBotoes,{once:true});
  else atualizarBotoes();
})();
