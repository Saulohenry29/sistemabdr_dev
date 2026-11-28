/* Atlas Patrimônio — status em lote; reutiliza a seleção e os filtros da lista. */
(function(){
  "use strict";
  let filtrados=[], ocupado=false, modal=null, selecao=null;
  const statusPermitidos=new Set(["ESTOQUE","EM_USO"]);
  const rotulo=s=>s==="ESTOQUE"?"Em estoque":"Em uso";
  const permitido=()=>usuarioTemPermissao("PATRIMONIO_MOVIMENTAR");
  const apto=p=>p && p.ativo===true && statusPermitidos.has(p.status) &&
    !p.__offline_pendente && !p.__atlas_remessa && p.id && p.obra_id && p.codigo_qr;
  const aviso=(msg)=>alert(msg);
  const el=id=>document.getElementById(id);

  function atualizarBotoes(){
    const pode=bdrModoSelecaoEtiquetas && permitido();
    const todos=el("bdrBotaoTodosFiltrados");
    const quantidade=filtrados.filter(apto).length;
    if(todos){
      todos.style.display=pode?"inline-flex":"none";
      todos.disabled=ocupado||quantidade===0;
      todos.textContent="Adicionar filtrados ("+quantidade+")";
      todos.title="Adiciona os itens aptos de todas as páginas do filtro atual.";
    }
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
  function selecionarFiltrados(){
    if(ocupado||!permitido()||!bdrModoSelecaoEtiquetas)return;
    bdrSincronizarSelecaoVisivel();
    filtrados.filter(apto).forEach(p=>bdrEtiquetasSelecionadas.add(String(p.codigo_qr)));
    document.querySelectorAll(".bdr-etiqueta-check").forEach(c=>{
      c.checked=bdrEtiquetasSelecionadas.has(String(c.dataset.codigo||""));
    });
    bdrAtualizarContadorEtiquetas();
  }

  function criarModal(){
    if(modal)return modal;
    modal=document.createElement("dialog");
    modal.setAttribute("aria-labelledby","atlasStatusLoteTitulo");
    modal.style.cssText="width:min(560px,calc(100% - 32px));max-height:85vh;overflow:auto;border:1px solid #cbd5e1;border-radius:14px;padding:22px;box-sizing:border-box;background:#fff;color:#0f172a;box-shadow:0 16px 60px #0003";
    modal.innerHTML='<h2 id="atlasStatusLoteTitulo" style="margin:0 0 10px;font-size:20px">Alterar status em lote</h2>'+
      '<p id="atlasStatusLoteResumo" style="margin:0 0 12px"></p>'+
      '<details open><summary>Conferir patrimônios selecionados</summary><ul id="atlasStatusLoteGrupos" style="max-height:160px;overflow:auto;padding-left:22px"></ul></details>'+
      '<label for="atlasStatusLoteDestino" style="display:block;margin-top:14px;font-weight:700">Novo status</label>'+
      '<select id="atlasStatusLoteDestino" style="width:100%;padding:9px;border:1px solid #cbd5e1;border-radius:8px"><option value="">Selecione</option><option value="EM_USO">Em uso</option><option value="ESTOQUE">Em estoque</option></select>'+
      '<label for="atlasStatusLoteMotivo" style="display:block;margin-top:14px;font-weight:700">Justificativa (obrigatória)</label>'+
      '<textarea id="atlasStatusLoteMotivo" maxlength="500" rows="3" style="width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:9px"></textarea>'+
      '<p id="atlasStatusLoteErro" role="alert" style="color:#b91c1c;font-size:13px"></p>'+
      '<div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap"><button type="button" class="bdr-lote-cancelar" id="atlasStatusLoteCancelar">Cancelar</button><button type="button" class="bdr-lote-selecionar" id="atlasStatusLoteConfirmar">Confirmar alteração</button></div>';
    document.body.appendChild(modal);
    el("atlasStatusLoteCancelar").addEventListener("click",()=>{if(!ocupado)modal.close();});
    el("atlasStatusLoteConfirmar").addEventListener("click",confirmar);
    modal.addEventListener("cancel",e=>{if(ocupado)e.preventDefault();});
    modal.addEventListener("close",()=>{selecao=null;});
    return modal;
  }

  function abrir(){
    if(ocupado||!permitido())return;
    if(patrimonioOffline())return aviso("Conecte-se à internet para alterar status em lote.");
    const itens=bdrPatrimoniosSelecionadosAtuais();
    if(!itens.length||itens.length!==bdrEtiquetasSelecionadas.size)return aviso("Seleção desatualizada. Cancele e selecione novamente.");
    if(itens.length>1000)return aviso("Selecione até 1.000 patrimônios por operação.");
    if(itens.some(p=>!apto(p)))return aviso("Selecione somente patrimônios ativos em estoque ou em uso, sem remessa ou sincronização pendente.");
    if(new Set(itens.map(p=>String(p.obra_id))).size!==1)return aviso("Selecione patrimônios de uma única obra.");
    if(new Set(itens.map(p=>p.status)).size!==1)return aviso("Selecione patrimônios com o mesmo status atual.");
    const obraId=String(itens[0].obra_id);
    if(!usuarioPodeVerTodasObras()&&!idsObrasAtuacaoUsuarioBDR().includes(obraId))return aviso("Você não tem acesso a essa obra.");
    const origem=itens[0].status;
    selecao={obraId,origem,ids:itens.map(p=>String(p.id)),codigos:itens.map(p=>String(p.codigo_qr))};
    criarModal();
    const obra=obras.find(o=>String(o.id)===obraId);
    el("atlasStatusLoteResumo").textContent=itens.length+" patrimônio(s) • "+(obra?(obra.codigo_obra+" - "+obra.nome):"Obra "+obraId)+" • "+rotulo(origem);
    const grupos=new Map();
    itens.forEach(p=>{const nome=p.nome_bem||"Sem descrição";if(!grupos.has(nome))grupos.set(nome,[]);grupos.get(nome).push(String(p.codigo_qr));});
    const lista=el("atlasStatusLoteGrupos");lista.replaceChildren();
    [...grupos].sort((a,b)=>a[0].localeCompare(b[0],"pt-BR")).forEach(([nome,codigos])=>{
      const li=document.createElement("li"), detalhes=document.createElement("details"), titulo=document.createElement("summary"), cod=document.createElement("div");
      titulo.textContent=nome+" ("+codigos.length+")";cod.textContent=codigos.join(", ");
      cod.style.cssText="font-size:12px;overflow-wrap:anywhere;padding:4px 0 8px";
      detalhes.append(titulo,cod);li.append(detalhes);lista.append(li);
    });
    const destino=el("atlasStatusLoteDestino");
    [...destino.options].forEach(o=>{o.disabled=o.value===origem;});
    destino.value=origem==="ESTOQUE"?"EM_USO":"ESTOQUE";
    el("atlasStatusLoteMotivo").value="";
    el("atlasStatusLoteErro").textContent="";
    el("atlasStatusLoteTitulo").textContent=itens.length===1?"Alterar status":"Alterar status em lote";
    el("atlasStatusLoteConfirmar").textContent="Confirmar alteração ("+itens.length+")";
    if(!modal.open)modal.showModal();
  }

  async function confirmar(){
    if(ocupado||!selecao)return;
    const erro=el("atlasStatusLoteErro"), btn=el("atlasStatusLoteConfirmar"), cancelar=el("atlasStatusLoteCancelar");
    const destino=el("atlasStatusLoteDestino"), motivo=el("atlasStatusLoteMotivo");
    const novo=destino.value, justificativa=motivo.value.trim(), atual=selecao;
    erro.textContent="";
    if(!permitido()||patrimonioOffline()){erro.textContent="Sem permissão ou conexão. Nenhuma alteração realizada.";return;}
    if(!statusPermitidos.has(novo)||novo===atual.origem||justificativa.length<5){erro.textContent="Escolha o novo status e informe uma justificativa com pelo menos 5 caracteres.";return;}
    ocupado=true;btn.disabled=cancelar.disabled=destino.disabled=motivo.disabled=true;btn.textContent="Salvando...";atualizarBotoes();
    let gravado=false;
    try{
      const {data,error}=await db().rpc("atlas_alterar_status_patrimonio_lote",{
        p_ids:atual.ids,p_obra_id:atual.obraId,p_status_anterior:atual.origem,p_status_novo:novo,p_observacao:justificativa
      });
      if(error)throw error;
      if(Number(data)!==atual.ids.length)throw Error("Resposta inesperada. Recarregue e confira antes de repetir.");
      gravado=true;
      // Atualiza a lista local antes de recarregar, inclusive se a conexão cair.
      const ids=new Set(atual.ids);
      patrimonios=patrimonios.map(p=>ids.has(String(p.id))?{...p,status:novo}:p);
      modal.close();
      bdrCancelarSelecaoEtiquetas();
      renderizarPatrimonios();
      await carregarPatrimonios();
      atlasAvisoPatrimonio("Status atualizado",atual.ids.length+" patrimônio(s) alterado(s) para "+rotulo(novo)+".");
    }catch(e){
      if(gravado){aviso("Status salvo. Atualize a página para conferir a lista.");}
      else erro.textContent=(e?.message||"Não foi possível concluir.")+" Confira os status antes de tentar novamente.";
    }finally{
      ocupado=false;btn.disabled=cancelar.disabled=destino.disabled=motivo.disabled=false;btn.textContent="Confirmar alteração ("+atual.ids.length+")";atualizarBotoes();
    }
  }

  window.AtlasStatusLote={definirFiltrados,atualizarBotoes,selecionarFiltrados,abrir};
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",atualizarBotoes,{once:true});
  else atualizarBotoes();
})();
