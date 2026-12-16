/* =========================================================
   ATLAS MANUTENÇÃO — PORTAL DO FORNECEDOR
   Arquivo oficial: JS/atlasManutencaoFornecedor.js
========================================================= */
(function(){
  "use strict";

  const $=(s,c=document)=>c.querySelector(s);
  const $$=(s,c=document)=>[...c.querySelectorAll(s)];

  const state={token:null,dados:null,lote:null,loteItens:[],loteIndice:0,etapa:0,salvando:false,localDrafts:new Map(),dirty:false};

  function db(){
    return window.client||window.supabaseClient||globalThis.client;
  }

  function numero(v){
    if(typeof v==="number") return Number.isFinite(v)?v:0;

    const s=String(v??"")
      .trim()
      .replace(/R\$/gi,"")
      .replace(/\s/g,"");

    if(!s) return 0;

    if(s.includes(",")){
      return Number(s.replace(/\./g,"").replace(",","."))||0;
    }

    return Number(s)||0;
  }

  function brl(v){
    return Number(v||0).toLocaleString("pt-BR",{
      style:"currency",
      currency:"BRL"
    });
  }

  /* =======================================================
     MOEDA BRASILEIRA POR CENTAVOS
     1 -> 0,01 | 1500 -> 15,00 | 123456 -> 1.234,56
  ======================================================= */
  function formatarCentavos(centavos){
    return (Math.max(0,Number(centavos)||0)/100).toLocaleString("pt-BR",{
      minimumFractionDigits:2,
      maximumFractionDigits:2
    });
  }

  function valorEmCentavos(valor){
    return Math.max(0,Math.round(numero(valor)*100));
  }

  function valorCampoMoeda(input){
    return Number(input?.dataset?.centavos||0)/100;
  }

  function cursorFim(input){
    if(!input) return;
    requestAnimationFrame(()=>{
      try{
        const fim=String(input.value||"").length;
        input.setSelectionRange(fim,fim);
      }catch(_){}
    });
  }

  function renderMoeda(input){
    if(!input) return;
    input.value=formatarCentavos(input.dataset.centavos||0);
    cursorFim(input);
  }

  function definirMoeda(input,valor){
    if(!input) return;
    input.dataset.centavos=String(valorEmCentavos(valor));
    renderMoeda(input);
  }

  function adicionarDigitos(input,dado){
    const digitos=String(dado||"").replace(/\D/g,"");
    if(!digitos) return;

    let atual=String(Number(input.dataset.centavos||0));
    if(Number(atual)===0) atual="";

    input.dataset.centavos=String(Number((atual+digitos)||0));
    renderMoeda(input);
  }

  function apagarDigito(input){
    const atual=String(Number(input.dataset.centavos||0));
    input.dataset.centavos=
      atual.length>1
        ? String(Number(atual.slice(0,-1))||0)
        : "0";
    renderMoeda(input);
  }

  function ligarCampoMoeda(input){
    if(!input||input.dataset.moedaLigada==="1") return;

    input.dataset.moedaLigada="1";
    input.type="text";
    input.inputMode="numeric";
    input.autocomplete="off";
    input.removeAttribute("min");
    input.removeAttribute("max");
    input.removeAttribute("step");

    definirMoeda(input,input.value);

    const suportaBeforeInput=("onbeforeinput" in input);

    if(suportaBeforeInput){
      input.addEventListener("beforeinput",e=>{
        const tipo=String(e.inputType||"");
        const dado=String(e.data||"");

        if(tipo==="insertText"||tipo==="insertCompositionText"){
          if(!/^[0-9.,]+$/.test(dado)){
            e.preventDefault();
            return;
          }

          e.preventDefault();

          // Vírgula e ponto são opcionais.
          adicionarDigitos(input,dado);
          state.dirty=true;
          recalcular();
          return;
        }

        if(tipo==="deleteContentBackward"){
          e.preventDefault();
          apagarDigito(input);
          state.dirty=true;
          recalcular();
          return;
        }

        if(tipo==="deleteContentForward"){
          e.preventDefault();
          input.dataset.centavos="0";
          renderMoeda(input);
          state.dirty=true;
          recalcular();
        }
      });
    }else{
      input.addEventListener("keydown",e=>{
        if(e.ctrlKey||e.metaKey||e.altKey) return;

        if(/^[0-9]$/.test(e.key)){
          e.preventDefault();
          adicionarDigitos(input,e.key);
          state.dirty=true;
          recalcular();
          return;
        }

        if(e.key==="Backspace"){
          e.preventDefault();
          apagarDigito(input);
          state.dirty=true;
          recalcular();
          return;
        }

        if(e.key==="Delete"){
          e.preventDefault();
          input.dataset.centavos="0";
          renderMoeda(input);
          state.dirty=true;
          recalcular();
          return;
        }

        if(e.key===","||e.key==="."){
          e.preventDefault();
        }
      });
    }

    input.addEventListener("paste",e=>{
      e.preventDefault();

      const texto=String(e.clipboardData?.getData("text")||"");
      const digitos=texto.replace(/\D/g,"");

      if(!digitos) return;

      input.dataset.centavos=String(Number(digitos)||0);
      renderMoeda(input);
      state.dirty=true;
      recalcular();
    });

    input.addEventListener("focus",()=>cursorFim(input));
    input.addEventListener("click",()=>cursorFim(input));
    input.addEventListener("blur",()=>{
      renderMoeda(input);
      recalcular();
    });
  }

  function esc(v){
    return String(v??"").replace(/[&<>'"]/g,ch=>({
      "&":"&amp;",
      "<":"&lt;",
      ">":"&gt;",
      "'":"&#39;",
      '"':"&quot;"
    }[ch]));
  }

  function mostrarErro(msg){
    $("#portalLoading").hidden=true;
    $("#portalConteudo").hidden=true;
    $("#portalSucesso").hidden=true;
    $("#portalErro").hidden=false;
    $("#portalErroTexto").textContent=msg;
  }

  let avisoTimer=null;
  function avisoPortal(msg,tipo="erro"){
    const el=$("#portalAviso");
    if(!el) return;
    clearTimeout(avisoTimer);
    el.textContent=String(msg||"");
    el.dataset.tipo=tipo;
    el.hidden=false;
    avisoTimer=setTimeout(()=>{el.hidden=true;},4500);
  }

  function totalRascunhoLote(orcamento){
    const o=orcamento||{};
    const pecas=(Array.isArray(o.itens)?o.itens:[]).reduce((soma,item)=>
      soma+(numero(item?.quantidade||0)*numero(item?.valor_unitario||0)),0);
    return Math.max(0,pecas+numero(o.mao_obra||0)+numero(o.frete||0)+numero(o.outros_custos||0)-numero(o.desconto||0));
  }

  function renderRevisaoLote(){
    const lista=$("#loteRevisaoItens");
    $("#loteRevisao").hidden=false;
    $("#revisaoIndividual").hidden=true;
    lista.innerHTML=state.loteItens.map((item,indice)=>{
      const p=item?.dados?.patrimonio||{}, o=item?.rascunho||{};
      return `<button type="button" class="forn-review-item" data-revisar-indice="${indice}">
        <span><b>${esc(p.nome||p.nome_bem||"Patrimônio")}</b><small>${esc(p.codigo||p.codigo_qr||("Item "+(indice+1)))}</small><small>${esc(o.diagnostico||"Preenchido")}</small></span>
        <span class="forn-review-total"><small>Total</small><b>${brl(totalRascunhoLote(o))}</b></span>
        <span class="forn-review-action">Revisar / editar →</span>
      </button>`;
    }).join("");
    $("#totalLote").textContent=brl(state.loteItens.reduce((t,i)=>t+totalRascunhoLote(i.rascunho),0));
  }

  function atualizarEnvioLote(){
    const feitos=state.loteItens.filter(x=>x.preenchido).length;
    $("#loteProgresso").textContent=`${feitos} de ${state.loteItens.length} preenchidos · Item ${state.loteIndice+1} de ${state.loteItens.length}`;
    $("#loteBarra").max=state.loteItens.length||1;
    $("#loteBarra").value=feitos;
  }

  function atualizarDetalhesEquipamento(aberto){
    const botao=$("#btnDetalhesEquipamento");
    const ficha=$(".asset-card");
    if(!botao||!ficha)return;
    ficha.classList.toggle("asset-expanded",aberto);
    botao.setAttribute("aria-expanded",String(aberto));
    botao.innerHTML=aberto?'Ocultar detalhes <span aria-hidden="true">⌃</span>':'Ver detalhes do equipamento <span aria-hidden="true">⌄</span>';
  }

  function preencher(d){
    state.dados=d;

    const m=d?.manutencao||{};
    const p=d?.patrimonio||{};
    const o=d?.orcamento||{};

    $("#ordemCodigo").textContent=m.codigo||"Ordem de manutenção";
    $("#patCodigo").textContent=p.codigo||"-";
    $("#patNome").textContent=p.nome||"-";
    $("#patMarcaModelo").textContent=[p.marca,p.modelo].filter(Boolean).join(" • ")||"-";
    $("#patSerie").textContent=p.numero_serie||"-";
    $("#patLocal").textContent=p.localizacao||"-";
    $("#defeitoInformado").textContent=m.motivo||"-";
    atualizarDetalhesEquipamento(false);

    $("#fornecedorNome").value=o.fornecedor_nome||m.fornecedor_nome||"";
    $("#diagnostico").value=o.diagnostico||"";
    $("#causaProvavel").value=o.causa_provavel||"";
    $("#servicoRecomendado").value=o.servico_recomendado||"";
    $("#maoObraDescricao").value=o.mao_obra_descricao||"";

    definirMoeda($("#maoObra"),o.mao_obra||0);
    definirMoeda($("#frete"),o.frete||0);
    definirMoeda($("#outrosCustos"),o.outros_custos||0);
    definirMoeda($("#desconto"),o.desconto||0);

    $("#prazoDias").value=o.prazo_dias??"";
    $("#garantiaDias").value=o.garantia_dias??"";
    $("#observacoes").value=o.observacoes||"";
    $("#urlOrcamento").value=o.url_orcamento||"";

    const itens=Array.isArray(o.itens)?o.itens:[];

    $("#itensOrcamento").innerHTML="";

    itens.forEach(i=>adicionarItem(i));
    $$("details.optional").forEach(el=>{el.open=[...el.querySelectorAll("input,textarea")].some(c=>c.dataset.moedaLigada==="1"?valorCampoMoeda(c)>0:!!c.value.trim());});
    $$("[aria-invalid]").forEach(el=>el.removeAttribute("aria-invalid"));
    recalcular();

    $("#portalLoading").hidden=true;
    $("#portalErro").hidden=true;
    $("#portalConteudo").hidden=false;
  }

  function adicionarItem(item={}, focar=false){
    const row=document.createElement("div");
    row.className="forn-item-row";
    row.innerHTML=`
      <label class="part-description">Descrição da peça / material<input class="item-desc" type="text" placeholder="Ex.: rolamento" value="${esc(item.descricao||"")}"></label>
      <label class="part-ref">Referência (opcional)<input class="item-ref" type="text" placeholder="Código" value="${esc(item.codigo_referencia||"")}"></label>
      <label>Quantidade<input class="item-qtd" type="number" min="0.001" step="0.001" value="${esc(item.quantidade??1)}"></label>
      <label>Valor unitário (R$)<input class="item-unit forn-money" type="text" inputmode="numeric" autocomplete="off" data-moeda-brl value="0,00"></label>
      <div class="part-bottom"><span>Subtotal</span><strong class="item-total">R$ 0,00</strong><button class="item-remove" type="button" aria-label="Remover peça">Remover</button></div>
    `;
    const unitario=$(".item-unit",row);
    ligarCampoMoeda(unitario);
    definirMoeda(unitario,item.valor_unitario||0);
    $(".item-qtd",row).addEventListener("input",recalcular);
    $(".item-desc",row).addEventListener("input",recalcular);
    $(".item-ref",row).addEventListener("input",recalcular);
    $(".item-remove",row).addEventListener("click",()=>{row.remove();state.dirty=true;recalcular();});
    $("#itensOrcamento").appendChild(row);
    recalcular();
    if(focar){state.dirty=true;$(".item-desc",row).focus();}
  }

  function itensPayload(){
    return $$(".forn-item-row")
      .map(row=>{
        const quantidade=Math.max(0,numero($(".item-qtd",row).value));
        const valor_unitario=valorCampoMoeda($(".item-unit",row));

        return {
          descricao:$(".item-desc",row).value.trim(),
          codigo_referencia:$(".item-ref",row).value.trim(),
          quantidade,
          valor_unitario,
          valor_total:quantidade*valor_unitario
        };
      })
      .filter(i=>i.descricao);
  }

  function recalcular(){
    let pecas=0;

    $$(".forn-item-row").forEach(row=>{
      const qtd=Math.max(0,numero($(".item-qtd",row).value));
      const unit=valorCampoMoeda($(".item-unit",row));
      const total=qtd*unit;

      if($(".item-desc",row).value.trim()) pecas+=total;
      $(".item-total",row).textContent=brl(total);
    });

    const total=Math.max(
      0,
      pecas+
      valorCampoMoeda($("#maoObra"))+
      valorCampoMoeda($("#frete"))+
      valorCampoMoeda($("#outrosCustos"))-
      valorCampoMoeda($("#desconto"))
    );

    $("#totalPecasTabela").textContent=brl(pecas);
    $("#totalPecas").textContent=brl(pecas);
    $("#totalOrcamento").textContent=brl(total);
    $("#totalRodape").textContent=brl(total);
    $("#resumoMaoObra").textContent=brl(valorCampoMoeda($("#maoObra")));
    $("#resumoPecasLinha").dataset.empty=String(pecas===0);
    $("#resumoMaoObraLinha").dataset.empty=String(valorCampoMoeda($("#maoObra"))===0);
    const extras=valorCampoMoeda($("#frete"))+valorCampoMoeda($("#outrosCustos"))-valorCampoMoeda($("#desconto"));
    $("#resumoExtras").hidden=extras===0;
    $("#resumoExtrasValor").textContent=brl(extras);
    $("#resumoExtras span").textContent=valorCampoMoeda($("#frete")) && !valorCampoMoeda($("#outrosCustos")) && !valorCampoMoeda($("#desconto")) ? "Frete" : "Outros custos líquidos";
    $("#itensVazios").hidden=$("#itensOrcamento").children.length>0;
    return total;
  }

  function payloadAtual(validar=true){
    const fornecedor=$("#fornecedorNome").value.trim(), diagnostico=$("#diagnostico").value.trim(), servico=$("#servicoRecomendado").value.trim();
    if(validar&&fornecedor.length<2) throw new Error("Informe o nome da empresa/oficina.");
    if(validar&&diagnostico.length<5) throw new Error("Informe o diagnóstico com pelo menos 5 caracteres.");
    if(validar&&servico.length<5) throw new Error("Informe o serviço recomendado.");
    return {fornecedor_nome:fornecedor,diagnostico,causa_provavel:$("#causaProvavel").value.trim(),servico_recomendado:servico,mao_obra_descricao:$("#maoObraDescricao").value.trim(),mao_obra:valorCampoMoeda($("#maoObra")),frete:valorCampoMoeda($("#frete")),outros_custos:valorCampoMoeda($("#outrosCustos")),desconto:valorCampoMoeda($("#desconto")),prazo_dias:$("#prazoDias").value===""?null:numero($("#prazoDias").value),garantia_dias:$("#garantiaDias").value===""?null:numero($("#garantiaDias").value),observacoes:$("#observacoes").value.trim(),url_orcamento:$("#urlOrcamento").value.trim(),itens:itensPayload()};
  }

  function renderItemLote(indice){
    state.loteIndice=Math.max(0,Math.min(indice,state.loteItens.length-1));
    const item=state.loteItens[state.loteIndice]; if(!item)return;
    const d=item.dados||{}, local=state.localDrafts.get(state.loteIndice);
    preencher({...d,orcamento:local||item.rascunho||d.orcamento||{}});
    if(state.lote?.fornecedor_nome && !$("#fornecedorNome").value) $("#fornecedorNome").value=state.lote.fornecedor_nome;
    $("#loteCodigo").textContent=state.lote?.codigo||"Lote";
    state.dirty=!!local;
    atualizarEnvioLote();
    mostrarEtapa(0);
  }

  async function salvarItemLote(){
    const item=state.loteItens[state.loteIndice];
    if(!item||state.salvando)return;
    if(!validarEtapa(0)||!validarEtapa(1)||!validarEtapa(2))return;
    state.salvando=true;
    atualizarAcoes();
    try{
      const payload=payloadAtual(true);
      const {error}=await db().rpc("atlas_manutencao_lote_salvar_item",{p_token:state.token,p_manutencao_id:Number(item.manutencao_id),p_orcamento:payload});
      if(error)throw error;
      item.rascunho=payload;item.preenchido=true;
      state.localDrafts.delete(state.loteIndice);state.dirty=false;
      atualizarEnvioLote();
      const restante=state.loteItens.findIndex(x=>!x.preenchido);
      if(restante<0){
        renderRevisaoLote();mostrarEtapa(3);
        avisoPortal("Orçamentos salvos. Confira antes de enviar.","sucesso");
      }else{
        renderItemLote(restante);
        avisoPortal("Patrimônio salvo. Continue com o próximo.","sucesso");
      }
    }catch(e){avisoPortal(e?.message||"Não foi possível salvar este patrimônio.","erro");}
    finally{state.salvando=false;atualizarAcoes();}
  }

  async function tentarCarregarLote(banco){
    const {data,error}=await banco.rpc("atlas_manutencao_lote_fornecedor_dados",{p_token:state.token});
    if(error){ if(/does not exist|não existe|function/i.test(String(error.message||""))) return false; throw error; }
    if(!data?.lote) return false;
    state.lote=data.lote; state.loteItens=Array.isArray(data.itens)?data.itens:[];
    if(!state.loteItens.length) throw new Error("Este lote não possui patrimônios disponíveis.");
    $("#loteNavegacao").hidden=false;
    $("#textoEnvio").textContent="Confira os orçamentos do lote. Você pode editar qualquer patrimônio antes de enviar.";
    $("#btnEnviarOrcamento").textContent="Enviar lote para a BDR";
    $("#portalLoading").hidden=true;$("#portalConteudo").hidden=false;
    const indice=state.loteItens.findIndex(x=>!x.preenchido);
    renderItemLote(indice<0?0:indice);
    if(indice<0){renderRevisaoLote();mostrarEtapa(3,false);}
    return true;
  }

  async function carregar(){
    state.token=new URLSearchParams(location.search).get("t");

    if(!state.token){
      mostrarErro("O link não contém um token de acesso.");
      return;
    }

    try{
      const banco=db();
      if(!banco) throw new Error("Conexão com o banco de dados indisponível.");

      if(await tentarCarregarLote(banco)) return;

      const {data:estado,error:erroEstado}=await banco.rpc(
        "atlas_manutencao_fornecedor_estado",
        {p_token:state.token}
      );

      if(erroEstado) throw erroEstado;

      if(estado?.bloqueado){
        $("#portalLoading").hidden=true;
        $("#portalConteudo").hidden=true;
        $("#portalErro").hidden=true;
        $("#portalSucesso").hidden=false;

        const titulo=$("#portalSucesso h2");
        const paragrafos=$$("#portalSucesso p");

        if(titulo) titulo.textContent="Orçamento já enviado";

        if(paragrafos[0]){
          paragrafos[0].innerHTML=
            `A BDR já recebeu este orçamento`+
            (estado.valor_total!=null?` no valor de <b>${brl(estado.valor_total)}</b>`:"")+
            `. Este link foi encerrado e não permite novas alterações.`;
        }

        if(paragrafos[1]){
          paragrafos[1].textContent=
            "Se a BDR solicitar um ajuste, será disponibilizado um novo acesso.";
        }

        $("#ordemCodigo").textContent=estado.codigo||"Ordem de manutenção";
        return;
      }

      const {data,error}=await banco.rpc(
        "atlas_manutencao_fornecedor_dados",
        {p_token:state.token}
      );

      if(error) throw error;

      preencher(data);
      state.dirty=false;mostrarEtapa(0,false);

    }catch(e){
      mostrarErro(e?.message||"Link inválido ou expirado.");
    }
  }

  async function enviar(){
    if(state.salvando||state.etapa!==3)return;
    if(state.lote&&!state.loteItens.every(x=>x.preenchido)){
      avisoPortal("Complete todos os patrimônios antes de enviar.","erro");return;
    }
    if(!state.lote&&(!validarEtapa(0)||!validarEtapa(1)||!validarEtapa(2)))return;
    const botao=$("#btnEnviarOrcamento"), texto=botao.textContent;
    state.salvando=true;atualizarAcoes();botao.textContent="Enviando...";
    try{
      const banco=db();
      if(!banco)throw new Error("Conexão com o banco de dados indisponível.");
      const result=state.lote
        ?await banco.rpc("atlas_manutencao_lote_finalizar",{p_token:state.token})
        :await banco.rpc("atlas_manutencao_fornecedor_enviar_orcamento",{p_token:state.token,p_orcamento:payloadAtual(true)});
      if(result.error)throw result.error;
      $("#portalConteudo").hidden=true;$("#portalSucesso").hidden=false;
      if(state.lote){
        const total=result.data?.valor_total??state.loteItens.reduce((t,i)=>t+totalRascunhoLote(i.rascunho),0);
        $("#portalSucesso p").textContent=`A BDR recebeu ${result.data?.quantidade||state.loteItens.length} orçamento(s). Total informado: ${brl(total)}.`;
      }else $("#sucessoTotal").textContent=brl(result.data?.valor_total??recalcular());
      window.scrollTo(0,0);
    }catch(e){avisoPortal(e?.message||"Não foi possível enviar o orçamento.","erro");}
    finally{state.salvando=false;botao.textContent=texto;atualizarAcoes();}
  }

  function atualizarAcoes(){
    const etapa=state.etapa, lote=!!state.lote;
    $("#etapaLegenda").textContent=`Etapa ${etapa+1} de 4`;
    $("#btnVoltarEtapa").hidden=etapa===0||(lote&&etapa===3);
    $("#btnLoteAnterior").hidden=!lote||etapa!==0||state.loteIndice===0;
    $("#btnSalvarProximo").hidden=etapa===3;
    $("#btnEnviarOrcamento").hidden=etapa!==3;
    $("#btnEnviarOrcamento").disabled=state.salvando;
    $("#btnSalvarProximo").disabled=state.salvando;
    $("#btnVoltarEtapa").disabled=state.salvando;
    $("#btnLoteAnterior").disabled=state.salvando;
    $("#btnSalvarProximo").textContent=state.salvando?"Salvando...":etapa===2?(lote?"Salvar e continuar →":"Revisar orçamento →"):"Continuar →";
    const totalLote= lote&&etapa===3;
    $("#totalRodape").textContent=totalLote?brl(state.loteItens.reduce((t,i)=>t+totalRascunhoLote(i.rascunho),0)):$("#totalOrcamento").textContent;
    $(".portal-layout").classList.toggle("reviewing-lote",totalLote);
  }

  function decorarPortal(){
    const entries=[[".asset-top","doc"],[".estimate-card > span","money"],["#resumoMaoObraLinha > span","tool"],["#resumoPecasLinha > span","box"],["[data-etapa='3'] .section-header h2","doc"]];
    entries.forEach(([selector,icon])=>{const el=$(selector);if(el&&!el.querySelector("svg"))el.insertAdjacentHTML("afterbegin",reviewIcon(icon));});
    const titulo=$(".estimate-card > span");if(titulo){const node=[...titulo.childNodes].find(n=>n.nodeType===3);if(node)node.textContent="Resumo do orçamento";}
  }
  function mostrarEtapa(etapa,scroll=true){
    decorarPortal();
    state.etapa=etapa;
    $(".portal-layout").dataset.current=String(etapa);
    $$("[data-etapa]").forEach(el=>el.hidden=Number(el.dataset.etapa)!==etapa);
    $$("[data-indicador]").forEach(el=>{
      const n=Number(el.dataset.indicador);
      el.classList.toggle("active",n===etapa);el.classList.toggle("complete",n<etapa);
      $(".step-num",el).textContent=n<etapa?"✓":String(n+1);
      if(n===etapa)el.setAttribute("aria-current","step");else el.removeAttribute("aria-current");
    });
    atualizarAcoes();
    if(scroll){
      const panel=$(`[data-etapa="${etapa}"]`);
      panel?.querySelector("h2")?.focus({preventScroll:true});
      if(window.matchMedia?.("(min-width: 761px)").matches){
        if(panel)panel.scrollTop=0;
      }else if(etapa===0)window.scrollTo({top:0,behavior:"auto"});
      else $(".steps")?.scrollIntoView({behavior:"auto",block:"start"});
    }
  }

  function falha(etapa,campo,msg){
    mostrarEtapa(etapa);campo.closest("details")?.setAttribute("open","");
    campo.setAttribute("aria-invalid","true");campo.focus();
    avisoPortal(msg,"erro");return false;
  }

  function validarEtapa(etapa){
    if(etapa===0){
      for(const [id,min,msg] of [["fornecedorNome",2,"Informe o nome da empresa/oficina."],["diagnostico",5,"Informe o diagnóstico com pelo menos 5 caracteres."],["servicoRecomendado",5,"Informe o serviço recomendado."]]){
        const campo=$("#"+id);if(campo.value.trim().length<min)return falha(0,campo,msg);
      }
    }
    if(etapa===1){
      for(const row of $$(".forn-item-row")){
        const desc=$(".item-desc",row),qtd=$(".item-qtd",row),unit=$(".item-unit",row),ref=$(".item-ref",row);
        if(!desc.value.trim()&&(valorCampoMoeda(unit)>0||ref.value.trim()||qtd.value!=="1"))return falha(1,desc,"Informe a descrição da peça ou remova a linha.");
        if(desc.value.trim()&&(!qtd.value||!qtd.validity.valid||numero(qtd.value)<=0))return falha(1,qtd,"Informe uma quantidade maior que zero.");
      }
    }
    if(etapa===2){
      for(const id of ["prazoDias","garantiaDias","urlOrcamento"]){
        const c=$("#"+id);if(c.value&&(!c.validity.valid||(id==="urlOrcamento"&&!/^https?:\/\//i.test(c.value))))return falha(2,c,id==="urlOrcamento"?"Informe um link válido, começando com https://.":"Informe uma quantidade válida de dias.");
      }
    }
    return true;
  }

  function reviewIcon(name){const paths={"tool": "<path d=\"M14 6a5 5 0 0 0-6 6L3 17a2 2 0 0 0 4 4l5-5a5 5 0 0 0 6-6l-4 3-3-3z\"/>", "box": "<path d=\"m3 7 9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10\"/>", "truck": "<path d=\"M2 5h12v12H2z M14 9h4l4 5v3h-8\"/><circle cx=\"6\" cy=\"19\" r=\"2\"/><circle cx=\"18\" cy=\"19\" r=\"2\"/>", "calendar": "<rect x=\"3\" y=\"5\" width=\"18\" height=\"16\" rx=\"2\"/><path d=\"M7 2v6 M17 2v6 M3 10h18 M8 15l3 3 5-5\"/>", "money": "<ellipse cx=\"12\" cy=\"5\" rx=\"8\" ry=\"3\"/><path d=\"M4 5v14c0 4 16 4 16 0V5 M4 12c0 4 16 4 16 0\"/>", "edit": "<path d=\"m4 16 12-12 4 4L8 20H4z M13 7l4 4\"/>", "doc": "<rect x=\"5\" y=\"3\" width=\"14\" height=\"18\" rx=\"2\"/><path d=\"M8 8h8 M8 12h8 M8 16h5\"/>"};return `<svg class="review-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.doc}</svg>`;}
  function renderRevisaoIndividual(){
    $("#loteRevisao").hidden=true;
    $("#revisaoIndividual").hidden=false;
    const o=payloadAtual(false);
    const campo=(titulo,v)=>v==null||v===""?"":`<div><dt>${esc(titulo)}</dt><dd>${esc(v)}</dd></div>`;
    const secao=(titulo,etapa,conteudo,icon,lista=true)=>`<section class="review-block review-section ${lista?'review-info':'review-budget'}"><div class="review-heading"><h3>${reviewIcon(icon)}${titulo}</h3><button type="button" class="review-edit" data-editar-etapa="${etapa}">${reviewIcon('edit')}Editar</button></div>${lista?`<dl>${conteudo}</dl>`:conteudo}</section>`;
    const linha=(titulo,valor,descricao,icon)=>`<div class="budget-row">${reviewIcon(icon)}<div><strong>${esc(titulo)}</strong>${descricao?`<small>${esc(descricao)}</small>`:''}</div><b>${esc(valor)}</b></div>`;
    const qtd=v=>Number(v||0).toLocaleString('pt-BR',{maximumFractionDigits:3});
    const custos=linha('Mão de obra',brl(o.mao_obra),o.mao_obra_descricao,'tool')+o.itens.map(i=>linha(i.descricao,brl(i.valor_total),[i.codigo_referencia?'Ref.: '+i.codigo_referencia:'','Quantidade: '+qtd(i.quantidade),'Valor unitário: '+brl(i.valor_unitario)].filter(Boolean).join(' · '),'box')).join('')+(o.frete?linha('Frete',brl(o.frete),'','truck'):'')+(o.outros_custos?linha('Outros custos',brl(o.outros_custos),'','money'):'')+(o.desconto?linha('Desconto','− '+brl(o.desconto),'','money'):'');
    $("#revisaoIndividual").innerHTML=`<div class="review-pair">${secao('Diagnóstico e serviço',0,campo('Empresa / oficina',o.fornecedor_nome)+campo('Diagnóstico',o.diagnostico)+campo('Serviço recomendado',o.servico_recomendado)+campo('Causa provável',o.causa_provavel),'tool')}${secao('Prazo e garantia',2,campo('Prazo estimado',o.prazo_dias==null?'Não informado':o.prazo_dias+' dias')+campo('Garantia',o.garantia_dias==null?'Não informada':o.garantia_dias+' dias')+campo('Observações',o.observacoes)+campo('Link',o.url_orcamento),'calendar')}</div>${secao('Composição do orçamento',1,custos,'box',false)}<div class="review-grand"><span>${reviewIcon('money')}Total do orçamento</span><strong>${brl(recalcular())}</strong></div>`;
  }

  function avancar(){
    if(state.salvando)return;
    if(!validarEtapa(state.etapa))return;
    if(state.etapa<2){mostrarEtapa(state.etapa+1);return;}
    if(!validarEtapa(0)||!validarEtapa(1))return;
    if(state.lote){salvarItemLote();return;}
    renderRevisaoIndividual();mostrarEtapa(3);
  }

  document.addEventListener("click",evento=>{
    if(state.salvando)return;
    const revisar=evento.target.closest?.("[data-revisar-indice]");
    if(revisar){renderItemLote(Number(revisar.dataset.revisarIndice));return;}
    const editar=evento.target.closest?.("[data-editar-etapa]");
    if(editar)mostrarEtapa(Number(editar.dataset.editarEtapa));
  });

  document.addEventListener("DOMContentLoaded",()=>{
    $$("[data-moeda-brl]").forEach(ligarCampoMoeda);
    $("#portalConteudo").addEventListener("input",e=>{state.dirty=true;e.target.removeAttribute("aria-invalid");});
    $("#btnDetalhesEquipamento")?.addEventListener("click",e=>atualizarDetalhesEquipamento(e.currentTarget.getAttribute("aria-expanded")!=="true"));
    $("#btnAdicionarItem").addEventListener("click",()=>adicionarItem({},true));
    $("#btnEnviarOrcamento").addEventListener("click",enviar);
    $("#btnSalvarProximo").addEventListener("click",avancar);
    $("#btnVoltarEtapa").addEventListener("click",()=>mostrarEtapa(Math.max(0,state.etapa-1)));
    $("#btnLoteAnterior").addEventListener("click",()=>{
      if(state.dirty){
        state.localDrafts.set(state.loteIndice,payloadAtual(false));
        state.loteItens[state.loteIndice].preenchido=false;
      }
      renderItemLote(state.loteIndice-1);
    });
    carregar();
  });
})();
