/* Atlas — galeria visual compartilhada, com fotos privadas e capa individual. */
(function(global){
  'use strict';
  if(global.AtlasGaleria?.__loaded)return;
  const base='https://arquivos.sathtech.com.br/files/';
  const refs=new Map();
  let refsPromise=null,dialog=null,estado=null,serial=0;
  const normalizar=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().replace(/[^A-Z0-9]/g,'');
  function chave(p){const m=normalizar(p?.marca),md=normalizar(p?.modelo);return m&&md?m+'|||'+md:'';}
  function url(v){
    const x=String(v||'').trim();if(!x)return '';
    try{const u=new URL(x.startsWith('/')?x.replace(/^\/+/, ''):x,base);return u.protocol==='https:'||u.protocol==='http:'?u.href:'';}catch(_){return '';}
  }
  function banco(){try{return global.client||global.supabaseClient||global.parent?.client||global.parent?.supabaseClient||null;}catch(_){return global.client||global.supabaseClient||null;}}
  const api='https://arquivos.sathtech.com.br/api/patrimonios/';
  const tipos={FOTO_REAL:'Foto real do equipamento',CONSERVACAO:'Estado de conservação',ETIQUETA:'Etiqueta patrimonial',NUMERO_SERIE:'Número de série',DIMENSOES:'Medidas e dimensões',AVARIAS:'Avarias e danos',OUTROS:'Outros detalhes'};
  const idValido=x=>/^[1-9][0-9]{0,18}$/.test(String(x||''));
  const fotoValida=x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(x||''));
  const idItem=(item,opts={})=>{const id=opts.expedicao?(item.patrimonio_id||(item.origem_tabela==='patrimonio'?item.id:null)):item.id;return idValido(id)?String(id):'';};
  async function requisicao(id,sufixo='',opcoes={},binario=false){
    if(!idValido(id))throw Error('Patrimônio inválido.');
    const {data,error}=await banco().auth.getSession();
    if(error||!data?.session?.access_token)throw Error('Sessão expirada. Entre novamente.');
    const r=await fetch(api+id+sufixo,{...opcoes,cache:'no-store',headers:{...(opcoes.headers||{}),Authorization:'Bearer '+data.session.access_token}});
    if(!r.ok){let detalhe;try{detalhe=(await r.json()).error;}catch(_){}throw Error(detalhe||('Não foi possível acessar as fotos ('+r.status+').'));}
    if(binario){const b=await r.blob();if(b.type!=='image/webp')throw Error('Formato de foto inesperado.');return b;}
    return r.json();
  }
  async function privadas(id){
    if(!id)return {fotos:[],capa_id:null};
    const r=await requisicao(id,'/fotos');
    const fotos=(Array.isArray(r.fotos)?r.fotos:[]).filter(f=>fotoValida(f.id)&&String(f.patrimonio_id)===id).map(f=>({id:f.id,patrimonio:id,tipo:tipos[f.tipo]||'Foto individual',descricao:String(f.descricao||''),privada:true}));
    return {fotos,capa_id:fotos.some(f=>f.id===r.capa_id)?r.capa_id:null};
  }
  function combinar(item,referencia,dados){
    const l=[...imagens(item,referencia),...(dados?.fotos||[])];
    const i=l.findIndex(f=>f.id&&f.id===dados?.capa_id);
    if(i>0)l.unshift(l.splice(i,1)[0]);
    return l;
  }
  const chaveFoto=f=>f?.privada?'privada:'+f.patrimonio+':'+f.id:f?.url||'';
  const carregamentos=new WeakMap();
  function cancelarImagem(img){carregamentos.set(img,Symbol());img.removeAttribute('src');delete img.dataset.agFonte;}
  async function atribuirImagem(img,f,ok=()=>{},falha=()=>{}){
    const token=Symbol();carregamentos.set(img,token);
    img.removeAttribute('src');
    if(!f?.privada){if(f?.url){img.src=f.url;ok();}return;}
    try{
      const blob=await requisicao(f.patrimonio,'/fotos/'+f.id+'/imagem',{},true);
      if(carregamentos.get(img)!==token||!img.isConnected)return;
      const u=URL.createObjectURL(blob);
      // Revoga a URL mesmo se uma seleção posterior substituir a imagem.
      const liberar=()=>URL.revokeObjectURL(u);
      img.addEventListener('load',liberar,{once:true});img.addEventListener('error',liberar,{once:true});
      setTimeout(liberar,60000);img.src=u;ok();
    }catch(e){if(carregamentos.get(img)===token&&img.isConnected)falha(e);}
  }
  async function prepararArquivo(file){
    if(!file||!file.size)throw Error('Arquivo vazio.');
    if(['image/jpeg','image/png','image/webp'].includes(file.type)&&file.size<=5*1024*1024)return file;
    let imagem;
    try{imagem=await createImageBitmap(file);}catch(_){throw Error('Não foi possível abrir '+file.name+'. Use JPEG, PNG ou WebP.');}
    try{
      const escala=Math.min(1,1600/Math.max(imagem.width,imagem.height)),canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(imagem.width*escala));canvas.height=Math.max(1,Math.round(imagem.height*escala));
      const ctx=canvas.getContext('2d');if(!ctx)throw Error('Conversão indisponível.');
      ctx.drawImage(imagem,0,0,canvas.width,canvas.height);
      const b=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.86));
      if(!b||b.size>5*1024*1024)throw Error('Não foi possível reduzir a foto.');
      return new File([b],'foto.jpg',{type:'image/jpeg'});
    }finally{imagem.close();}
  }
  async function referencias(){
    if(refsPromise)return refsPromise;
    refsPromise=(async()=>{
      const db=banco();if(!db)throw Error('Consulta de referência indisponível.');
      // O catálogo é pequeno hoje; paginação evita o limite do PostgREST.
      const mapa=new Map();
      for(let inicio=0;;inicio+=500){
        const {data,error}=await db.from('atlas_imagens_referencia').select('id,marca,modelo,foto_url').eq('ativo',true).order('id',{ascending:true}).range(inicio,inicio+499);
        if(error)throw error;
        for(const r of data||[]){const k=chave(r);if(k)mapa.set(k,r.foto_url);}
        if((data||[]).length<500)break;
      }
      mapa.forEach((v,k)=>refs.set(k,v));return refs;
    })().catch(e=>{refsPromise=null;throw e;});
    return refsPromise;
  }
  function imagens(item,referencia=''){
    const lista=[],vistos=new Set();
    function adicionar(fonte,tipo){const u=url(fonte);if(u&&!vistos.has(u)){vistos.add(u);lista.push({url:u,tipo});}}
    adicionar(item?.imagem_referencia?.foto_url||item?.foto_referencia_url||refs.get(chave(item))||referencia,'Imagem de referência');
    adicionar(item?.foto_url,'Imagem cadastrada no item');
    adicionar(item?.imagem_url,'Imagem cadastrada no item');
    return lista;
  }
  function css(){
    if(document.getElementById('atlasGaleriaCss'))return;
    const st=document.createElement('style');st.id='atlasGaleriaCss';st.textContent=`
      .atlas-gal-trigger{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid #d5dce6;background:#fff;color:#334155;padding:7px 11px;border-radius:9px;font:inherit;font-size:12px;font-weight:800;cursor:pointer}
      .atlas-gal-trigger:hover{border-color:#a4161a;color:#a4161a}.atlas-gal-trigger svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
      .atlas-gal-report{padding:4px 6px;vertical-align:middle;margin-left:5px}
      .atlas-gal-preview{border:0;background:transparent;padding:0;cursor:zoom-in;width:100%;height:100%;position:relative;color:inherit}
      .atlas-gal-preview img{width:100%;height:100%;max-height:320px;object-fit:contain}
      .atlas-gal-preview .atlas-gal-expand{position:absolute;bottom:8px;right:8px;background:rgba(255,255,255,.94);color:#334155;border:1px solid #e2e8f0;border-radius:8px;padding:7px;display:grid;place-items:center}
      .atlas-gal-preview svg{width:19px;height:19px;stroke:currentColor;fill:none;stroke-width:1.8}
      #modalBg .atlas-gal-pat-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,38%);gap:14px;align-items:start}
      #modalBg .atlas-gal-pat-grid #modalInfo{min-width:0;overflow-wrap:anywhere}
      #modalBg .atlas-gal-pat{display:flex;justify-content:center;align-items:flex-start;min-width:0;margin:0}
      #modalBg .atlas-gal-pat .atlas-gal-pat-card{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;width:100%;max-width:280px;aspect-ratio:4/3;min-height:0;box-sizing:border-box;padding:9px 9px 26px;border:1px solid #dbe3ec;border-radius:10px;background:#fff;color:#64748b;cursor:zoom-in;overflow:hidden;box-shadow:none;font-family:inherit}
      #modalBg .atlas-gal-pat-card:hover,#modalBg .atlas-gal-pat-card:focus-visible{border-color:#a4161a;outline:none}
      #modalBg .atlas-gal-pat-card img{display:block;width:100%;height:100%;min-height:0;object-fit:contain}
      #modalBg .atlas-gal-pat-empty{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;font-size:11px;font-weight:700;line-height:1.35}
      #modalBg .atlas-gal-pat-empty svg{width:38px;height:38px;fill:none;stroke:#94a3b8;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
      #modalBg .atlas-gal-pat-caption{position:absolute;left:8px;bottom:7px;font-size:10px;font-weight:700;color:#64748b;text-align:left;max-width:calc(100% - 46px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #modalBg .atlas-gal-pat-card .atlas-gal-expand{position:absolute;right:7px;bottom:6px;width:25px;height:25px;display:grid;place-items:center;border-radius:6px;border:1px solid #e2e8f0;background:#f8fafc;color:#334155}
      #modalBg .atlas-gal-pat-card .atlas-gal-expand svg{width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.8}
      @media(max-width:760px){#modalBg .atlas-gal-pat-grid{grid-template-columns:minmax(0,1fr);gap:10px}#modalBg .atlas-gal-pat{justify-content:flex-start}#modalBg .atlas-gal-pat .atlas-gal-pat-card{max-width:230px;aspect-ratio:4/3}}
      #atlasGaleriaDialog [hidden]{display:none!important}
      #atlasGaleriaDialog{padding:0;border:1px solid #e2e8f0;border-left:4px solid #a4161a;border-radius:15px;background:#fff;color:#172033;width:min(920px,calc(100vw - 20px));max-height:92vh;max-height:92dvh;overflow:auto;margin:auto;box-shadow:0 24px 80px #0005;font-family:inherit;box-sizing:border-box}
      #atlasGaleriaDialog::backdrop{background:rgba(15,23,42,.74)}
      #atlasGaleriaDialog button{font:inherit;cursor:pointer}
      #atlasGaleriaDialog .ag-head{display:flex;align-items:center;gap:12px;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e2e8f0;background:#fff}
      #atlasGaleriaDialog .ag-title{font-size:16px;font-weight:900;color:#991b1b;margin:0;overflow-wrap:anywhere}
      #atlasGaleriaDialog .ag-sub{font-size:12px;color:#64748b;margin-top:3px}
      #atlasGaleriaDialog .ag-close{border:0;background:#f1f5f9;border-radius:8px;color:#475569;min-width:34px;height:34px;font-size:23px}
      #atlasGaleriaDialog .ag-stage{position:relative;background:#f1f5f9;min-height:220px;height: min(56vh,520px);height:min(56dvh,520px);overflow:auto;display:grid;place-items:center;touch-action:pan-y}
      #atlasGaleriaDialog .ag-image{display:block;max-width:100%;max-height:100%;object-fit:contain;cursor:zoom-in;user-select:none;-webkit-user-drag:none}
      #atlasGaleriaDialog .ag-stage.ag-zoom{display:block;touch-action:auto}
      #atlasGaleriaDialog .ag-stage.ag-zoom .ag-image{max-width:none;max-height:none;cursor:zoom-out}
      #atlasGaleriaDialog .ag-empty{font-size:13px;font-weight:700;color:#64748b;padding:20px;text-align:center}
      #atlasGaleriaDialog .ag-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:10px 14px;border-bottom:1px solid #e2e8f0}
      #atlasGaleriaDialog .ag-caption{font-size:13px;font-weight:800;color:#334155}
      #atlasGaleriaDialog .ag-tools{display:flex;align-items:center;gap:5px}
      #atlasGaleriaDialog .ag-tools button{min-width:34px;height:34px;background:#f8fafc;color:#334155;border:1px solid #dbe2ea;border-radius:8px;font-weight:900}
      #atlasGaleriaDialog button:disabled{opacity:.4;cursor:default}
      #atlasGaleriaDialog .ag-thumbs{display:flex;gap:8px;overflow-x:auto;padding:10px 14px;background:#fff}
      #atlasGaleriaDialog .ag-thumb{width:82px;height:64px;flex:none;border:1px solid #cbd5e1;border-radius:8px;background:#fff;padding:3px}
      #atlasGaleriaDialog .ag-thumb[aria-current=true]{border:2px solid #a4161a}
      #atlasGaleriaDialog .ag-thumb img{width:100%;height:100%;object-fit:contain}
      #atlasGaleriaDialog .ag-note{padding:7px 14px;color:#64748b;font-size:11px}
      #atlasGaleriaDialog .ag-manage{padding:12px 14px;border-top:1px solid #e2e8f0;display:grid;gap:9px}
      #atlasGaleriaDialog .ag-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
      #atlasGaleriaDialog .ag-actions button{border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:8px;padding:8px 12px;font-size:12px;font-weight:700}
      #atlasGaleriaDialog .ag-actions .ag-primary{background:#0f766e;color:#fff;border-color:#0f766e}
      #atlasGaleriaDialog .ag-upload-fields{display:grid;gap:8px;grid-template-columns:1fr 2fr}
      #atlasGaleriaDialog .ag-upload-fields label{font-size:12px;font-weight:700;display:grid;gap:4px}
      #atlasGaleriaDialog .ag-upload-fields input,#atlasGaleriaDialog .ag-upload-fields select{min-width:0;box-sizing:border-box;width:100%;font:inherit;font-size:16px;padding:7px;border:1px solid #cbd5e1;border-radius:7px}
      #atlasGaleriaDialog .ag-feedback{font-size:12px;white-space:pre-line;color:#475569}
      #atlasGaleriaDialog .ag-feedback[data-erro=true]{color:#b91c1c}
      #atlasGaleriaDialog .ag-thumb-private{display:grid;place-items:center;font-size:10px;line-height:1.2;color:#475569;overflow:hidden}
      @media(max-width:520px){#atlasGaleriaDialog .ag-upload-fields{grid-template-columns:1fr}}
      @media(max-width:520px){#atlasGaleriaDialog .ag-head{padding:10px}#atlasGaleriaDialog .ag-stage{height:48dvh}#atlasGaleriaDialog .ag-bar{padding:8px}#atlasGaleriaDialog .ag-title{font-size:14px}}
      @media print{.atlas-gal-trigger,.atlas-gal-pat,#atlasGaleriaDialog{display:none!important}}
    `;document.head.appendChild(st);
  }
  const icone='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/></svg>';
  const ampliar='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg>';
  function botao(item,opts={}){
    css();const b=document.createElement('button');b.type='button';b.className='atlas-gal-trigger'+(opts.compacto?' atlas-gal-report':'');
    b.innerHTML=icone+(opts.compacto?'':'<span>Ver fotos</span>');
    b.title='Visualizar imagens do patrimônio';b.setAttribute('aria-label',b.title);
    b.addEventListener('click',e=>{e.stopPropagation();void abrir(item,opts);});return b;
  }
  function montarPatrimonio(host,item,opts={}){
    if(!host||!item)return;
    css();host.replaceChildren();host.className='atlas-gal-pat';
    const card=document.createElement('button');card.type='button';card.className='atlas-gal-pat-card';
    card.title='Clique na imagem para ampliar';card.setAttribute('aria-label','Abrir galeria de imagens do patrimônio');
    card.addEventListener('click',e=>{e.stopPropagation();void abrir(item,{...opts,atualizarPreview:atualizarPrivadas});});
    host.append(card);
    let dados=null,versao=0;
    async function atualizarPrivadas(){const v=++versao;try{const d=await privadas(idItem(item));if(v!==versao||card.parentNode!==host)return;dados=d;renderPreview();}catch(_){/* A referência permanece disponível. */}}
    function renderPreview(carregando=false,erro=false){
      // A consulta anterior não pode substituir a foto de outro patrimônio aberto depois.
      if(card.parentNode!==host)return;
      const lista=combinar(item,'',dados);card.replaceChildren();
      const expand=document.createElement('span');expand.className='atlas-gal-expand';expand.innerHTML=ampliar;expand.setAttribute('aria-hidden','true');
      const legenda=document.createElement('span');legenda.className='atlas-gal-pat-caption';
      function vazio(texto){
        const box=document.createElement('span');box.className='atlas-gal-pat-empty';box.innerHTML=icone;
        const t=document.createElement('span');t.textContent=texto;box.append(t);
        card.replaceChildren(box,expand);
      }
      function mostrarImagem(indice){
        if(card.parentNode!==host)return;
        const f=lista[indice];
        if(!f){vazio(carregando?'Carregando imagem…':erro?'Não foi possível carregar a imagem':lista.length?'Imagem indisponível':'Sem imagem cadastrada');return;}
        const img=document.createElement('img');img.alt=f.tipo;img.decoding='async';
        legenda.textContent=f.tipo+(lista.length>1?' • '+lista.length+' fotos':'');
        img.addEventListener('error',()=>{if(img.parentNode===card&&card.parentNode===host)mostrarImagem(indice+1);},{once:true});
        card.replaceChildren(img,legenda,expand);void atribuirImagem(img,f,()=>{},()=>{if(img.parentNode===card&&card.parentNode===host)mostrarImagem(indice+1);});
      }
      mostrarImagem(0);
    }
    const precisaReferencia=!!chave(item)&&!item.imagem_referencia?.foto_url&&!item.foto_referencia_url&&!refs.has(chave(item));
    renderPreview(precisaReferencia);
    if(precisaReferencia)void referencias().then(()=>renderPreview(false)).catch(()=>renderPreview(false,true));
    void atualizarPrivadas();
  }
  function montarExpedicao(host,item,referencia){
    if(!host)return;css();const img=host.querySelector('img');
    if(img){
      const b=document.createElement('button');b.type='button';b.className='atlas-gal-preview';b.title='Clique para ampliar e ver fotos';b.setAttribute('aria-label',b.title);img.replaceWith(b);b.append(img);const ico=document.createElement('span');ico.className='atlas-gal-expand';ico.innerHTML=ampliar;b.append(ico);b.addEventListener('click',()=>void abrir(item,{referencia,expedicao:true}));
      const id=idItem(item,{expedicao:true});if(id)void privadas(id).then(d=>{const f=d.fotos.find(x=>x.id===d.capa_id);if(!f||!b.isConnected)return;const nova=document.createElement('img');nova.alt=f.tipo;b.prepend(nova);nova.hidden=true;void atribuirImagem(nova,f,()=>{if(b.isConnected){img.remove();nova.hidden=false;}},()=>nova.remove());nova.addEventListener('error',()=>{if(!img.isConnected&&b.isConnected)b.prepend(img);nova.remove();},{once:true});}).catch(()=>{});
    }else{host.append(botao(item,{referencia,expedicao:true}));}
  }
  function criarDialog(){
    if(dialog)return dialog;css();
    dialog=document.createElement('dialog');dialog.id='atlasGaleriaDialog';dialog.setAttribute('aria-labelledby','agTitulo');
    dialog.innerHTML='<header class="ag-head"><div><h2 class="ag-title" id="agTitulo"></h2><div class="ag-sub"></div></div><button class="ag-close" type="button" aria-label="Fechar">×</button></header><div class="ag-stage"><img class="ag-image" alt="" hidden><div class="ag-empty">Carregando imagens…</div></div><div class="ag-bar"><span class="ag-caption"></span><div class="ag-tools"><button type="button" data-ag="prev" aria-label="Foto anterior">‹</button><span class="ag-index"></span><button type="button" data-ag="next" aria-label="Próxima foto">›</button><button type="button" data-ag="minus" aria-label="Reduzir zoom">−</button><button type="button" data-ag="plus" aria-label="Aumentar zoom">+</button><button type="button" data-ag="reset" aria-label="Restaurar zoom">1:1</button></div></div><div class="ag-thumbs"></div><div class="ag-note">Toque ou clique na imagem para ampliar. Use as setas ou deslize para navegar.</div><div class="ag-manage" hidden><div class="ag-actions"><button type="button" data-ag="capa">Definir como foto de capa</button><button type="button" data-ag="referencia">Usar imagem de referência</button></div><div class="ag-upload-fields"><label>Tipo de foto<select class="ag-tipo"></select></label><label>Descrição (opcional)<input class="ag-descricao" maxlength="500" placeholder="Ex.: detalhe da placa"></label></div><div class="ag-actions"><button type="button" class="ag-primary" data-ag="adicionar">Adicionar fotos</button><button type="button" data-ag="camera">Tirar foto</button><input class="ag-arquivos" type="file" accept="image/*" multiple hidden><input class="ag-camera" type="file" accept="image/*" capture="environment" hidden></div></div><div class="ag-feedback ag-note" role="status" hidden></div>';
    document.body.append(dialog);
    const q=s=>dialog.querySelector(s);
    for(const [v,t] of Object.entries(tipos)){const o=document.createElement('option');o.value=v;o.textContent=t;q('.ag-tipo').append(o);}
    q('.ag-close').onclick=()=>{if(!estado?.ocupado)dialog.close();};
    dialog.addEventListener('cancel',e=>{if(estado?.ocupado)e.preventDefault();});
    q('[data-ag=capa]').onclick=()=>void alterarCapa(estado?.lista[estado.indice]?.id);
    q('[data-ag=referencia]').onclick=()=>void alterarCapa(null);
    q('[data-ag=adicionar]').onclick=()=>q('.ag-arquivos').click();
    q('[data-ag=camera]').onclick=()=>q('.ag-camera').click();
    for(const input of [q('.ag-arquivos'),q('.ag-camera')])input.onchange=()=>{const files=[...input.files];input.value='';if(files.length)void enviarFotos(files);};
    dialog.addEventListener('close',()=>{serial++;estado=null;cancelarImagem(q('.ag-image'));q('.ag-thumbs').replaceChildren();});
    dialog.addEventListener('click',e=>{if(e.target===dialog&&!estado?.ocupado){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
    q('[data-ag=prev]').onclick=()=>mudar(-1);q('[data-ag=next]').onclick=()=>mudar(1);
    q('[data-ag=plus]').onclick=()=>zoom(estado?.zoom+0.5);q('[data-ag=minus]').onclick=()=>zoom(estado?.zoom-0.5);q('[data-ag=reset]').onclick=()=>zoom(1);
    const img=q('.ag-image');img.onclick=()=>zoom(estado?.zoom>1?1:2);
    img.onload=()=>{if(estado)zoom(estado.zoom);};
    img.onerror=()=>{img.hidden=true;q('.ag-empty').hidden=false;q('.ag-empty').textContent='Imagem indisponível.';};
    dialog.addEventListener('keydown',e=>{if(!['INPUT','SELECT','TEXTAREA','BUTTON'].includes(e.target?.tagName)&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();mudar(e.key==='ArrowLeft'?-1:1);}});
    const stage=q('.ag-stage');let toque=null;
    stage.addEventListener('touchstart',e=>{toque=estado?.zoom===1&&e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY}:null;},{passive:true});
    stage.addEventListener('touchend',e=>{if(!toque||!e.changedTouches.length)return;const x=e.changedTouches[0].clientX-toque.x,y=e.changedTouches[0].clientY-toque.y;toque=null;if(Math.abs(x)>55&&Math.abs(x)>Math.abs(y)*1.5)mudar(x<0?1:-1);},{passive:true});
    return dialog;
  }
  function zoom(n){
    if(!estado)return;estado.zoom=Math.min(4,Math.max(1,Number(n)||1));const d=dialog,stage=d.querySelector('.ag-stage'),img=d.querySelector('.ag-image');
    stage.classList.toggle('ag-zoom',estado.zoom>1);
    if(estado.zoom>1&&img.naturalWidth){const ajuste=Math.min(stage.clientWidth/img.naturalWidth,stage.clientHeight/img.naturalHeight,1);img.style.width=Math.round(img.naturalWidth*ajuste*estado.zoom)+'px';img.style.height='auto';}
    else{img.style.width='';img.style.height='';stage.scrollLeft=0;stage.scrollTop=0;}
    d.querySelector('[data-ag=minus]').disabled=estado.zoom<=1||!estado.lista.length;d.querySelector('[data-ag=plus]').disabled=estado.zoom>=4||!estado.lista.length;d.querySelector('[data-ag=reset]').disabled=estado.zoom===1||!estado.lista.length;
  }
  function mudar(delta){if(!estado||estado.ocupado)return;const n=estado.indice+delta;if(n<0||n>=estado.lista.length)return;estado.indice=n;render();}
  function render(){
    if(!estado||!dialog)return;const q=s=>dialog.querySelector(s),{lista,indice,carregando,erro}=estado,f=lista[indice],img=q('.ag-image'),vazio=q('.ag-empty');
    estado.zoom=1;zoom(1);
    img.hidden=!f;vazio.hidden=!!f;vazio.textContent=carregando?'Carregando imagens…':erro?'Não foi possível consultar as referências.':'Nenhuma imagem cadastrada.';
    const fonte=chaveFoto(f);if(f){img.alt=f.tipo+' — '+estado.nome;if(img.dataset.agFonte!==fonte){img.dataset.agFonte=fonte;img.hidden=true;vazio.hidden=false;vazio.textContent='Carregando imagem…';void atribuirImagem(img,f,()=>{img.hidden=false;vazio.hidden=true;},()=>{img.hidden=true;vazio.hidden=false;vazio.textContent='Foto indisponível. Tente abrir novamente.';});}}else cancelarImagem(img);
    q('.ag-caption').textContent=f?(f.tipo+(f.id&&f.id===estado.dados?.capa_id?' • ★ Capa':'')+(f.descricao?' — '+f.descricao:'')):'Galeria de imagens';q('.ag-index').textContent=lista.length?(indice+1)+' / '+lista.length:'0 / 0';
    q('[data-ag=prev]').disabled=indice<=0;q('[data-ag=next]').disabled=indice>=lista.length-1;
    const thumbs=q('.ag-thumbs');thumbs.replaceChildren();lista.forEach((f,i)=>{const b=document.createElement('button');b.type='button';b.className='ag-thumb';b.setAttribute('aria-label',f.tipo+' '+(i+1));b.setAttribute('aria-current',String(i===indice));if(f.privada){b.classList.add('ag-thumb-private');b.textContent=(f.id===estado.dados?.capa_id?'★ ':'')+(i+1)+' · '+f.tipo;}else{const t=document.createElement('img');t.src=f.url;t.alt=f.tipo;t.loading='lazy';b.append(t);}b.onclick=()=>{if(!estado.ocupado){estado.indice=i;render();}};thumbs.append(b);});thumbs.hidden=lista.length<2;
    atualizarControles();
  }
  function feedback(t='',erro=false){const el=dialog.querySelector('.ag-feedback');el.hidden=!t;el.textContent=t;el.dataset.erro=String(erro);}
  function atualizarControles(){
    if(!estado)return;const q=s=>dialog.querySelector(s),f=estado.lista[estado.indice],habilitado=estado.editar&&estado.privadasOk;
    q('.ag-manage').hidden=!habilitado;
    for(const el of q('.ag-manage').querySelectorAll('button,input,select'))el.disabled=!!estado.ocupado;
    q('.ag-close').disabled=!!estado.ocupado;
    q('[data-ag=capa]').disabled=!!estado.ocupado||!f?.privada||f.id===estado.dados?.capa_id;
    q('[data-ag=capa]').textContent=f?.id&&f.id===estado.dados?.capa_id?'★ Foto de capa atual':'Definir como foto de capa';
    q('[data-ag=referencia]').disabled=!!estado.ocupado||!estado.dados?.capa_id;
  }
  async function recarregar(e,preferida){
    const d=await privadas(e.id);
    if(estado!==e)return;
    e.dados=d;e.privadasOk=true;e.lista=combinar(e.item,e.opts.referencia,d);
    const i=e.lista.findIndex(f=>f.id===preferida);e.indice=i>=0?i:0;e.opts.atualizarPreview?.();render();
  }
  async function alterarCapa(foto){
    const e=estado;if(!e?.editar||!e.privadasOk||e.ocupado)return;
    if(foto!==null&&!fotoValida(foto))return;
    e.ocupado=true;atualizarControles();feedback('Salvando capa…');
    try{await requisicao(e.id,'/capa',foto===null?{method:'DELETE'}:{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({foto_id:foto})});await recarregar(e,foto);if(estado===e)feedback(foto?'Foto de capa atualizada.':'Imagem de referência restaurada.');}
    catch(err){if(estado===e)feedback(err.message,true);}
    finally{if(estado===e){e.ocupado=false;atualizarControles();}}
  }
  async function enviarFotos(files){
    const e=estado;if(!e?.editar||!e.privadasOk||e.ocupado)return;
    if(files.length>20){feedback('Selecione até 20 fotos por envio.',true);return;}
    const tipo=dialog.querySelector('.ag-tipo').value,descricao=dialog.querySelector('.ag-descricao').value.trim();
    e.ocupado=true;atualizarControles();let enviados=0,ultima=null,falha=null;
    try{
      for(const file of files){feedback('Enviando foto '+(enviados+1)+' de '+files.length+'…');const imagem=await prepararArquivo(file);const form=new FormData();form.append('imagem',imagem);form.append('tipo',tipo);form.append('descricao',descricao);const r=await requisicao(e.id,'/fotos',{method:'POST',body:form});ultima=r.foto?.id;enviados++;}
    }catch(err){falha=err;}
    try{await recarregar(e,ultima);}catch(err){falha=falha||err;}
    if(estado===e){e.ocupado=false;atualizarControles();feedback(enviados+' foto(s) enviada(s).'+(falha?' '+falha.message:''),!!falha);}
  }
  async function abrir(item,opts={}){
    if(!item)return;
    const d=criarDialog(),token=++serial;
    const nome=String(item.nome_bem||item.nome||item.descricao||'Patrimônio');
    const id=idItem(item,opts);
    estado={nome,item,opts,id,editar:!!id&&opts.editar===true&&item.ativo===true,privadasOk:false,dados:null,lista:imagens(item,opts.referencia),indice:0,zoom:1,carregando:true,erro:false,ocupado:false};
    feedback();d.querySelector('.ag-descricao').value='';d.querySelector('.ag-tipo').value='FOTO_REAL';
    d.querySelector('#agTitulo').textContent=nome;
    d.querySelector('.ag-sub').textContent=[item.codigo_qr||item.codigo,item.marca,item.modelo].filter(Boolean).join(' • ');
    render();if(!d.open)d.showModal();
    const [r,p]=await Promise.allSettled([chave(item)&&!item.imagem_referencia?.foto_url&&!item.foto_referencia_url?referencias():Promise.resolve(),privadas(id)]);
    if(token!==serial||!estado)return;
    estado.erro=r.status==='rejected';estado.privadasOk=p.status==='fulfilled'&&!!id;estado.dados=p.status==='fulfilled'?p.value:null;
    estado.lista=combinar(item,opts.referencia,estado.dados);estado.indice=0;estado.carregando=false;render();
    if(p.status==='rejected')feedback('Fotos individuais: '+p.reason.message,true);
  }
  global.AtlasGaleria={__loaded:true,abrir,botao,montarPatrimonio,montarExpedicao,imagens};
})(window);
