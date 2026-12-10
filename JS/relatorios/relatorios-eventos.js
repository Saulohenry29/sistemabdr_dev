/* BDR Gestão — relatórios automáticos e entrega interna. */
window.addEventListener("load", () => {
  aplicarPermissoesRelatoriosBDR();
});
document.addEventListener("keydown", e => {
  if(e.key === "Escape" && !document.getElementById('bdrRelAutoDialog')?.open && !document.getElementById('bdrRelEntregaDialog')?.open) fecharConferenciaPatrimonial();
});

(function(){
  'use strict';
  const ids = {min:'bdrRelValorMin', max:'bdrRelValorMax', ativos:'BDR_ATIVOS_NAO_BAIXADOS'};
  const el = id => document.getElementById(id);
  const autorizado = () => temPermissaoRelatoriosBDR('RELATORIOS_VER') && temPermissaoRelatoriosBDR('VALORES_VER');
  const podeExportar = () => autorizado() && temPermissaoRelatoriosBDR('RELATORIOS_EXPORTAR');
  const podeAutomatizar = () => podeExportar() && temPermissaoRelatoriosBDR('RELATORIOS_AUTOMATIZAR');
  // Entrada decimal brasileira: vazio = sem filtro; não confundir milhar com decimal.
  const moedaNumero = campo => {
    const t=String(campo?.value||'').trim().replace(/^R\$\s*/i,'').trim();
    if(!t)return null;
    if(!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(t))return NaN;
    const n=Number(t.replace(/\./g,'').replace(',','.'));
    return Number.isFinite(n)&&n>=0?n:NaN;
  };
  const moedaTexto = n => n.toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
  function prepararMoeda(campo){
    campo.addEventListener('blur',()=>{const n=moedaNumero(campo);if(n!==null&&Number.isFinite(n))campo.value=moedaTexto(n);});
  }
  function limites(){
    const campos = [el(ids.min),el(ids.max)];
    const valores = campos.map(moedaNumero);
    const [min,max]=valores;
    const valido=campos.every(c=>!c || c.validity.valid) && valores.every(v=>v===null || (Number.isFinite(v)&&v>=0)) && (min===null||max===null||min<=max);
    return {min,max,valido};
  }
  const fontesOriginal=atlasMovFontesSelecionadas;
  atlasMovFontesSelecionadas=function(){
    const lista=fontesOriginal();
    if(!autorizado())return lista;
    const {min,max,valido}=limites();
    const ativos=atlasMovSelecoes.status.has(ids.ativos);
    if(!valido)return [];
    if(!ativos&&min===null&&max===null)return lista;
    return lista.filter(m=>{
      if(m.origem_registro!=='CADASTRO_PATRIMONIAL')return false;
      const p=atlasMovPatrimoniosPorId.get(String(m.patrimonio_id));
      if(!p||!window.AtlasPatrimonial.ativo(p))return false;
      const v=window.AtlasPatrimonial.valor(p);
      return (min===null&&max===null)||(v!==null&&(min===null||Math.round(v*100)>=Math.round(min*100))&&(max===null||Math.round(v*100)<=Math.round(max*100)));
    });
  };
  const visiveisOriginal=atlasMovVisiveis;
  atlasMovVisiveis=function(){
    const estados=atlasMovSelecoes.status;
    if(!estados.has(ids.ativos))return visiveisOriginal();
    // O filtro ativo corresponde somente ao cadastro atual, não ao status de um evento.
    const tipos=atlasMovSelecoes.tipos;
    atlasMovSelecoes.status=new Set([...estados].filter(x=>x!==ids.ativos&&x!=='BAIXADO'&&x!=='INATIVO'));
    atlasMovSelecoes.tipos=new Set(['CADASTRO']);
    try{return visiveisOriginal().filter(m=>m.origem_registro==='CADASTRO_PATRIMONIAL'&&window.AtlasPatrimonial.ativo(atlasMovPatrimoniosPorId.get(String(m.patrimonio_id))));}
    finally{atlasMovSelecoes.status=estados;atlasMovSelecoes.tipos=tipos;}
  };
  const povoarOriginal=atlasMovPovoarFiltros;
  atlasMovPovoarFiltros=function(){
    const ativo=atlasMovSelecoes.status.has(ids.ativos);
    povoarOriginal();
    if(!atlasMovOpcoes.status.some(o=>o.valor===ids.ativos))atlasMovOpcoes.status.unshift({valor:ids.ativos,texto:'Ativos não baixados'});
    if(ativo)atlasMovSelecoes.status.add(ids.ativos);
    atlasMovOpcoes.obras.sort((a,b)=>a.texto.localeCompare(b.texto,'pt-BR',{numeric:true,sensitivity:'base'}));
    atlasMovDesenharMulti('status');atlasMovDesenharMulti('obras');
  };
  const mudouOriginal=atlasMovMudouFiltro;
  atlasMovMudouFiltro=function(){
    if(atlasMovSelecoes.status.has(ids.ativos)){
      atlasMovSelecoes.tipos.clear();atlasMovSelecoes.tipos.add('CADASTRO');
      atlasMovDesenharMulti('tipos');
    }
    return mudouOriginal();
  };
  const limparOriginal=atlasMovLimparTodos;
  atlasMovLimparTodos=function(){
    [ids.min,ids.max].forEach(id=>{if(el(id))el(id).value='';});
    if(el('bdrRelValorErro'))el('bdrRelValorErro').hidden=true;
    return limparOriginal();
  };
  function atualizar(){
    const aviso=el('bdrRelValorErro');if(aviso)aviso.hidden=limites().valido;
    if(el(ids.min)?.value||el(ids.max)?.value){atlasMovSelecoes.tipos.clear();atlasMovSelecoes.tipos.add('CADASTRO');atlasMovDesenharMulti('tipos');}
    atlasMovMudouFiltro();
  }
  function instalar(){
    if(el('bdrRelAutoDialog'))return;
    const linha=document.querySelector('#atlasMovimentacoesCard .atlas-mov-filter-grid');
    if(!linha)return;
    const estilo=document.createElement('style');
    estilo.textContent=`
      #bdrRelAutoDialog{width:min(790px,calc(100% - 24px));max-height:90vh;overflow:hidden;padding:0;border:1px solid #e2e8f0;border-radius:12px;background:#fff;color:#243247;font:inherit;box-shadow:0 16px 55px #0003}
      #bdrRelAutoDialog::backdrop{background:#0f172a88}
      #bdrRelAutoDialog *{box-sizing:border-box}
      #bdrRelAutoDialog .bdr-auto-header{display:flex!important;align-items:center;justify-content:space-between;padding:15px 18px;border-bottom:1px solid #e2e8f0;background:#fff;position:sticky!important;top:0;z-index:2;color:#243247}
      #bdrRelAutoDialog h3{margin:0;font-size:17px;color:#991b1b}
      #bdrRelAutoDialog .bdr-auto-header button{display:grid!important;place-items:center;flex:none;border:0;background:#fee2e2;color:#b91c1c;border-radius:8px;width:34px;height:34px;padding:0;line-height:1;font-size:23px;font-weight:800;cursor:pointer}
      #bdrRelAutoDialog form{display:flex;flex-direction:column;max-height:88vh;min-height:0;margin:0}
      #bdrRelAutoDialog .bdr-auto-body{padding:14px 18px;display:flex;flex-direction:column;gap:12px;overflow:auto;min-height:0;overscroll-behavior:contain}
      #bdrRelAutoDialog .bdr-auto-body > *{flex:none;min-width:0}
      #bdrRelAutoDialog .bdr-auto-header,#bdrRelAutoDialog footer{flex:none}
      #bdrRelAutoDialog .bdr-auto-obras{max-height:180px;overflow:auto;border:1px solid #d5dce5;border-radius:8px;padding:8px;display:grid;gap:4px}
      #bdrRelAutoDialog .bdr-auto-obras label,#bdrRelAutoDialog .bdr-auto-check{display:flex!important;align-items:center;flex-direction:row!important;gap:7px}
      #bdrRelAutoDialog input[type=checkbox]{width:16px!important;height:16px!important;min-height:16px!important;padding:0!important;margin:0!important;accent-color:#991b1b;flex:none}
      #bdrRelAutoDialog .bdr-auto-rec-table{overflow-x:auto;border:1px solid #d5dce5;border-radius:9px}
      #bdrRelAutoDialog .bdr-auto-rec-table table{width:100%;min-width:460px;border-collapse:collapse;font-size:12px;table-layout:auto}
      #bdrRelAutoDialog .bdr-auto-rec-table th{background:#142338;color:#fff;padding:9px 10px;text-align:center;white-space:nowrap}
      #bdrRelAutoDialog .bdr-auto-rec-table th:first-child,#bdrRelAutoDialog .bdr-auto-rec-table td:first-child{text-align:left}
      #bdrRelAutoDialog .bdr-auto-rec-table td{padding:9px 10px;text-align:center;border-bottom:1px solid #e8edf2;vertical-align:middle}
      #bdrRelAutoDialog .bdr-auto-rec-table tr:last-child td{border-bottom:0}
      #bdrRelAutoDialog .bdr-auto-rec-table td:first-child{width:43%;overflow-wrap:anywhere}
      #bdrRelAutoDialog .bdr-auto-rec-table small{display:block;color:#64748b;font-size:11px;margin-top:3px}
      #bdrRelAutoDialog .bdr-auto-rec-table .bdr-auto-empty{text-align:center;color:#64748b;padding:15px}
      #bdrRelAutoDialog .bdr-auto-rec-actions{display:flex;justify-content:center;gap:5px}
      #bdrRelAutoDialog .bdr-auto-icon{display:inline-grid;place-items:center;width:30px;height:30px;border:1px solid #d5dce5;background:#fff;border-radius:7px;cursor:pointer;color:#344256;padding:0}
      #bdrRelAutoDialog .bdr-auto-icon[data-delete]{color:#b91c1c}
      #bdrRelAutoDialog .bdr-auto-rec-editor{border:1px solid #d5dce5;border-radius:9px;padding:12px;display:grid;gap:10px;background:#f8fafc}
      #bdrRelAutoDialog .bdr-auto-rec-editor[hidden],#bdrRelAutoDialog .bdr-auto-rec-editor [hidden]{display:none!important}
      #bdrRelAutoDialog .bdr-auto-rec-error{font-size:12px;color:#991b1b;margin:0}
      #bdrRelAutoDialog .bdr-auto-rec-save{background:#991b1b!important;color:white!important;border-color:#991b1b!important}
      #bdrRelAutoDialog .bdr-auto-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      #bdrRelAutoDialog .bdr-auto-small{border:1px solid #d5dce5;background:#fff;color:#991b1b;border-radius:7px;padding:6px 10px;cursor:pointer;font:inherit;font-weight:700}
      #bdrRelAutoDialog .bdr-auto-time{display:grid;grid-template-columns:1fr 1fr;gap:6px}
      #bdrRelAutoDialog .bdr-auto-results{max-height:230px;overflow:auto;border:1px solid #e2e8f0;border-radius:8px}
      #bdrRelAutoDialog .bdr-auto-results table{width:100%;border-collapse:collapse;font-size:12px}
      #bdrRelAutoDialog .bdr-auto-results th,#bdrRelAutoDialog .bdr-auto-results td{padding:7px;text-align:left;border-bottom:1px solid #e2e8f0}
      #bdrRelAutoDialog .bdr-auto-results th{position:sticky;top:0;background:#f1f5f9}
      #bdrRelAutoDialog .bdr-auto-results td:last-child{white-space:nowrap;text-align:right}
      #bdrRelAutoDialog .bdr-auto-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      #bdrRelAutoDialog label{display:grid;gap:5px;font-size:12px;font-weight:600;color:#475569}
      #bdrRelAutoDialog input:not([type=checkbox]),#bdrRelAutoDialog select,#bdrRelAutoDialog textarea{width:100%;min-width:0;border:1px solid #cbd5e1;border-radius:8px;padding:8px;font:inherit;background:#fff;color:#243247}
      #bdrRelAutoDialog .bdr-auto-check{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
      #bdrRelAutoDialog .bdr-auto-check input{accent-color:#991b1b}
      #bdrRelAutoDialog .bdr-auto-note{font-size:12px;line-height:1.5;padding:10px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;color:#475569;margin:0}
      #bdrRelAutoDialog footer{display:flex;gap:8px;justify-content:flex-end;padding:12px 18px;border-top:1px solid #e2e8f0;background:#fff;position:static}
      #bdrRelAutoDialog footer button,.bdr-rel-auto-patrimonio{border:1px solid #cbd5e1;border-radius:8px;padding:8px 12px;font:inherit;font-weight:600;cursor:pointer;background:#fff;color:#334155}
      #bdrRelAutoDialog footer button[data-previa]{background:#991b1b;color:white;border-color:#991b1b}
      @media(max-width:550px){.atlas-filtros-secundarios .bdr-rel-valor{flex:1 1 42%!important;max-width:none!important}#atlasMovimentacoesCard .bdr-rel-ativos{width:auto!important}#bdrRelAutoDialog .bdr-auto-grid{grid-template-columns:1fr}#bdrRelAutoDialog input,#bdrRelAutoDialog textarea,#bdrRelAutoDialog select{font-size:16px!important}}
      #bdrRelAutoDialog .bdr-auto-top{display:grid;grid-template-columns:1.55fr 1fr 1fr;gap:12px;align-items:end}
      #bdrRelAutoDialog .bdr-auto-config{display:grid;grid-template-columns:1.2fr 1fr;gap:16px;align-items:start}
      #bdrRelAutoDialog .bdr-auto-obras{max-height:150px;padding:4px;gap:0;overscroll-behavior:contain}
      #bdrRelAutoDialog .bdr-auto-obras[hidden],#bdrRelAutoDialog [hidden]{display:none!important}
      #bdrRelAutoDialog .bdr-auto-find{position:relative;display:grid;gap:5px}
      #bdrRelAutoDialog .bdr-auto-find-results{max-height:170px;overflow:auto;overscroll-behavior:contain;border:1px solid #d5dce5;border-radius:8px;background:#fff;padding:3px}
      #bdrRelAutoDialog .bdr-auto-option{display:block;width:100%;border:0;background:#fff;text-align:left;padding:7px 9px;color:#243247;font:inherit;cursor:pointer;border-radius:5px;line-height:1.3}
      #bdrRelAutoDialog .bdr-auto-option:hover,#bdrRelAutoDialog .bdr-auto-option:focus-visible{background:#fce8e8;outline:1px solid #b91c1c}
      #bdrRelAutoDialog .bdr-auto-option small{display:block;color:#64748b;font-size:11px}
      #bdrRelAutoDialog .bdr-auto-rec-table th{background:#e8edf4;color:#17283f;padding:7px 9px}
      #bdrRelAutoDialog .bdr-auto-rec-table td{padding:5px 9px}
      #bdrRelAutoDialog .bdr-auto-rec-table small{display:none}
      #bdrRelAutoDialog .bdr-auto-icon{border:0;background:transparent;width:27px;height:27px}
      #bdrRelAutoDialog .bdr-auto-rec-head{justify-content:space-between;margin-bottom:5px;color:#991b1b}
      #bdrRelAutoDialog .bdr-auto-time input{text-align:center;font-variant-numeric:tabular-nums}
      #bdrRelAutoDialog .bdr-auto-date-time{display:grid;grid-template-columns:1.25fr 1fr;gap:8px}
      #bdrRelAutoDialog .bdr-auto-hint{font-size:11px;color:#64748b}
      #bdrRelAutoDialog footer{align-items:center;justify-content:space-between}
      #bdrRelAutoDialog footer small{font-size:11px;color:#64748b}
      @media(max-width:700px){#bdrRelAutoDialog .bdr-auto-top,#bdrRelAutoDialog .bdr-auto-config{grid-template-columns:1fr}#bdrRelAutoDialog .bdr-auto-date-time{grid-template-columns:1fr 1fr}}

      #bdrRelAutoDialog .bdr-auto-body{gap:10px;padding:12px 18px}
      #bdrRelAutoDialog .bdr-auto-summary{display:grid;gap:4px;padding:10px 12px;border:1px solid #e2e8f0;background:#f8fafc;border-radius:8px;font-size:12px;line-height:1.4}
      #bdrRelAutoDialog .bdr-auto-filter-text{max-height:92px;overflow:auto;overflow-wrap:anywhere;line-height:1.5}
      #bdrRelAutoDialog .bdr-auto-summary .bdr-auto-row{justify-content:space-between}
      #bdrRelAutoDialog .bdr-auto-compact-grid{display:grid;grid-template-columns:minmax(150px,1fr) 100px minmax(190px,1.3fr);gap:10px;align-items:end}
      #bdrRelAutoDialog .bdr-auto-repeat{display:flex;align-items:center;gap:6px;white-space:nowrap}
      #bdrRelAutoDialog .bdr-auto-repeat input{width:60px!important;text-align:center;padding:7px 4px!important;appearance:textfield}
      #bdrRelAutoDialog .bdr-auto-repeat input::-webkit-inner-spin-button,#bdrRelAutoDialog .bdr-auto-repeat input::-webkit-outer-spin-button{appearance:none;margin:0}
      #bdrRelAutoDialog .bdr-auto-repeat select{width:106px!important;padding:7px 4px!important}
      #bdrRelAutoDialog .bdr-auto-time{grid-template-columns:1fr 1fr;gap:4px}
      #bdrRelAutoDialog .bdr-auto-time input{padding:7px 3px!important}
      #bdrRelAutoDialog .bdr-auto-rec-head{margin-bottom:0}
      @media(max-width:620px){#bdrRelAutoDialog .bdr-auto-compact-grid{grid-template-columns:minmax(120px,1fr) 100px}#bdrRelAutoDialog .bdr-auto-compact-grid>div:last-child{grid-column:1/-1}}
      #bdrRelAutoDialog footer .bdr-auto-footer-actions{display:flex;flex-wrap:wrap;gap:7px;justify-content:flex-end;align-items:center}
      #bdrRelAutoDialog footer button[data-previa]{background:#fff;color:#344256;border-color:#cbd5e1}
      #bdrRelAutoDialog footer button[data-enviar]{background:#142338;color:#fff;border-color:#142338}
      #bdrRelAutoDialog footer button[data-salvar]{background:#991b1b;color:#fff;border-color:#991b1b}
      #bdrRelAutoDialog footer button:disabled{opacity:.55;cursor:wait}
      #bdrRelAutoDialog footer{flex-wrap:wrap}
      #bdrRelAutoDialog footer .bdr-auto-feedback{flex:1 0 100%;width:100%;margin:0;padding:9px 11px;border:1px solid #d5dce5;border-radius:7px;background:#f8fafc;color:#334155;font-size:12px;line-height:1.45;overflow-wrap:anywhere;white-space:normal}
      #bdrRelAutoDialog footer .bdr-auto-feedback[data-tipo="sucesso"]{background:#edf8ef;color:#166534;border-color:#b9e2c4}
      #bdrRelAutoDialog footer .bdr-auto-feedback[data-tipo="erro"]{background:#fff1f2;color:#991b1b;border-color:#fecaca}
      #bdrRelAutoDialog footer .bdr-auto-feedback[hidden]{display:none!important}
      #bdrRelAutoDialog .bdr-auto-pilot{font-size:11px;color:#475569;line-height:1.4;margin:0}
      #bdrRelEntregaDialog{width:min(650px,calc(100% - 24px));max-height:90vh;padding:0;border:1px solid #e2e8f0;border-radius:12px;background:#fff;color:#243247;box-shadow:0 16px 55px #0003;font:inherit;overflow:auto}
      #bdrRelEntregaDialog::backdrop{background:#0f172a88}
      #bdrRelEntregaDialog .bdr-entrega-head{display:flex;align-items:center;justify-content:space-between;padding:15px 18px;border-bottom:1px solid #e2e8f0}
      #bdrRelEntregaDialog h3{margin:0;color:#991b1b;font-size:17px}
      #bdrRelEntregaDialog .bdr-entrega-close{display:grid;place-items:center;flex:none;width:34px;height:34px;line-height:1;padding:0;border:0;border-radius:8px;color:#b91c1c;background:#fee2e2;font-size:23px;font-weight:800;cursor:pointer}
      #bdrRelEntregaDialog .bdr-entrega-body{padding:18px;display:grid;gap:12px}
      #bdrRelEntregaDialog .bdr-entrega-actions{display:flex;gap:8px;flex-wrap:wrap}
      #bdrRelEntregaDialog .bdr-entrega-actions button{background:#142338;color:white;border:0;border-radius:8px;padding:10px 14px;cursor:pointer;font:inherit;font-weight:600}
      @media print{#bdrRelAutoDialog,#bdrRelEntregaDialog{display:none!important}}
    `;
    document.head.append(estilo);
    [ids.min,ids.max].forEach(id=>{prepararMoeda(el(id));el(id).addEventListener('input',atualizar);});
    const menu=el('atlasMovMenuAcoes');
    const botao=document.createElement('button');botao.type='button';botao.dataset.permissao='RELATORIOS_AUTOMATIZAR';botao.innerHTML='<i class="fa-solid fa-calendar-days" aria-hidden="true"></i> Automatizar relatório';
    botao.addEventListener('click',()=>{atlasMovAlternarAcoes(false);abrir();});
    if(menu){const primeiro=menu.querySelector('button');if(primeiro)primeiro.after(botao);else menu.append(botao);}

    const dialog=document.createElement('dialog');dialog.id='bdrRelAutoDialog';dialog.setAttribute('aria-labelledby','bdrRelAutoTitulo');
    dialog.innerHTML=`<form id="bdrRelAutoForm"><div class="bdr-auto-header"><h3 id="bdrRelAutoTitulo">Automatizar relatório</h3><button type="button" aria-label="Fechar" data-fechar>×</button></div><div class="bdr-auto-body">
      <label>Nome do relatório<input id="bdrAutoNome" required value="Patrimônios — Contabilidade" maxlength="120"></label>
      <section class="bdr-auto-summary" aria-label="Filtros selecionados"><div class="bdr-auto-row"><strong>Filtros selecionados</strong><button type="button" class="bdr-auto-small" data-editar-filtros>Editar filtros</button></div><strong>Somente patrimônios ativos, sem movimentações</strong><div id="bdrAutoFiltrosResumo" class="bdr-auto-filter-text"></div></section>
      <div class="bdr-auto-compact-grid"><label>Primeiro envio<input id="bdrAutoData" type="date" required></label><div><label>Horário</label><div class="bdr-auto-time"><input id="bdrAutoHora" type="text" inputmode="numeric" maxlength="2" placeholder="HH" autocomplete="off" aria-label="Hora"><input id="bdrAutoMinuto" type="text" inputmode="numeric" maxlength="2" placeholder="MM" autocomplete="off" aria-label="Minuto"></div></div><div><label>Repetir</label><div class="bdr-auto-repeat"><span id="bdrAutoCada">A cada</span><input id="bdrAutoIntervalo" aria-label="Intervalo" type="number" min="1" max="3650" step="1" value="15"><select id="bdrAutoFreq" aria-label="Periodicidade"><option value="dias" selected>Dias</option><option value="semanas">Semanas</option><option value="meses">Meses</option><option value="unico">Envio único</option></select></div></div></div>
      <div class="bdr-auto-check"><strong>Formato:</strong><label class="bdr-auto-check"><input type="checkbox" id="bdrAutoExcel" checked> Excel</label><label class="bdr-auto-check"><input type="checkbox" id="bdrAutoPdf" checked> PDF</label></div>
      <div class="bdr-auto-row bdr-auto-rec-head"><strong>Destinatários</strong><button type="button" id="bdrAutoAdicionar" class="bdr-auto-small">+ Adicionar</button></div>
      <div class="bdr-auto-rec-table"><table aria-label="Destinatários e canais"><thead><tr><th scope="col">Funcionário</th><th scope="col">Outlook</th><th scope="col">Teams</th><th scope="col">BDR</th><th scope="col">Ações</th></tr></thead><tbody id="bdrAutoDestinatarios"></tbody></table></div>
      <section id="bdrAutoEditor" class="bdr-auto-rec-editor" hidden aria-label="Editar destinatário">
        <strong id="bdrAutoEditorTitulo">Adicionar destinatário</strong>
        <div class="bdr-auto-find"><label>Funcionário cadastrado<input id="bdrAutoBuscaFuncionario" type="search" autocomplete="off" placeholder="Digite o nome ou e-mail"></label><input id="bdrAutoFuncionario" type="hidden"><div id="bdrAutoFuncionarioResultados" class="bdr-auto-find-results" hidden></div><div class="bdr-auto-row"><button type="button" class="bdr-auto-small" id="bdrAutoManual">Destinatário manual</button></div></div>
        <small id="bdrAutoFuncionarioInfo" role="status">A lista apresenta funcionários ativos da sua empresa.</small>
        <label>Nome<input id="bdrAutoPessoaNome" placeholder="Nome da pessoa" maxlength="120"></label>
        <div class="bdr-auto-check"><label class="bdr-auto-check"><input type="checkbox" id="bdrAutoPessoaOutlook"> Outlook</label><label class="bdr-auto-check"><input type="checkbox" id="bdrAutoPessoaTeams"> Teams</label><label class="bdr-auto-check"><input type="checkbox" id="bdrAutoPessoaBdr"> BDR Gestão</label></div>
        <div class="bdr-auto-grid" id="bdrAutoEmailArea"><label>E-mail<input type="email" id="bdrAutoPessoaEmail" placeholder="nome@empresa.com.br"></label><label>Tipo de destinatário<select id="bdrAutoPessoaTipo"><option>Para</option><option>Cc</option><option>Cco</option></select></label></div>
        <label id="bdrAutoTeamsArea" hidden>Conta Teams<input id="bdrAutoPessoaTeamsRef" placeholder="E-mail corporativo"></label>
        <small id="bdrAutoBdrArea" hidden>Para a BDR Gestão, selecione um funcionário cadastrado.</small>
        <p id="bdrAutoPessoaErro" class="bdr-auto-rec-error" role="alert" hidden></p>
        <div class="bdr-auto-row" style="justify-content:flex-end"><button type="button" class="bdr-auto-small" id="bdrAutoPessoaCancelar">Cancelar</button><button type="button" class="bdr-auto-small bdr-auto-rec-save" id="bdrAutoPessoaSalvar">Adicionar</button></div>
      </section>
      <small class="bdr-auto-hint">Para, Cc e Cco: disponíveis na edição do destinatário (Outlook).</small>
      <p class="bdr-auto-pilot">Envio pelo sininho da BDR Gestão, limitado às obras autorizadas do remetente e dos destinatários. Períodos relativos são recalculados a cada envio. Para agendar, deixe pesquisa e funcionários da consulta vazios. Outlook e Teams ainda indisponíveis.</p>
      <p id="bdrAutoResumo" class="bdr-auto-note" role="status">Use a prévia para conferir os filtros patrimoniais.</p>
      <div id="bdrAutoResultados" class="bdr-auto-results" hidden></div></div><footer><p id="bdrAutoFeedback" class="bdr-auto-feedback" role="status" aria-live="polite" hidden></p><small title="Horário sugerido: relógio do dispositivo + 3 minutos. Você pode editar.">Horário de Mato Grosso</small><div class="bdr-auto-footer-actions"><button type="button" data-previa>Conferir prévia</button><button type="button" data-enviar>Enviar agora</button><button type="button" data-salvar>Salvar agendamento</button></div></footer></form>`;
    document.body.append(dialog);
    dialog.querySelectorAll('[data-fechar]').forEach(b=>b.addEventListener('click',()=>dialog.close()));
    dialog.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});
    el('bdrRelAutoForm').addEventListener('submit',e=>{e.preventDefault();previa();});
    dialog.querySelector('[data-previa]').addEventListener('click',previa);
    dialog.querySelector('[data-enviar]').addEventListener('click',()=>executarPiloto('enviar'));
    dialog.querySelector('[data-salvar]').addEventListener('click',()=>executarPiloto('salvar'));
    dialog.querySelector('[data-editar-filtros]').addEventListener('click',()=>{dialog.close();el(ids.min)?.focus();});
    el('bdrAutoBuscaFuncionario').addEventListener('focus',povoarFuncionarios);
    el('bdrAutoAdicionar').addEventListener('click',adicionarPessoa);
    ['bdrAutoHora','bdrAutoMinuto'].forEach(id=>{const c=el(id);c.addEventListener('input',()=>{c.value=c.value.replace(/\D/g,'').slice(0,2);});c.addEventListener('blur',()=>{if(c.value)c.value=c.value.padStart(2,'0');});c.addEventListener('wheel',()=>{}, {passive:true});});
    el('bdrAutoFreq').addEventListener('change',atualizarPeriodicidade);atualizarPeriodicidade();
    dialog.addEventListener('input',e=>{if(!e.target.closest('#bdrAutoEditor'))invalidarPrevia();});
    dialog.addEventListener('change',e=>{if(!e.target.closest('#bdrAutoEditor'))invalidarPrevia();});
    el('bdrAutoBuscaFuncionario').addEventListener('input',()=>{el('bdrAutoFuncionario').value='';el('bdrAutoPessoaNome').readOnly=false;el('bdrAutoPessoaNome').value='';el('bdrAutoPessoaEmail').value='';el('bdrAutoPessoaTeamsRef').value='';povoarFuncionarios();});
    el('bdrAutoBuscaFuncionario').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();el('bdrAutoFuncionarioResultados').querySelector('button')?.click();}});
    el('bdrAutoManual').addEventListener('click',()=>{el('bdrAutoFuncionario').value='';el('bdrAutoBuscaFuncionario').value='';el('bdrAutoPessoaNome').value='';el('bdrAutoPessoaEmail').value='';el('bdrAutoPessoaTeamsRef').value='';el('bdrAutoPessoaNome').readOnly=false;povoarFuncionarios();el('bdrAutoPessoaNome').focus();});
    ['bdrAutoPessoaOutlook','bdrAutoPessoaTeams','bdrAutoPessoaBdr'].forEach(id=>el(id).addEventListener('change',atualizarEditor));
    el('bdrAutoPessoaCancelar').addEventListener('click',fecharEditor);
    el('bdrAutoPessoaSalvar').addEventListener('click',salvarPessoa);
    desenharDestinatarios();
    if(!atlasMovOpcoes.status.some(o=>o.valor===ids.ativos))atlasMovOpcoes.status.unshift({valor:ids.ativos,texto:'Ativos não baixados'});
    atlasMovOpcoes.obras.sort((a,b)=>a.texto.localeCompare(b.texto,'pt-BR',{numeric:true,sensitivity:'base'}));
    atlasMovDesenharMulti('status');atlasMovDesenharMulti('obras');
    aplicarPermissoesRelatoriosBDR();
    if(!autorizado()){botao.hidden=true;botao.style.display='none';}
  }
  let filtrosAuto=null;
  function atualizarPeriodicidade(){
    const unico=el('bdrAutoFreq').value==='unico';
    el('bdrAutoCada').hidden=unico;el('bdrAutoIntervalo').hidden=unico;
  }
  function invalidarPrevia(){if(!el('bdrAutoResultados').hidden){el('bdrAutoResultados').hidden=true;el('bdrAutoResumo').textContent='Configuração alterada. Confira a prévia novamente.';}}
  const destinatarios=[];
  let funcionariosAuto=[], editando=-1, consultaFuncionarios=0;
  function desenharDestinatarios(){
    const area=el('bdrAutoDestinatarios');area.replaceChildren();
    if(!destinatarios.length){const tr=area.insertRow();const td=tr.insertCell();td.colSpan=5;td.className='bdr-auto-empty';td.textContent='Nenhum destinatário adicionado.';return;}
    destinatarios.forEach((p,i)=>{
      const tr=area.insertRow(), nome=tr.insertCell(), strong=document.createElement('strong');strong.textContent=p.nome;nome.append(strong);
      if(p.outlook&&p.email){const info=document.createElement('small');info.textContent=p.tipo+' · '+p.email;nome.append(info);}
      for(const [canal,rotulo] of [['outlook','Outlook'],['teams','Teams'],['bdr','BDR Gestão']]){
        const td=tr.insertCell(),check=document.createElement('input');check.type='checkbox';check.checked=p[canal];check.setAttribute('aria-label',rotulo+' — '+p.nome);
        check.addEventListener('change',()=>{
          if(check.checked&&((canal==='outlook'&&!p.email)||(canal==='teams'&&!p.teamsRef)||(canal==='bdr'&&!p.usuarioId))){check.checked=false;abrirEditor(i,canal);return;}
          if(!check.checked&&['outlook','teams','bdr'].filter(c=>p[c]).length===1){check.checked=true;abrirEditor(i);mensagemPessoa('Selecione pelo menos um canal ou remova o destinatário.');return;}
          p[canal]=check.checked;desenharDestinatarios();
        });td.append(check);
      }
      const td=tr.insertCell(),acoes=document.createElement('div');acoes.className='bdr-auto-rec-actions';
      for(const [rotulo,icone,acao] of [['Editar','fa-pen-to-square',()=>abrirEditor(i)],['Remover','fa-trash-can',()=>{destinatarios.splice(i,1);fecharEditor();desenharDestinatarios();}]]){
        const btn=document.createElement('button');btn.type='button';btn.className='bdr-auto-icon';btn.title=rotulo;btn.setAttribute('aria-label',rotulo+' '+p.nome);if(rotulo==='Remover')btn.dataset.delete='';btn.innerHTML='<i class="fa-solid '+icone+'" aria-hidden="true"></i>';btn.addEventListener('click',acao);acoes.append(btn);
      }td.append(acoes);
    });
  }
  function povoarFuncionarios(){
    const area=el('bdrAutoFuncionarioResultados'),busca=el('bdrAutoBuscaFuncionario');area.replaceChildren();
    const termo=atlasNormalizarBuscaProduto(busca.value);area.hidden=!!el('bdrAutoFuncionario').value;
    if(area.hidden)return;
    const lista=funcionariosAuto.filter(f=>atlasNormalizarBuscaProduto(f.nome+' '+(f.email||'')).includes(termo));
    for(const f of lista.slice(0,100)){const btn=document.createElement('button');btn.type='button';btn.className='bdr-auto-option';btn.textContent=f.nome;if(f.email){const em=document.createElement('small');em.textContent=f.email;btn.append(em);}btn.addEventListener('click',()=>{el('bdrAutoFuncionario').value=String(f.id);busca.value=f.nome;area.hidden=true;selecionarFuncionario();});area.append(btn);}
    if(!lista.length)area.textContent='Nenhum funcionário encontrado.';
  }
  async function carregarFuncionariosAuto(){
    const token=++consultaFuncionarios,info=el('bdrAutoFuncionarioInfo');
    funcionariosAuto=[];
    if(!podeAutomatizar()){povoarFuncionarios();info.textContent='Sem permissão para automatizar e enviar relatórios.';return;}
    info.textContent='Consultando funcionários ativos da empresa…';
    const area=el('bdrAutoFuncionarioResultados');
    area.replaceChildren();
    if(!area.hidden)area.textContent='Consultando funcionários…';
    try{
      // A identidade e a empresa são obtidas da sessão autenticada no servidor.
      // A consulta não amplia as permissões sobre usuarios_sistema nem sobre obras.
      const {data,error}=await db().rpc('bdr_relatorio_piloto',{p_acao:'listar_destinatarios',p_payload:{}});
      if(token!==consultaFuncionarios)return;
      if(error)throw error;
      if(!Array.isArray(data))throw new Error('Resposta inválida ao consultar destinatários.');
      funcionariosAuto=data.filter(f=>f?.id&&f?.nome);
      povoarFuncionarios();
      info.textContent=funcionariosAuto.length?`${funcionariosAuto.length} funcionário(s) ativo(s) da empresa. Selecione um funcionário ou informe um destinatário manual.`:'Nenhum funcionário ativo disponível.';
    }catch(e){
      if(token!==consultaFuncionarios)return;
      funcionariosAuto=[];povoarFuncionarios();
      info.textContent='Não foi possível consultar funcionários ativos. Feche e abra o relatório para tentar novamente.';
      console.error('Erro ao consultar destinatários de relatório:',e);
    }
  }
  function mensagemPessoa(msg=''){const e=el('bdrAutoPessoaErro');e.textContent=msg;e.hidden=!msg;}
  function atualizarEditor(){
    el('bdrAutoEmailArea').hidden=!el('bdrAutoPessoaOutlook').checked;
    el('bdrAutoTeamsArea').hidden=!el('bdrAutoPessoaTeams').checked;
    el('bdrAutoBdrArea').hidden=!el('bdrAutoPessoaBdr').checked;
  }
  function selecionarFuncionario(){
    const f=funcionariosAuto.find(f=>String(f.id)===el('bdrAutoFuncionario').value);
    if(f){el('bdrAutoPessoaNome').value=f.nome;el('bdrAutoPessoaEmail').value=f.email||'';el('bdrAutoPessoaTeamsRef').value=f.email||'';}
    el('bdrAutoPessoaNome').readOnly=!!f;mensagemPessoa();
  }
  function abrirEditor(i=-1,canal=''){
    editando=i;const p=destinatarios[i]||{};
    el('bdrAutoFuncionario').value=p.usuarioId||'';el('bdrAutoBuscaFuncionario').value=p.usuarioId?p.nome:'';povoarFuncionarios();el('bdrAutoPessoaNome').value=p.nome||'';el('bdrAutoPessoaNome').readOnly=!!el('bdrAutoFuncionario').value;
    el('bdrAutoPessoaEmail').value=p.email||'';el('bdrAutoPessoaTipo').value=p.tipo||'Para';el('bdrAutoPessoaTeamsRef').value=p.teamsRef||'';
    el('bdrAutoPessoaOutlook').checked=canal==='outlook'||(p.outlook??true);el('bdrAutoPessoaTeams').checked=canal==='teams'||!!p.teams;el('bdrAutoPessoaBdr').checked=canal==='bdr'||!!p.bdr;
    el('bdrAutoEditorTitulo').textContent=i<0?'Adicionar destinatário':'Editar destinatário';el('bdrAutoPessoaSalvar').textContent=i<0?'Adicionar':'Salvar alterações';
    el('bdrAutoEditor').hidden=false;mensagemPessoa();atualizarEditor();el('bdrAutoEditor').scrollIntoView({block:'nearest'});el('bdrAutoBuscaFuncionario').focus({preventScroll:true});
  }
  function adicionarPessoa(){abrirEditor();}
  function fecharEditor(){editando=-1;el('bdrAutoEditor').hidden=true;mensagemPessoa();}
  function salvarPessoa(){
    const f=funcionariosAuto.find(f=>String(f.id)===el('bdrAutoFuncionario').value);
    const p={usuarioId:f?String(f.id):'',nome:f?f.nome:el('bdrAutoPessoaNome').value.trim(),email:el('bdrAutoPessoaEmail').value.trim(),tipo:el('bdrAutoPessoaTipo').value,teamsRef:el('bdrAutoPessoaTeamsRef').value.trim(),outlook:el('bdrAutoPessoaOutlook').checked,teams:el('bdrAutoPessoaTeams').checked,bdr:el('bdrAutoPessoaBdr').checked};
    if(!p.nome)return mensagemPessoa('Informe o nome do destinatário.');
    if(!p.outlook&&!p.teams&&!p.bdr)return mensagemPessoa('Selecione pelo menos um canal.');
    if(p.outlook&&(!p.email||!el('bdrAutoPessoaEmail').validity.valid))return mensagemPessoa('Informe um e-mail válido para o Outlook.');
    if(p.teams&&!p.teamsRef)return mensagemPessoa('Informe a conta do Teams.');
    if(p.bdr&&!p.usuarioId)return mensagemPessoa('Selecione um funcionário cadastrado para enviar pela BDR Gestão.');
    if(destinatarios.some((d,i)=>i!==editando&&((p.usuarioId&&d.usuarioId===p.usuarioId)||(p.email&&d.email.toLowerCase()===p.email.toLowerCase())||(p.teamsRef&&d.teamsRef.toLowerCase()===p.teamsRef.toLowerCase()))))return mensagemPessoa('Este destinatário já está na lista. Edite os canais na mesma linha.');
    if(editando<0)destinatarios.push(p);else destinatarios[editando]=p;
    fecharEditor();desenharDestinatarios();
  }
  // Usa o relógio do dispositivo e apresenta a hora no fuso oficial do sistema.
  // Preserva uma escolha futura ao reabrir; sugestões vencidas são renovadas.
  function partesHorarioMT(instante){
    const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Cuiaba',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const p=Object.fromEntries(fmt.formatToParts(instante).map(x=>[x.type,x.value]));
    return {data:`${p.year}-${p.month}-${p.day}`,hora:p.hour,minuto:p.minute};
  }
  function prepararHorarioInicial(agora=new Date()){
    const data=el('bdrAutoData'),hora=el('bdrAutoHora'),minuto=el('bdrAutoMinuto');
    data.min=partesHorarioMT(agora).data;
    const valido=data.value&&/^\d{1,2}$/.test(hora.value)&&/^\d{1,2}$/.test(minuto.value)&&Number(hora.value)<=23&&Number(minuto.value)<=59;
    if(valido&&Date.parse(`${data.value}T${hora.value.padStart(2,'0')}:${minuto.value.padStart(2,'0')}:00-04:00`)>agora.getTime())return;
    const p=partesHorarioMT(new Date(agora.getTime()+3*60000));
    data.value=p.data;hora.value=p.hora;minuto.value=p.minuto;
  }
  function abrir(){
    if(!atlasRelConsultaPronta(atlasMovIncluiHistorico()))return;
    if(!podeAutomatizar()){alert('Você não tem permissão para automatizar e enviar relatórios.');return;}
    const l=limites();if(!l.valido){alert('Corrija os valores da consulta antes de automatizar.');return;}
    if(!atlasMovIncluiCadastro()){alert('Selecione Cadastros de patrimônio na consulta antes de automatizar.');return;}
    const obraIds=new Set(atlasMovSelecoes.obras.size?[...atlasMovSelecoes.obras]:obras.map(o=>String(o.id)));
    const selecionadas=obras.filter(o=>obraIds.has(String(o.id)));
    filtrosAuto={obras:obraIds,min:l.min,max:l.max};
    const resumo=el('bdrAutoFiltrosResumo');resumo.replaceChildren();
    const linhas=[`${selecionadas.length} obra(s) · ${atlasMovSelecoes.obras.size?selecionadas.map(o=>[o.codigo_obra||o.codigo_sienge,o.nome].filter(Boolean).join(' - ')).join('; '):'Todas as obras autorizadas'}`,
      `Valor: ${l.min===null?'Sem mínimo':'R$ '+moedaTexto(l.min)} até ${l.max===null?'sem máximo':'R$ '+moedaTexto(l.max)}`,
      String(atlasMovFiltroDescricao()||'').split(' · ').filter(x=>! /^(Consulta|Obras|Tipos):/.test(x)).join(' · ')];
    for(const texto of linhas){if(texto){const div=document.createElement('div');div.textContent=texto;resumo.append(div);}}
    el('bdrAutoResultados').hidden=true;
    prepararHorarioInicial();
    el('bdrAutoResumo').textContent='Confira os resultados da consulta antes de enviar ou salvar.';
    el('bdrAutoFeedback').hidden=true;el('bdrRelAutoDialog').showModal();carregarFuncionariosAuto();
  }
  function previa(){
    if(!podeAutomatizar()||!filtrosAuto)return;
    const resumo=el('bdrAutoResumo'),resultado=el('bdrAutoResultados');el('bdrAutoFeedback').hidden=true;resultado.hidden=true;resultado.replaceChildren();
    const erro=msg=>{resumo.textContent=msg;resumo.scrollIntoView({block:'nearest'});};
    if(atlasRelEstadoPat!=='pronto')return erro('A base patrimonial ainda não está completa.');
    if(!filtrosAuto.obras.size)return erro('Nenhuma obra autorizada está disponível na consulta.');
    if(!atlasMovCadastroDados.length&&!patrimonios.length)return erro('Aguarde o carregamento dos patrimônios ou confira se há registros disponíveis.');
    // A prévia usa exatamente a consulta atual, restringindo aos cadastros ativos e às obras atuais autorizadas.
    const lista=atlasMovVisiveis().filter(m=>m.origem_registro==='CADASTRO_PATRIMONIAL').map(m=>atlasMovPatrimoniosPorId.get(String(m.patrimonio_id))).filter(p=>p&&filtrosAuto.obras.has(String(p.obra_id))&&window.AtlasPatrimonial.ativo(p));
    const unicos=[...new Map(lista.map(p=>[String(p.id),p])).values()];
    const moeda=v=>v===null?'Não informado':v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
    const total=moeda(window.AtlasPatrimonial.total(unicos));
    resumo.textContent=`Prévia: ${unicos.length} patrimônio(s) ativo(s) · Total ${total} · ${filtrosAuto.obras.size} obra(s). Exibindo até 100 registros. Nenhum envio realizado.`;
    const table=document.createElement('table'),head=table.createTHead().insertRow();for(const t of ['Patrimônio','Descrição','Obra','Valor']){const th=document.createElement('th');th.textContent=t;head.append(th);}
    const body=table.createTBody();for(const p of unicos.slice(0,100)){const row=body.insertRow(),o=obras.find(x=>String(x.id)===String(p.obra_id));for(const v of [p.codigo_qr||p.codigo_bem||p.id,p.nome_bem,o?.nome||p.localizacao||'',moeda(window.AtlasPatrimonial.valor(p))])row.insertCell().textContent=v;}
    resultado.append(table);resultado.hidden=false;resumo.scrollIntoView({block:'nearest'});
    return unicos;
  }
  // Envio real: servidor valida sessão, escopo das obras e permissões do destinatário.
  // Não enviar anexos nem valores pela tabela pública legada de notificações.
  let operando=false;
  const chavesOperacao=new Map();
  function avisoOperacao(msg,tipo='erro'){
    const aviso=el('bdrAutoFeedback');aviso.textContent=msg;aviso.dataset.tipo=tipo;aviso.hidden=false;
  }
  function filtrosPersistentes(){
    const v=id=>el(id)?.value||'';
    return {min:filtrosAuto.min,max:filtrosAuto.max,ativos:true,
      funcionarios:[...(atlasMovSelecoes.funcionarios||[])],status:[...(atlasMovSelecoes.status||[])].filter(x=>x!==ids.ativos),
      categorias:[...(atlasMovSelecoes.categorias||[])],busca:v('atlasMovBusca'),periodo:v('atlasMovPeriodo'),
      data_inicio:v('atlasMovDataInicio'),data_fim:v('atlasMovDataFim'),sentido:v('atlasMovSentido')};
  }
  async function executarPiloto(acao){
    if(operando)return;
    if(atlasRelEstadoPat!=='pronto')return avisoOperacao('A base patrimonial ainda não está completa.');
    if(!podeAutomatizar()||!filtrosAuto)return avisoOperacao('Sem permissão para automatizar e enviar relatórios.');
    if(!el('bdrAutoEditor').hidden)return avisoOperacao('Salve ou cancele a edição do destinatário antes de continuar.');
    const nome=el('bdrAutoNome').value.trim();
    if(!nome)return avisoOperacao('Informe o nome do relatório.');
    const obrasEnvio=[...filtrosAuto.obras].map(Number);
    const obrasAutorizadas=new Set(obras.map(o=>Number(o.id)));
    if(!obrasEnvio.length||obrasEnvio.some(id=>!Number.isSafeInteger(id)||id<=0||!obrasAutorizadas.has(id)))return avisoOperacao('Selecione somente obras autorizadas nos filtros principais.');
    const formatos=[el('bdrAutoExcel').checked?'excel':'',el('bdrAutoPdf').checked?'pdf':''].filter(Boolean);
    if(!formatos.length)return avisoOperacao('Selecione pelo menos um formato.');
    if(!destinatarios.length)return avisoOperacao('Adicione ao menos um destinatário.');
    if(destinatarios.some(p=>!p.bdr||!p.usuarioId||p.outlook||p.teams))return avisoOperacao('Selecione apenas BDR Gestão para funcionários cadastrados. Outlook e Teams ainda não enviam.');
    const payload={nome,obras:obrasEnvio.sort((a,b)=>a-b),formatos,filtros:filtrosPersistentes(),destinatarios:destinatarios.map(p=>({usuarioId:p.usuarioId,bdr:true,outlook:false,teams:false}))};
    if(acao==='salvar'&&(payload.filtros.busca.trim()||payload.filtros.funcionarios.length||!['','ambas'].includes(payload.filtros.sentido)))return avisoOperacao('Para agendar, limpe a pesquisa e o filtro de funcionários da consulta e mantenha origem ou destino.');
    if(acao==='enviar'){
      const lista=previa();if(!Array.isArray(lista)||!lista.length)return avisoOperacao('Nenhum patrimônio ativo encontrado. Confira a consulta antes de enviar.');
      payload.patrimonios=lista.map(p=>Number(p.id)).sort((a,b)=>a-b);
    }else{
      const data=el('bdrAutoData').value,h=el('bdrAutoHora').value,m=el('bdrAutoMinuto').value;
      if(!data||!/^\d{1,2}$/.test(h)||!/^\d{1,2}$/.test(m)||Number(h)>23||Number(m)>59)return avisoOperacao('Informe uma data e horário válidos.');
      payload.primeiro_envio=data+'T'+h.padStart(2,'0')+':'+m.padStart(2,'0')+':00-04:00';
      if(!(Date.parse(payload.primeiro_envio)>Date.now()))return avisoOperacao('Escolha uma data e horário futuros para o agendamento.');
      payload.frequencia=el('bdrAutoFreq').value;payload.intervalo=payload.frequencia==='unico'?1:Number(el('bdrAutoIntervalo').value);
      if(!Number.isInteger(payload.intervalo)||payload.intervalo<1||payload.intervalo>3650)return avisoOperacao('Informe um intervalo inteiro de 1 a 3.650.');
    }
    const assinatura=acao+JSON.stringify(payload);
    if(!chavesOperacao.has(assinatura))chavesOperacao.set(assinatura,crypto.randomUUID());
    payload.chave=chavesOperacao.get(assinatura);
    const botoes=[...el('bdrRelAutoDialog').querySelectorAll('footer button')];operando=true;botoes.forEach(b=>b.disabled=true);
    avisoOperacao(acao==='enviar'?'Gerando relatório e registrando a notificação…':'Salvando a configuração…','processando');
    try{
      const {data,error}=await db().rpc('bdr_relatorio_piloto',{p_acao:acao,p_payload:payload});
      if(error)throw error;
      if(acao==='enviar'&&data?.status==='NOTIFICADO')avisoOperacao(`Relatório registrado no sininho de ${data.destinatarios} destinatário(s). Abra a notificação na BDR Gestão atualizada para baixar os arquivos. O mesmo pedido nesta sessão não será duplicado.`,'sucesso');
      else if(acao==='salvar'&&data?.status==='ATIVO'&&data.proximo_envio){
        const proximo=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Cuiaba',dateStyle:'short',timeStyle:'short'}).format(new Date(data.proximo_envio));
        avisoOperacao(`Agendamento nº ${data.id} salvo com sucesso. Próximo envio: ${proximo} (MT). Acompanhe pelo sininho do destinatário.`,'sucesso');
      }
      else if(acao==='salvar'&&data?.status==='AGUARDANDO_ATIVACAO')avisoOperacao(`Agendamento nº ${data.id} está inativo. Escolha um horário futuro para criar um novo agendamento.`);
      else if(acao==='salvar'&&data?.status==='CONCLUIDO')avisoOperacao(`Agendamento nº ${data.id} já concluído. Escolha um novo horário para criar outro.`,'sucesso');
      else if(acao==='salvar'&&data?.status==='FALHA')avisoOperacao(`Agendamento nº ${data.id} está com falha. Consulte o histórico antes de repetir.`);
      else throw new Error('Resposta inesperada do servidor.');
    }catch(e){const msg=String(e?.message||e);const rede=/failed to fetch|networkerror|network request failed|load failed|fetch error|timeout|timed out|connection reset/i.test(msg);avisoOperacao('Não foi possível concluir: '+msg.replace(/\.+$/,'')+'.'+(rede?' Repita sem alterar a configuração para evitar duplicidade.':''));}
    finally{operando=false;botoes.forEach(b=>b.disabled=false);}
  }
  const dinheiro=v=>v==null?'Não informado':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
  function nomeArquivo(r){return (String(r.nome||'Relatorio patrimonial').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-zA-Z0-9 _-]/g,'').trim().slice(0,90)||'Relatorio patrimonial')+'_'+String(r.id);}
  function baixarExcel(r){
    if(!window.XLSX)throw new Error('Biblioteca Excel indisponível. Atualize a página.');
    const cab=['Patrimônio','Descrição','Obra','Status','Marca','Modelo','Série','Valor (R$)','Nota fiscal','Data de aquisição','Fornecedor'];
    const dados=r.dados.map(p=>[p.codigo,p.nome,p.obra,p.status,p.marca,p.modelo,p.serie,p.valor==null?null:Number(p.valor),p.nota,p.aquisicao,p.fornecedor]);
    const ws=XLSX.utils.aoa_to_sheet([cab,...dados]);
    ws['!cols']=[18,42,38,19,20,20,20,17,18,18,35].map(wch=>({wch}));
    ws['!autofilter']={ref:ws['!ref']};
    for(let i=2;i<=dados.length+1;i++)if(ws['H'+i]?.t==='n')ws['H'+i].z='"R$" #,##0.00';
    const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Patrimônios');XLSX.writeFile(wb,nomeArquivo(r)+'.xlsx');
  }
  // PDF no padrão de impressão BDR, usando exclusivamente o retrato autorizado do envio.
  // Mantém a transferência original imutável; campos ausentes em entregas antigas ficam vazios.
  function gerarPdfPatrimonial(r){
    const W=841.89,H=595.28,M=25.5,L=W-2*M,B=34;
    const cores={texto:'0.106 0.141 0.2',vermelho:'0.69 0.07 0.105',cinza:'0.35 0.39 0.45',borda:'0.78 0.8 0.83',cab:'0.933 0.945 0.957',zebra:'0.976 0.98 0.984'};
    const especial={'€':128,'‚':130,'ƒ':131,'„':132,'…':133,'†':134,'‡':135,'ˆ':136,'‰':137,'Š':138,'‹':139,'Œ':140,'Ž':142,'‘':145,'’':146,'“':147,'”':148,'•':149,'–':150,'—':151,'˜':152,'™':153,'š':154,'›':155,'œ':156,'ž':158,'Ÿ':159};
    const txt=v=>String(v??'').normalize('NFC').replace(/[\r\n\t]+/g,' ').replace(/\s+/g,' ').trim();
    const bytes=v=>Array.from(txt(v),c=>especial[c]??(c.charCodeAt(0)>=32&&c.charCodeAt(0)<=255?c.charCodeAt(0):63));
    const hex=v=>bytes(v).map(n=>n.toString(16).padStart(2,'0')).join('');
    const metricas=[[761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,556,222,556,333,1000,556,556,333,1000,667,333,1000,556,611,556,556,222,222,333,333,350,556,1000,333,1000,500,333,944,556,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500],[761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,761,278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,611,278,556,500,1000,556,556,333,1000,667,333,1000,611,611,611,611,278,278,500,500,350,556,1000,333,1000,556,333,944,611,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556]];
    const largura=(s,t,b=false)=>bytes(s).reduce((a,c)=>a+(metricas[b?1:0][c]||556),0)*t/1000;
    function quebrar(v,w,t,b=false){
      const palavras=txt(v).split(' '),out=[];let linha='';
      for(const palavra of palavras){
        if(!palavra)continue;
        if(linha&&largura(linha+' '+palavra,t,b)<=w){linha+=' '+palavra;continue;}
        if(linha){out.push(linha);linha='';}
        for(const c of palavra){if(linha&&largura(linha+c,t,b)>w){out.push(linha);linha='';}linha+=c;}
      }
      if(linha||!out.length)out.push(linha);return out;
    }
    const n=x=>Number(x.toFixed(2));
    const paginas=[];let cmds=[],y=H-M;
    const texto=(v,x,yy,t=8,b=false,cor=cores.texto)=>{cmds.push(`${cor} rg BT /${b?'F2':'F1'} ${t} Tf 1 0 0 1 ${n(x)} ${n(yy)} Tm <${hex(v)}> Tj ET`);};
    const linha=(x1,y1,x2,y2,cor=cores.borda,esp=.5)=>cmds.push(`${cor} RG ${esp} w ${n(x1)} ${n(y1)} m ${n(x2)} ${n(y2)} l S`);
    const ret=(x,top,w,h,cor)=>cmds.push(`${cor} rg ${n(x)} ${n(top-h)} ${n(w)} ${n(h)} re f`);
    const estado=v=>String(v||'').trim().toUpperCase();
    const rotulos={EM_USO:'Em uso',ESTOQUE:'Em estoque',MANUTENCAO:'Em manutenção',EM_TRANSITO:'Em trânsito',RESERVADO:'Reservado',LIBERADO:'Liberado',AGUARDANDO_NFE:'Aguardando NF-e',ANALISE_FISCAL:'Análise fiscal'};
    const rotulo=v=>rotulos[estado(v)]||estado(v).replace(/_/g,' ')||'Sem situação';
    const cent=p=>p.valor==null?0:Math.round(Number(p.valor)*100);
    const brl=c=>dinheiro(c/100);
    const dataLocal=v=>{if(!v)return '';const s=String(v),m=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);return m?`${m[3]}/${m[2]}/${m[1]}${m[4]?' '+m[4]+':'+m[5]:''}`:'';};
    const dataEnvio=(()=>{const d=new Date(r.criado_em);return Number.isFinite(d.getTime())?d.toLocaleString('pt-BR',{timeZone:'America/Cuiaba',dateStyle:'short',timeStyle:'medium'}):'Não registrada';})();
    const dados=[...r.dados];
    // Ordenação igual à consulta patrimonial padrão: cadastro mais recente primeiro.
    if(dados.every(p=>p.data_cadastro))dados.sort((a,b)=>String(b.data_cadastro).localeCompare(String(a.data_cadastro))||String(a.codigo).localeCompare(String(b.codigo),'pt-BR',{numeric:true}));
    const obrasUnicas=[...new Set(dados.map(p=>p.obra||'Sem obra'))];
    const total=dados.reduce((a,p)=>a+cent(p),0),sem=dados.filter(p=>p.valor==null).length;
    const meta=dados[0]?.filtros_envio||{};
    const periodo=meta.data_inicio||meta.data_fim?`${dataLocal(meta.data_inicio)||'Início'} até ${dataLocal(meta.data_fim)||'Fim'}`:dados[0]?.filtros_envio?'Todo o período':'Não registrado no envio';
    const datas=dados.map(p=>String(p.data_cadastro||'')).filter(Boolean).sort();
    const novo=()=>{if(cmds.length)paginas.push(cmds.join('\n'));cmds=[];y=H-M;};
    function bloco(v,x,w,t=8,b=false,cor=cores.texto){const ls=quebrar(v,w,t,b);for(const s of ls){texto(s,x,y,t,b,cor);y-=t+3;}}
    function tituloSecao(v){texto(v,M,y,11,true,cores.vermelho);y-=15;}
    function cabecalho(){
      texto('BDR CONSTRUART',M,y,12,true,cores.vermelho);const emissao='Emitido em: '+dataEnvio;texto(emissao,W-M-largura(emissao,7.5),y,7.5,false,cores.cinza);y-=18;
      texto('RELATÓRIO DE ATIVIDADES PATRIMONIAIS',M,y,15,true);y-=10;linha(M,y,W-M,y,cores.vermelho,2);y-=14;
      bloco('Obra(s)/setor(es): '+obrasUnicas.join(', '),M,L,8,true);
      bloco('Período filtrado: '+periodo+'   |   Relatório emitido por: '+(dados[0]?.emitente||'Não registrado no envio'),M,L,8);
      if(datas.length)bloco('Período efetivo dos registros: '+dataLocal(datas[0]).slice(0,10)+' a '+dataLocal(datas.at(-1)).slice(0,10),M,L,8);
      const faixa=['Somente patrimônios ativos, sem movimentações',meta.min!=null?'Valor mínimo: '+dinheiro(meta.min):'',meta.max!=null?'Valor máximo: '+dinheiro(meta.max):''].filter(Boolean).join(' · ');
      const ls=quebrar('Outros filtros: '+faixa,L-14,8,true);const h=ls.length*11+8;ret(M,y+3,L,h,'0.965 0.969 0.976');ret(M,y+3,2,h,cores.vermelho);for(const s of ls){texto(s,M+8,y-5,8,true);y-=11;}y-=12;
      if(r.nome)bloco(r.nome,M,L,9,true);y-=3;
    }
    function tabela(cab,larg,rows,{tam=6.9,totais=false}={}){
      const ws=larg.map(p=>p*L/larg.reduce((a,b)=>a+b,0));
      function preparar(row,b){const ls=row.map((v,i)=>quebrar(v,ws[i]-7,tam,b));return {ls,h:Math.max(...ls.map(l=>l.length))*(tam+1.6)+6};}
      function desenhar(obj,b,fill){let x=M;if(fill)ret(M,y,L,obj.h,fill);for(let i=0;i<ws.length;i++){cmds.push(`${cores.borda} RG 0.45 w ${n(x)} ${n(y-obj.h)} ${n(ws[i])} ${n(obj.h)} re S`);obj.ls[i].forEach((s,j)=>texto(s,x+3.5,y-3-tam-j*(tam+1.6),tam,b));x+=ws[i];}y-=obj.h;}
      const head=preparar(cab,true);
      if(y-head.h-25<B)novo();desenhar(head,true,cores.cab);
      rows.forEach((row,i)=>{const b=totais&&i===rows.length-1,obj=preparar(row,b);if(y-obj.h<B){novo();desenhar(head,true,cores.cab);}if(y-obj.h<B)throw new Error('Uma linha excede a altura disponível no PDF. Confira os dados do patrimônio.');desenhar(obj,b,b?'0.965 0.925 0.93':i%2?cores.zebra:null);});
      y-=13;
    }
    cabecalho();tituloSecao('Patrimônios ativos');bloco('Bens operacionais. Uma linha por bem, inclusive sem movimentação.',M,L,8,false,cores.cinza);bloco(`Patrimônios: ${dados.length} · Obras: ${obrasUnicas.length}`,M,L,8,true);y-=5;
    const cab=['Nº','Identificação','Patrimônio antigo','Descrição do bem','Tipo','Status','Marca / Modelo','Série / Placa','Valor (R$)','Origem registrada','Obra atual','Localização interna','Data cadastro','Cadastrado por','Autor / fonte da baixa','Data e origem'];
    tabela(cab,[3,8,5,11,6,6,7,6,6,6,8,7,6,6,6,3],dados.map((p,i)=>[i+1,p.codigo,p.codigo_antigo,p.nome,p.tipo,estado(p.status)==='MANUTENCAO'?'Manutenção':estado(p.status)==='ESTOQUE'?'Estoque':rotulo(p.status),[p.marca,p.modelo].filter(Boolean).join(' / '),p.serie||p.placa,dinheiro(p.valor),p.origem_registrada||'Não identificada',p.obra,p.localizacao,dataLocal(p.data_cadastro),p.cadastrado_por,'','']));
    if(y<B+15)novo();bloco('Patrimônios ativos: '+brl(total),M,L,9,true);
    // Resumo gerencial, separado como no modelo de impressão existente.
    novo();tituloSecao('Resumo geral patrimonial');bloco('Valores conforme os filtros. Cadastros inativados ou excluídos não integram o relatório; baixados não integram o total ativo.',M,L,8,false,cores.cinza);
    const principais=['EM_USO','ESTOQUE','MANUTENCAO','EM_TRANSITO'];const estados=[...new Set([...principais,...dados.map(p=>estado(p.status))])];
    const grupo=ps=>({q:ps.length,c:ps.reduce((a,p)=>a+cent(p),0),s:ps.filter(p=>p.valor==null).length});
    tabela(['Situação','Quantidade','Valor (R$)','Sem valor'],[40,20,20,20],[...estados.map(e=>{const g=grupo(dados.filter(p=>estado(p.status)===e));return [rotulo(e),g.q,brl(g.c),g.s];}),['TOTAL PATRIMONIAL ATIVO',dados.length,brl(total),sem]],{tam:8,totais:true});
    if(y<B+70)novo();tituloSecao('Resumo por obra/setor');
    const obraLinha=(nome,ps)=>{const g=grupo(ps);return [nome,g.q,...principais.map(e=>brl(grupo(ps.filter(p=>estado(p.status)===e)).c)),brl(grupo(ps.filter(p=>!principais.includes(estado(p.status)))).c),brl(g.c),g.s];};
    tabela(['Obra','Qtd. ativos','Em uso','Estoque','Manutenção','Trânsito','Outros ativos','Valor ativo','Ativos sem valor'],[27,8,9,9,9,9,9,11,9],[...obrasUnicas.sort((a,b)=>a.localeCompare(b,'pt-BR',{numeric:true})).map(o=>obraLinha(o,dados.filter(p=>(p.obra||'Sem obra')===o))),obraLinha('TOTAL GERAL',dados)],{tam:8,totais:true});
    if(y<B+70)novo();tituloSecao('Resumo por categoria');const cats=[...new Set(dados.map(p=>p.tipo||'Não registrado no envio'))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
    tabela(['Categoria','Qtd. ativos','Valor ativo (R$)','Ativos sem valor'],[40,20,20,20],[...cats.map(c=>{const g=grupo(dados.filter(p=>(p.tipo||'Não registrado no envio')===c));return [c,g.q,brl(g.c),g.s];}),['TOTAL GERAL',dados.length,brl(total),sem]],{tam:8,totais:true});
    if(y<B+25)novo();linha(M,y,W-M,y);y-=12;bloco('BDR CONSTRUART · Gestão Patrimonial · Informações preservadas na data do envio. Origem exibida somente quando identificada no escopo autorizado.',M,L,7,false,cores.cinza);
    if(dados.some(p=>!('tipo' in p)))bloco('Entregas anteriores à atualização podem não conter categoria, origem, data de cadastro ou outros campos. Nenhum dado foi reconstruído a partir do cadastro atual.',M,L,7,false,cores.cinza);
    if(cmds.length)paginas.push(cmds.join('\n'));
    const objetos=['','<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'];const kids=[];
    paginas.forEach((conteudo,i)=>{const pg=`Página ${i+1} de ${paginas.length}`,x=W-M-largura(pg,7.5);conteudo+=`\n${cores.cinza} rg BT /F1 7.5 Tf 1 0 0 1 ${n(x)} 18 Tm <${hex(pg)}> Tj ET`;const pageId=objetos.length,streamId=pageId+1;kids.push(pageId+' 0 R');objetos.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>`,`<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`);});
    objetos[2]=`<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
    let pdf='%PDF-1.4\n',offsets=[0];for(let i=1;i<objetos.length;i++){offsets.push(pdf.length);pdf+=`${i} 0 obj\n${objetos[i]}\nendobj\n`;}
    const xref=pdf.length;pdf+=`xref\n0 ${objetos.length}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${objetos.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return pdf;
  }
  function baixarPdf(r){
    const pdf=gerarPdfPatrimonial(r);
    const url=URL.createObjectURL(new Blob([pdf],{type:'application/pdf'})),a=document.createElement('a');a.href=url;a.download=nomeArquivo(r)+'.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function abrirEntrega(id){
    if(!/^\d+$/.test(String(id)))return;
    let dialog=el('bdrRelEntregaDialog');if(dialog){dialog.remove();}
    dialog=document.createElement('dialog');dialog.id='bdrRelEntregaDialog';dialog.setAttribute('aria-labelledby','bdrEntregaTitulo');
    dialog.innerHTML='<div class="bdr-entrega-head"><h3 id="bdrEntregaTitulo">Relatório patrimonial disponível</h3><button type="button" aria-label="Fechar" class="bdr-entrega-close">×</button></div><div class="bdr-entrega-body"><strong id="bdrEntregaNome"></strong><div id="bdrEntregaStatus" role="status">Consultando a entrega…</div><div class="bdr-entrega-actions" id="bdrEntregaAcoes"></div></div>';
    document.body.append(dialog);dialog.querySelector('button').addEventListener('click',()=>dialog.close());dialog.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();});dialog.showModal();
    const carregar=async()=>{const info=el('bdrEntregaStatus'),acoes=el('bdrEntregaAcoes');acoes.replaceChildren();info.textContent='Consultando a entrega…';
      try{const {data,error}=await db().rpc('bdr_relatorio_piloto',{p_acao:'receber',p_payload:{id:String(id)}});if(error)throw error;if(!Array.isArray(data?.dados))throw new Error('Relatório indisponível.');
        el('bdrEntregaNome').textContent=data.nome;const total=data.dados.reduce((a,p)=>a+Math.round(Number(p.valor||0)*100),0)/100;info.textContent=`${data.dados.length} patrimônios · ${dinheiro(total)} · Arquivo do envio original`;
        for(const [f,label,fn] of [['excel','Baixar Excel',baixarExcel],['pdf','Baixar PDF',baixarPdf]])if(data.formatos.includes(f)){const btn=document.createElement('button');btn.type='button';btn.textContent=label;btn.addEventListener('click',()=>{try{fn(data);}catch(e){info.textContent='Falha no download: '+e.message;}});acoes.append(btn);}
      }catch(e){info.textContent='Não foi possível abrir o relatório: '+(e?.message||e);const btn=document.createElement('button');btn.type='button';btn.textContent='Tentar novamente';btn.addEventListener('click',carregar);acoes.append(btn);}};
    carregar();
  }
  function iniciar(){instalar();const id=new URLSearchParams(location.search).get('relatorio_entrega')||new URLSearchParams(location.hash.slice(1)).get('relatorio_entrega');if(id)abrirEntrega(id);}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',iniciar,{once:true});else iniciar();
})();
