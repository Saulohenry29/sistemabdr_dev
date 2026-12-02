/* Atlas — galeria visual compartilhada. Carregamento sob demanda, sem gravação. */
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
      /* Expedição: prévia e visualizador simples, sem ferramentas de cadastro. */
      .atlas-exp-carousel{position:relative;width:100%;min-width:0;max-width:320px;align-self:center;box-sizing:border-box}
      .atlas-exp-carousel [hidden]{display:none!important}
      .atlas-exp-carousel-media{position:relative;display:grid;place-items:center;width:100%;aspect-ratio:1;max-height:320px;overflow:hidden;touch-action:pan-y;background:#f8fafc;border-radius:9px;box-sizing:border-box}
      .atlas-exp-carousel-media>img{display:block;width:100%;height:100%;min-width:0;min-height:0;object-fit:contain;user-select:none;-webkit-user-drag:none;padding:0 22px;box-sizing:border-box;cursor:zoom-in}
      .atlas-exp-carousel-empty{display:grid;place-items:center;text-align:center;color:#64748b;font-size:12px;min-width:0}
      .atlas-exp-carousel .atlas-exp-arrow{position:absolute;top:50%;transform:translateY(-50%);width:34px;height:48px;display:grid;place-items:center;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;color:#334155;cursor:pointer}
      .atlas-exp-carousel .atlas-exp-prev{left:0}.atlas-exp-carousel .atlas-exp-next{right:0}
      .atlas-exp-carousel .atlas-exp-arrow svg{width:23px;height:23px;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}
      .atlas-exp-carousel .atlas-exp-arrow:hover:not(:disabled){color:#a4161a;background:transparent}.atlas-exp-carousel .atlas-exp-arrow:disabled{opacity:.28;cursor:default}.atlas-exp-carousel .atlas-exp-arrow:focus-visible{outline:2px solid #a4161a;outline-offset:-2px}
      .atlas-exp-carousel-status{position:absolute;bottom:4px;left:0;right:0;text-align:center;font-size:11px;color:#64748b;pointer-events:none}.atlas-exp-carousel-status:empty{display:none}
      .atlas-exp-carousel .atlas-exp-expand{position:absolute;right:7px;bottom:7px;display:grid;place-items:center;width:34px;height:34px;padding:5px;border:1px solid #dce1e7;border-radius:7px;background:#fff;color:#334155;cursor:zoom-in}
      .atlas-exp-expand svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.8}
      #atlasExpFotoDialog{box-sizing:border-box;width:min(900px,calc(100vw - 24px));max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);padding:0;margin:auto;border:1px solid #e2e8f0;border-radius:14px;background:#fff;color:#172033;overflow:auto;box-shadow:0 24px 80px #0005;font-family:inherit}
      #atlasExpFotoDialog::backdrop{background:rgba(15,23,42,.76)}
      #atlasExpFotoDialog .atlas-exp-view-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;background:#76191d;color:#fff}
      #atlasExpFotoDialog .atlas-exp-view-title{font-size:15px;font-weight:750;overflow-wrap:anywhere;margin:0}
      #atlasExpFotoDialog .atlas-exp-view-close{flex:none;width:40px;height:40px;border:0;background:transparent;color:#fff;font-size:27px;cursor:pointer;line-height:1}
      #atlasExpFotoDialog .atlas-exp-carousel{max-width:none;width:100%;padding:10px}
      #atlasExpFotoDialog .atlas-exp-carousel-media{height:min(68dvh,620px);max-height:none;aspect-ratio:auto;background:#f1f5f9;touch-action:pan-y}
      #atlasExpFotoDialog .atlas-exp-carousel-media>img{padding:0 42px;cursor:default}
      #atlasExpFotoDialog .atlas-exp-arrow{width:42px;height:54px;background:transparent;border:0;box-shadow:none}
      #atlasExpFotoDialog .atlas-exp-arrow svg{width:27px;height:27px}
      #atlasExpFotoDialog .atlas-exp-view-count{padding:4px 14px 12px;text-align:center;font-size:13px;color:#475569;font-weight:650}
      @media(max-width:600px){#atlasExpFotoDialog .atlas-exp-carousel-media{height: min(68dvh,500px)}#atlasExpFotoDialog .atlas-exp-carousel-media>img{padding:0 28px}#atlasExpFotoDialog .atlas-exp-arrow{width:36px}}
      /* Galeria: filtros no topo, visualizador e ficha em duas colunas. */
      #atlasGaleriaDialog [hidden]{display:none!important}
      #atlasGaleriaDialog{box-sizing:border-box;padding:0;margin:auto;border:1px solid #e0e3e8;border-radius:16px;background:#fff;color:#172033;width:min(1100px,calc(100vw - 40px));max-width:calc(100vw - 24px);max-height:calc(100dvh - 24px);overflow:hidden;box-shadow:0 24px 80px #0005;font-family:inherit}
      #atlasGaleriaDialog[open]{display:flex;flex-direction:column}
      #atlasGaleriaDialog::backdrop{background:rgba(15,23,42,.74)}
      #atlasGaleriaDialog *{box-sizing:border-box}
      #atlasGaleriaDialog button{font:inherit;cursor:pointer}
      #atlasGaleriaDialog button:disabled{opacity:.42;cursor:default}
      #atlasGaleriaDialog button:focus-visible{outline:2px solid #a4161a;outline-offset:2px}
      #atlasGaleriaDialog .ag-icon{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
      #atlasGaleriaDialog .ag-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:15px 20px;background:#76191d;color:white;flex:none}
      #atlasGaleriaDialog .ag-head>.ag-icon{width:28px;height:28px}#atlasGaleriaDialog .ag-head>div{min-width:0;flex:1}#atlasGaleriaDialog .ag-title{font-size:22px;font-weight:850;color:#fff;margin:0;line-height:1.2}#atlasGaleriaDialog .ag-sub{font-size:13px;color:#fff;margin-top:4px;overflow-wrap:anywhere}
      #atlasGaleriaDialog .ag-close{display:grid;place-items:center;flex:none;width:36px;height:36px;border:0;border-radius:8px;background:transparent;color:white;font-size:25px;line-height:1;padding:0}#atlasGaleriaDialog .ag-close:hover{background:#ffffff22}#atlasGaleriaDialog .ag-close:focus-visible{outline-color:#fff}
      #atlasGaleriaDialog .ag-layout{display:grid;grid-template-columns:minmax(0,1.65fr) minmax(0,1fr);grid-template-rows:auto minmax(0,auto);gap:14px;padding:16px 18px 18px;min-height:0;overflow:auto;align-items:stretch;flex:1 1 auto}
      #atlasGaleriaDialog .ag-filters{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:7px;min-width:0;align-items:center}
      #atlasGaleriaDialog .ag-filter,#atlasGaleriaDialog [data-reference]{display:flex;align-items:center;justify-content:center;gap:7px;min-width:0;flex:1 0 auto;text-align:center;white-space:nowrap;padding:9px 10px;min-height:40px;border:1px solid #dce1e7;border-radius:9px;background:#f9fafb;color:#172033;font-size:13px;font-weight:700;line-height:1.2}
      #atlasGaleriaDialog .ag-filter[aria-pressed=true],#atlasGaleriaDialog [data-reference][aria-pressed=true]{background:#94191d;color:#fff;border-color:#94191d}#atlasGaleriaDialog .ag-filter span{background:#e8eaed;color:#334155;border-radius:20px;padding:3px 7px;min-width:22px;flex:none;font-size:12px}#atlasGaleriaDialog .ag-filter[aria-pressed=true] span{background:#fff;color:#94191d}
      #atlasGaleriaDialog .ag-viewer{display:flex;flex-direction:column;min-width:0;gap:8px}
      #atlasGaleriaDialog .ag-image-frame{position:relative;border-radius:10px;overflow:hidden;background:#eef2f6;height:clamp(245px,48dvh,380px);flex:none}
      #atlasGaleriaDialog .ag-stage{position:absolute;inset:0;overflow:hidden;display:grid;place-items:center;touch-action:pan-y pinch-zoom}
      #atlasGaleriaDialog .ag-image{display:block;position:absolute;inset:0;width:100%;height:100%;max-width:100%;max-height:100%;object-fit:contain;padding:0;cursor:zoom-in;user-select:none;-webkit-user-drag:none}
      #atlasGaleriaDialog .ag-stage.ag-zoom{display:block;overflow:auto;touch-action:auto}#atlasGaleriaDialog .ag-stage.ag-zoom .ag-image{position:static;max-width:none;max-height:none;padding:0;cursor:zoom-out}
      #atlasGaleriaDialog .ag-empty{font-size:13px;font-weight:650;color:#64748b;padding:18px;text-align:center}
      #atlasGaleriaDialog .ag-nav{position:absolute;top:50%;transform:translateY(-50%);z-index:2;display:grid;place-items:center;width:44px;height:48px;padding:0;border:0;border-radius:0;background:transparent;color:#172033;box-shadow:none;line-height:1;touch-action:manipulation}
      #atlasGaleriaDialog .ag-nav svg{width:28px;height:28px;display:block;fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round;filter:drop-shadow(0 0 1px #fff) drop-shadow(0 0 2px #fff);pointer-events:none}
      #atlasGaleriaDialog .ag-nav[data-ag=prev]{left:7px}#atlasGaleriaDialog .ag-nav[data-ag=next]{right:7px}#atlasGaleriaDialog .ag-nav:disabled{opacity:.25}#atlasGaleriaDialog .ag-nav:hover:not(:disabled){background:transparent;color:#94191d}
      #atlasGaleriaDialog .ag-index{position:absolute;bottom:10px;left:10px;background:#172033ce;color:white;border-radius:7px;font-size:13px;padding:5px 9px;pointer-events:none;z-index:2}
      #atlasGaleriaDialog .ag-bar{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;padding:0 2px;min-height:26px}
      #atlasGaleriaDialog .ag-caption{font-size:13px;font-weight:700;color:#334155;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #atlasGaleriaDialog .ag-tools{display:flex;align-items:center;gap:4px;flex:none}#atlasGaleriaDialog .ag-tools button{min-width:30px;height:28px;padding:0 6px;border-radius:6px;border:1px solid #dbe2ea;background:#fff;color:#334155;font-size:14px;font-weight:700}
      #atlasGaleriaDialog .ag-thumbs{position:relative;display:flex;gap:7px;min-width:0;overflow-x:auto;overflow-y:hidden;padding:2px 1px 4px;scrollbar-width:thin}
      #atlasGaleriaDialog .ag-thumb{width:clamp(90px,19%,130px);height:76px;flex:none;border:1px solid #d5dce6;border-radius:9px;background:#fff;padding:4px}#atlasGaleriaDialog .ag-thumb[aria-current=true]{border:2px solid #a4161a;padding:3px}#atlasGaleriaDialog .ag-thumb img{display:block;width:100%;height:100%;object-fit:contain;background:#f1f4f7;border-radius:5px}
      #atlasGaleriaDialog .ag-side{display:flex;flex-direction:column;min-width:0;min-height:0;gap:12px;border:1px solid #e2e5ea;border-radius:12px;padding:12px;background:#fbfcfd;box-shadow:0 2px 6px #17203308}
      #atlasGaleriaDialog .ag-details{overflow-wrap:anywhere;min-width:0;min-height:0;flex:1 1 0;overflow:auto;scrollbar-width:thin}
      #atlasGaleriaDialog .ag-detail-tabs{display:flex;gap:6px;margin-bottom:12px}#atlasGaleriaDialog .ag-detail-tabs button{display:flex;align-items:center;justify-content:center;gap:6px;flex:1;min-width:0;margin:0;padding:10px 5px;font-size:14px;font-weight:700;border:1px solid #d8dee7;border-radius:8px;background:#fff;color:#334155}#atlasGaleriaDialog .ag-detail-tabs button[aria-pressed=true]{background:#f4dede;color:#86171b;border-color:#a4161a}
      #atlasGaleriaDialog .ag-details h3{font-size:15px;margin:0 0 6px}#atlasGaleriaDialog .ag-product h3{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
      #atlasGaleriaDialog .ag-details dl{margin:0;display:grid;grid-template-columns:minmax(0,44%) minmax(0,1fr);gap:0 8px;align-items:stretch}#atlasGaleriaDialog .ag-details dt,#atlasGaleriaDialog .ag-details dd{font-size:14px;margin:0;padding:9px 2px;border-bottom:1px solid #e2e5ea;line-height:1.35;display:flex;align-items:center;min-width:0;overflow-wrap:anywhere}#atlasGaleriaDialog .ag-details dt{font-weight:700}#atlasGaleriaDialog .ag-details dd{font-weight:500}#atlasGaleriaDialog .ag-details dd[data-product-conservacao]{font-weight:700}
      #atlasGaleriaDialog .ag-actions{display:flex;gap:8px;min-width:0;flex:none}#atlasGaleriaDialog .ag-actions button{display:flex;align-items:center;justify-content:center;gap:6px;font-size:14px;font-weight:750;border:1px solid #a4161a;border-radius:9px;background:white;color:#8d171b;padding:10px 7px;line-height:1.2;min-height:44px;white-space:normal;min-width:0;flex:1}#atlasGaleriaDialog .ag-actions [data-upload],#atlasGaleriaDialog .ag-editor [data-save]{background:#94191d;color:white;border-color:#94191d}
      #atlasGaleriaDialog .ag-private{flex:none;max-height:44%;overflow:auto;padding:8px 12px;border-top:1px solid #e2e8f0;background:#fff}#atlasGaleriaDialog .ag-private:has(.ag-editor[hidden]):has(.ag-status:empty){display:none}
      #atlasGaleriaDialog .ag-editor{padding:10px;background:#f8fafc;border:1px solid #ddd;border-radius:9px}#atlasGaleriaDialog .ag-editor button{padding:8px 14px;border:1px solid #ddd;border-radius:8px}#atlasGaleriaDialog .ag-pending{display:flex;gap:6px;overflow:auto;margin:6px 0}#atlasGaleriaDialog .ag-pending img{width:64px;height:54px;object-fit:contain;background:white;border-radius:6px}
      #atlasGaleriaDialog .ag-fields{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}#atlasGaleriaDialog .ag-fields input,#atlasGaleriaDialog .ag-fields select{font:inherit;font-size:16px;padding:8px;border:1px solid #cbd5e1;border-radius:8px;background:white;color:#334155;max-width:100%}#atlasGaleriaDialog .ag-fields input{flex:1;min-width:0}#atlasGaleriaDialog .ag-status{font-size:13px;overflow-wrap:anywhere}
      @media(max-height:650px) and (min-width:761px){#atlasGaleriaDialog .ag-head{padding:11px 16px}#atlasGaleriaDialog .ag-layout{padding:12px;gap:10px}#atlasGaleriaDialog .ag-image-frame{height:clamp(200px,43dvh,300px)}#atlasGaleriaDialog .ag-thumb{height:64px}#atlasGaleriaDialog .ag-side{padding:10px;gap:8px}#atlasGaleriaDialog .ag-details dt,#atlasGaleriaDialog .ag-details dd{padding:6px 1px;font-size:13px}#atlasGaleriaDialog .ag-detail-tabs{margin-bottom:8px}}
      @media(max-width:760px){#atlasGaleriaDialog{width:calc(100vw - 16px);max-width:calc(100vw - 16px);max-height:calc(100dvh - 16px)}#atlasGaleriaDialog .ag-head{padding:11px 12px}#atlasGaleriaDialog .ag-title{font-size:18px}#atlasGaleriaDialog .ag-head>.ag-icon{width:23px;height:23px}#atlasGaleriaDialog .ag-layout{display:flex;flex-direction:column;gap:10px;padding:10px}#atlasGaleriaDialog .ag-layout>*{width:100%;flex:none}#atlasGaleriaDialog .ag-filters{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:thin;padding-bottom:3px}#atlasGaleriaDialog .ag-filter,#atlasGaleriaDialog [data-reference]{flex:none;min-height:42px;font-size:14px}#atlasGaleriaDialog .ag-image-frame{height:clamp(200px,36dvh,340px)}#atlasGaleriaDialog .ag-thumb{width:92px;height:64px}#atlasGaleriaDialog .ag-details{overflow:visible;flex:none}#atlasGaleriaDialog .ag-actions{order:-1}#atlasGaleriaDialog .ag-actions button{font-size:16px;min-height:44px}#atlasGaleriaDialog .ag-private{max-height:36dvh}#atlasGaleriaDialog .ag-detail-tabs button{font-size:16px;min-height:42px}}
      #atlasCapturaGuiada [hidden]{display:none!important}
      #atlasCapturaGuiada{box-sizing:border-box;width:min(720px,96vw);max-width:96vw;height:min(780px,94vh);height:min(780px,94dvh);max-height:94dvh;margin:auto;padding:0;border:1px solid #d9dce1;border-radius:14px;overflow:hidden;background:#171b22;color:#fff;font:inherit;box-shadow:0 20px 80px #0008}
      #atlasCapturaGuiada[open]{display:flex;flex-direction:column}#atlasCapturaGuiada::backdrop{background:#101722bb}
      #atlasCapturaGuiada *{box-sizing:border-box}#atlasCapturaGuiada header{background:#76191d;padding:12px 16px;display:grid;grid-template-columns:1fr auto;gap:7px;align-items:center;flex:none}#atlasCapturaGuiada header h2{font-size:19px;margin:0;color:#fff}#atlasCapturaGuiada header p{font-size:12px;margin:4px 0 0;overflow-wrap:anywhere;color:#fff}#atlasCapturaGuiada button,#atlasCapturaGuiada select{font:inherit;font-size:16px;border:1px solid #657080;border-radius:8px;padding:8px 10px;background:#292f39;color:#fff;cursor:pointer}#atlasCapturaGuiada button:disabled{opacity:.45;cursor:default}#atlasCapturaGuiada [data-g=close]{border:0;background:transparent;font-size:26px;padding:0 6px}#atlasCapturaGuiada .acg-progress{grid-column:1/-1;height:5px;border-radius:10px;background:#ffffff40;overflow:hidden}#atlasCapturaGuiada .acg-progress>div{height:100%;background:white;transition:width .18s}
      #atlasCapturaGuiada main{display:flex;flex-direction:column;min-height:0;flex:1;padding:10px;overflow:auto;gap:5px}#atlasCapturaGuiada .acg-camera{display:flex;flex-direction:column;flex:1;min-height:0;gap:8px}#atlasCapturaGuiada .acg-instruction{text-align:center;flex:none}#atlasCapturaGuiada .acg-instruction strong{font-size:19px}#atlasCapturaGuiada .acg-instruction p{font-size:13px;color:#d5d8dd;margin:4px 0}#atlasCapturaGuiada .acg-stage{flex:1;min-height:100px;position:relative;background:#090c10;border-radius:10px;overflow:hidden}#atlasCapturaGuiada video,#atlasCapturaGuiada [data-g=still]{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}#atlasCapturaGuiada .acg-frame{position:absolute;inset:12%;border:1px dashed #ffffff80;border-radius:10px;pointer-events:none}#atlasCapturaGuiada .acg-camera-msg{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:16px;background:#0008;font-size:14px}#atlasCapturaGuiada .acg-controls{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:14px;flex:none}#atlasCapturaGuiada [data-g=shutter]{width:66px;height:66px;border:3px solid #fff;border-radius:50%;background:transparent;padding:5px}#atlasCapturaGuiada [data-g=shutter] span{display:block;width:100%;height:100%;border-radius:50%;background:#fff}#atlasCapturaGuiada .acg-alt{display:flex;justify-content:center;gap:8px;flex-wrap:wrap}#atlasCapturaGuiada .acg-alt button{font-size:13px;padding:5px 8px}#atlasCapturaGuiada .acg-skip{display:flex;align-items:end;gap:6px;flex-wrap:wrap;padding:6px;border:1px solid #777;border-radius:8px}#atlasCapturaGuiada .acg-skip label{display:flex;flex-direction:column;gap:3px;font-size:13px;flex:1;min-width:150px}#atlasCapturaGuiada .acg-skip select{width:100%}#atlasCapturaGuiada .acg-status{font-size:13px;color:#ffdba4;text-align:center;overflow-wrap:anywhere;flex:none}
      #atlasCapturaGuiada .acg-review{overflow:auto;flex:1;min-height:0}#atlasCapturaGuiada .acg-review h3{margin:4px 0}#atlasCapturaGuiada .acg-review p{color:#ddd;font-size:13px}#atlasCapturaGuiada .acg-reviews{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}#atlasCapturaGuiada .acg-reviews button{display:flex;flex-direction:column;gap:5px;text-align:left;font-size:13px;min-height:62px}#atlasCapturaGuiada .acg-reviews img{width:100%;height:80px;object-fit:contain;background:#111;border-radius:5px}#atlasCapturaGuiada .acg-reviews small{color:#ddd;font-size:11px}
      #atlasCapturaGuiada footer{padding:8px 12px;background:#222831;flex:none}#atlasCapturaGuiada .acg-steps{display:flex;gap:5px;justify-content:center;margin-bottom:8px}#atlasCapturaGuiada .acg-steps button{min-width:0;width:30px;height:28px;padding:2px;font-size:13px}#atlasCapturaGuiada .acg-steps button[data-state=done],#atlasCapturaGuiada .acg-steps button[data-state=draft]{background:#166b42;border-color:#48ae75}#atlasCapturaGuiada .acg-steps button[data-state=skip]{background:#8d5c13;border-color:#e7b460}#atlasCapturaGuiada .acg-steps button[data-state=current]{background:#a4161a;border-color:#fff}#atlasCapturaGuiada .acg-footer{display:flex;justify-content:space-between;gap:8px}#atlasCapturaGuiada [data-g=save]{background:#a4161a;border-color:#b94747;flex:1;font-weight:700}
      @media(max-width:520px){#atlasCapturaGuiada{width:calc(100vw - 8px);max-width:calc(100vw - 8px);height:96dvh;max-height:96dvh}#atlasCapturaGuiada .acg-controls{gap:8px}#atlasCapturaGuiada .acg-instruction strong{font-size:17px}#atlasCapturaGuiada header{padding:10px}#atlasCapturaGuiada .acg-steps button{flex:1;max-width:36px}}
      #atlasGaleriaDialog .ag-cover-actions button{border:1px solid #a4161a;border-radius:7px;background:white;color:#a4161a;width:100%}
      #atlasGaleriaDialog .ag-photo h3{margin-bottom:7px}#atlasGaleriaDialog .ag-cover-actions{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:6px;margin-top:10px}#atlasGaleriaDialog .ag-cover-actions button{margin:0;padding:8px 4px;font-size:12px;line-height:1.25;white-space:normal;min-width:0}#atlasGaleriaDialog .ag-cover-actions button:only-child{grid-column:1/-1}#atlasGaleriaDialog .ag-cover-actions [data-cover]{background:#fff4d6;color:#825000;border-color:#d5b367}
      #atlasCapturaGuiada .acg-condition{display:flex;flex:1;flex-direction:column;gap:12px;justify-content:center;padding:12px;min-height:0;overflow:auto}#atlasCapturaGuiada .acg-condition h3{margin:0;text-align:center}#atlasCapturaGuiada .acg-condition p{margin:0;text-align:center;color:#d5d8dd}#atlasCapturaGuiada .acg-condition-options{display:grid;grid-template-columns:1fr 1fr;gap:10px}#atlasCapturaGuiada .acg-condition-options button{min-height:54px;font-weight:700}#atlasCapturaGuiada .acg-condition-options button[data-current=true]{border-color:#ffe3a5}#atlasCapturaGuiada .acg-skip select{min-height:38px}#atlasCapturaGuiada .acg-count{grid-column:1/-1;font-size:12px;color:#fff;margin:0}#atlasCapturaGuiada .acg-status:empty{display:none}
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
    // Somente o patrimônio aberto nos detalhes: adianta a leitura RLS
    // enquanto o usuário decide se vai ampliar a fotografia.
    let preconsulta=null;
    if(opts.patrimonioId&&global.navigator.onLine!==false){
      const inicio=Date.now();
      preconsulta={inicio,tarefa:(async()=>{const session=await sessaoGuia();const uid=session.user.id;const r=await metadadosGaleria(opts.patrimonioId,uid);return {uid,r};})().catch(()=>null)};
    }
    card.addEventListener('click',e=>{e.stopPropagation();const adiantada=preconsulta;preconsulta=null;void abrir(item,{...opts,preconsulta:adiantada,onCapa:()=>montarPatrimonio(host,item,opts)});});
    host.append(card);
    function renderPreview(carregando=false,erro=false){
      // A consulta anterior não pode substituir a foto de outro patrimônio aberto depois.
      if(card.parentNode!==host||card.querySelector('img[alt="Foto real — capa"]'))return;
      const lista=imagens(item);card.replaceChildren();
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
        card.replaceChildren(img,legenda,expand);img.src=f.url;
      }
      mostrarImagem(0);
    }
    const precisaReferencia=!!chave(item)&&!item.imagem_referencia?.foto_url&&!item.foto_referencia_url&&!refs.has(chave(item));
    renderPreview(precisaReferencia);
    let capaExibida=null;
    function exibirCapa(foto,src,definida=true){
      if(card.parentNode!==host)return;
      const img=document.createElement('img');img.alt='Foto real — capa';img.decoding='async';
      const legenda=document.createElement('span');legenda.className='atlas-gal-pat-caption';legenda.textContent=definida?'Foto real — capa':'Foto real';
      const expand=document.createElement('span');expand.className='atlas-gal-expand';expand.innerHTML=ampliar;
      img.onerror=()=>{if(img.parentNode===card){capaExibida=null;card.replaceChildren();renderPreview(false);}};
      capaExibida=foto;card.replaceChildren(img,legenda,expand);img.src=src;
    }
    if(opts.patrimonioId) void (async()=>{
      const consultaDoCartao=preconsulta;
      const session=await sessaoGuia(),uid=session.user.id,id=String(opts.patrimonioId);capaUsuario(uid);
      const pronta=capaMemoria(id,uid);if(pronta?.miniatura)exibirCapa(pronta.foto_id,pronta.miniatura);
      let row;try{
        // A pré-consulta já inclui a capa sob o mesmo RLS. Reaproveitar a
        // resposta, sem uma segunda ida ao Supabase para o mesmo patrimônio.
        const pre=consultaDoCartao;
        const adiantada=pre&&Date.now()-pre.inicio<5000?await pre.tarefa:null;
        if(adiantada?.uid===uid&&Date.now()-pre.inicio<5000){
          const r=adiantada.r;row=r.capa_id?{foto_id:r.capa_id,miniatura:r.capa_mini||(pronta?.foto_id===r.capa_id?pronta.miniatura:null)}:null;
        }else{await consultarCapas([id],uid,true);row=capaMemoria(id,uid);}
      }catch(_){
        if(capaExibida){capaExibida=null;card.replaceChildren();renderPreview(false);}
        const r=await api(id,'fotos',{expectedUser:uid});row=r.capa_id?{foto_id:r.capa_id}:null;
      }
      if(card.parentNode!==host||capaUid!==uid)return;
      if(!row?.foto_id){
        if(capaExibida){capaExibida=null;card.replaceChildren();renderPreview(false);}
        // Patrimônio sem referência: a primeira foto real também serve de prévia,
        // mesmo antes de o funcionário escolher uma capa explícita.
        if(!imagens(item).length){
          const pre=consultaDoCartao&&Date.now()-consultaDoCartao.inicio<5000?await consultaDoCartao.tarefa:null;
          const r=pre?.uid===uid?pre.r:await metadadosGaleria(id,uid);
          const f=(r.fotos||[]).find(x=>x.tipo==='FOTO_REAL')||r.fotos?.[0];
          if(f&&card.parentNode===host&&capaUid===uid){
            const mini=miniFotoValida(f.miniatura)?f.miniatura:await gerarMiniatura(await fotoBlob(id,f.id,uid),240,49152);
            if(card.parentNode===host&&capaUid===uid&&!imagens(item).length)exibirCapa(f.id,mini,false);
          }
        }return;
      }
      if(row.miniatura){if(capaExibida!==row.foto_id||card.querySelector('img')?.src!==row.miniatura)exibirCapa(row.foto_id,row.miniatura);return;}
      if(capaExibida&&capaExibida!==row.foto_id){capaExibida=null;card.replaceChildren();renderPreview(false);}
      const blob=await fotoBlob(id,row.foto_id,uid);if(card.parentNode!==host||capaUid!==uid)return;
      const mini=await gerarMiniatura(blob);if(card.parentNode!==host||capaUid!==uid)return;
      exibirCapa(row.foto_id,mini);
      // Migração gradual das capas antigas, somente se o usuário puder editar.
      if(opts.editar)void persistirMiniatura(id,row.foto_id,mini,uid).catch(()=>{});
    })().catch(()=>{});
    if(precisaReferencia)void referencias().then(()=>renderPreview(false)).catch(()=>renderPreview(false,true));
  }
  // Expedição consulta fotos pelo vínculo patrimonial explícito, nunca pelo
  // ID de um produto de estoque sem vínculo. A edição continua no Patrimônio.
  function idPatrimonioExpedicao(item){
    const valor=item?.patrimonio_id??(item?.origem_tabela==='patrimonio'?item?.id:null);
    if(typeof valor==='number'&&!Number.isSafeInteger(valor))return null;
    const id=String(valor??'');
    return /^[1-9][0-9]{0,18}$/.test(id)&&BigInt(id)<=9223372036854775807n?id:null;
  }
  // Catálogo da Expedição: uma consulta de capas por página, sob o mesmo RLS
  // do Patrimônio. Não altera o catálogo, as quantidades nem o cache offline.
  const capasCartoesExp=new WeakMap();
  let catalogoExpGrid=null,catalogoExpVersao=0,catalogoExpTimer=0;
  function restaurarCartaoExp(foto){
    const registro=capasCartoesExp.get(foto);
    if(!registro)return;
    if(registro.img.parentNode===foto){
      if(registro.original)registro.img.replaceWith(registro.original);
      else registro.img.remove();
    }
    capasCartoesExp.delete(foto);
  }
  function restaurarCatalogoExpedicao(){
    catalogoExpVersao++;clearTimeout(catalogoExpTimer);
    if(catalogoExpGrid){catalogoExpGrid.inert=false;catalogoExpGrid.removeAttribute('aria-busy');}
    for(const img of catalogoExpGrid?.querySelectorAll('img[data-atlas-capa-catalogo]')||[]){
      const foto=img.closest('.produto-foto');if(foto)restaurarCartaoExp(foto);
    }
  }
  function pintarCartaoExp(foto,src,id){
    if(!src||!miniValida(src)){restaurarCartaoExp(foto);return;}
    const anterior=capasCartoesExp.get(foto);
    if(anterior?.img.parentNode===foto&&anterior.id===id&&anterior.img.getAttribute('src')===src)return;
    restaurarCartaoExp(foto);
    const original=Array.from(foto.children).find(n=>n.matches('img,.placeholder'))||null;
    const img=document.createElement('img');img.alt='Foto do patrimônio';img.decoding='async';img.dataset.atlasCapaCatalogo=id;
    capasCartoesExp.set(foto,{original,img,id});
    img.onerror=()=>{if(capasCartoesExp.get(foto)?.img===img)restaurarCartaoExp(foto);};
    if(original)original.replaceWith(img);else foto.prepend(img);
    img.src=src;
  }
  async function consultarPreviasCatalogoExp(cartoes,uid){
    // Sem N+1: metadados leves em lote e uma miniatura por patrimônio.
    const escolhidas=new Map(),semCapa=[];
    for(const c of cartoes){const capa=capaMemoria(c.id,uid);if(capa?.foto_id)escolhidas.set(c.id,capa.foto_id);else semCapa.push(c.id);}
    const ids=[...new Set(semCapa)],primeiras=new Map();
    for(let i=0;i<ids.length;i+=30){const lote=ids.slice(i,i+30);
      for(let offset=0;;offset+=500){
        const {data,error}=await banco().from('atlas_patrimonio_fotos').select('id,patrimonio_id,tipo,created_at').in('patrimonio_id',lote).order('created_at',{ascending:true}).order('id',{ascending:true}).range(offset,offset+499);
        if(error)throw error;
        for(const f of data||[]){const id=String(f.patrimonio_id),anterior=primeiras.get(id);if(!anterior||(anterior.tipo!=='FOTO_REAL'&&f.tipo==='FOTO_REAL'))primeiras.set(id,f);}
        if((data||[]).length<500)break;
      }
    }
    for(const [id,f] of primeiras)escolhidas.set(id,f.id);
    const resultado=new Map(),fotos=[...new Set(escolhidas.values())];
    for(let i=0;i<fotos.length;i+=30){
      const {data,error}=await banco().from('atlas_patrimonio_fotos').select('id,patrimonio_id,miniatura').in('id',fotos.slice(i,i+30));if(error)throw error;
      for(const f of data||[]){const id=String(f.patrimonio_id);if(escolhidas.get(id)===f.id)resultado.set(id,f);}
    }
    await sessaoGuia(uid);return resultado;
  }
  // O catálogo passa os itens da página antes de inserir os cartões no DOM.
  // Nenhuma miniatura privada é anexada ao item ou ao cache offline.
  async function prepararCapasCatalogoExp(pagina,referencia,valido,forcar){
    const cartoes=pagina.map(item=>({item,id:idPatrimonioExpedicao(item)})).filter(c=>c.id);
    if(!cartoes.length)return new Map();
    const sess=await sessaoGuia(),uid=sess.user.id;capaUsuario(uid);
    const epoch=capaEpoch;
    const autorizado=()=>valido()&&uid===capaUid&&epoch===capaEpoch&&global.navigator.onLine!==false;
    if(!autorizado())return new Map();
    await consultarCapas(cartoes.map(c=>c.id),uid,forcar);
    if(!autorizado())return new Map();
    const resultado=new Map(),faltantes=[];
    for(const c of cartoes){
      const capa=capaMemoria(c.id,uid);
      if(capa?.miniatura)resultado.set(c.id,capa.miniatura);
      else if(capa?.foto_id||!referencia(c.item))faltantes.push(c);
    }
    if(faltantes.length){
      // A capa pronta não depende de consultar a tabela de fotos novamente.
      try{
        const previas=await consultarPreviasCatalogoExp(faltantes,uid);
        if(!autorizado())return new Map();
        const legadas=new Map();
        for(const c of faltantes){const f=previas.get(c.id);if(!f)continue;
          if(miniFotoValida(f.miniatura))resultado.set(c.id,f.miniatura);
          else legadas.set(c.id,f);
        }
        // Fotos legadas sem miniatura: limite de dois downloads concorrentes.
        // O catálogo não espera indefinidamente o servidor de originais.
        const fila=[...legadas],extras=new Map();let pos=0,encerrado=false;
        async function worker(){while(!encerrado&&pos<fila.length&&autorizado()){
          const [id,f]=fila[pos++];try{const mini=await gerarMiniatura(await fotoBlob(id,f.id,uid),240,49152);if(!encerrado&&autorizado())extras.set(id,mini);}catch(_){}
        }}
        if(fila.length){let timer;try{await Promise.race([Promise.all(Array.from({length:Math.min(2,fila.length)},worker)),new Promise(ok=>{timer=setTimeout(ok,1200);})]);}finally{encerrado=true;clearTimeout(timer);}for(const [id,mini] of extras)resultado.set(id,mini);}
      }catch(_){/* preserva as capas prontas e as referências */}
    }
    await sessaoGuia(uid);
    return autorizado()?resultado:new Map();
  }
  async function renderizarCatalogoExpedicao(grid,pagina,html,referencia,online=true,forcar=false){
    if(!grid)return;
    catalogoExpGrid=grid;
    const versao=++catalogoExpVersao;
    const valido=()=>grid===catalogoExpGrid&&grid.isConnected&&versao===catalogoExpVersao;
    const inserir=(capas)=>{
      if(!valido())return;
      // O template é inerte: as imagens de referência não aparecem primeiro
      // nem iniciam download só para serem substituídas logo depois.
      const template=document.createElement('template');template.innerHTML=html();
      const itens=new Map(pagina.map(i=>[`${i.origem_tabela}:${i.id}`,i]));
      for(const card of template.content.querySelectorAll('.produto-card')){
        const acao=card.querySelector('.btn-card-action[data-origem][data-id]'),foto=card.querySelector('.produto-foto');
        if(!acao||!foto)continue;
        const id=idPatrimonioExpedicao(itens.get(`${acao.dataset.origem}:${acao.dataset.id}`));
        const mini=capas.get(id);if(mini)pintarCartaoExp(foto,mini,id);
      }
      grid.replaceChildren(template.content);
    };
    if(!online||global.navigator.onLine===false||!pagina.some(idPatrimonioExpedicao)){
      try{inserir(new Map());}finally{if(valido()){grid.inert=false;grid.removeAttribute('aria-busy');}}return;
    }
    grid.inert=true;grid.setAttribute('aria-busy','true');
    let capas=new Map();
    try{capas=await prepararCapasCatalogoExp(pagina,referencia,valido,forcar);}catch(_){/* referência permanece disponível */}
    try{inserir(capas);}finally{if(valido()){grid.inert=false;grid.removeAttribute('aria-busy');}}
  }
  function iniciarCapasCatalogoExp(){
    if(!document.getElementById('catalogoGrid'))return;
    // Revalida a página visível quando o usuário retorna à Expedição.
    // Não observa o DOM: a renderização agora é a única entrada do catálogo.
    const atualizar=()=>{clearTimeout(catalogoExpTimer);catalogoExpTimer=setTimeout(()=>{if(!document.hidden)global.renderizarCatalogo?.(true);},60);};
    global.addEventListener('atlas:ativar',atualizar);
    global.addEventListener('focus',atualizar);
    global.addEventListener('offline',restaurarCatalogoExpedicao);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)atualizar();});
  }
  // Visualizador simples, somente consulta, aberto ao clicar na foto da Expedição.
  // Não grava fotos nem usa o ID de estoque como ID patrimonial.
  const carrosseisExpedicao=new WeakMap();
  let visualizadorExpedicao=null;
  function restaurarCapasExpedicao(){
    restaurarCatalogoExpedicao();
    for(const el of document.querySelectorAll('.atlas-exp-carousel'))carrosseisExpedicao.get(el)?.restaurar();
  }
  function montarExpedicao(host,item,referencia){
    if(!host||!item)return;css();
    const conteudo=host.closest('#modalConteudo');
    // O cadastro permanece no Patrimônio; o restante do modal não é alterado.
    conteudo?.querySelectorAll('.atlas-ref-box').forEach(el=>el.remove());
    const anterior=host.querySelector('.atlas-exp-carousel');
    if(anterior){const anteriorEstado=carrosseisExpedicao.get(anterior);if(anteriorEstado){anteriorEstado.encerrar();host.replaceChildren(...anteriorEstado.fallback.map(n=>n.cloneNode(true)));}else anterior.remove();}
    const fotoAnterior=host.querySelector('img');
    const fallback=Array.from(host.childNodes).map(n=>n.cloneNode(true));
    const listaRef=imagens(item,referencia);
    if(fotoAnterior?.getAttribute('src')&&!listaRef.some(f=>f.url===fotoAnterior.src)){
      const src=url(fotoAnterior.getAttribute('src'));
      if(src)listaRef.unshift({url:src,tipo:'Imagem de referência'});
    }
    const id=idPatrimonioExpedicao(item);
    const el=document.createElement('div');el.className='atlas-exp-carousel';el.setAttribute('aria-label','Imagens do item');
    const area=document.createElement('div');area.className='atlas-exp-carousel-media';
    const img=document.createElement('img');img.decoding='async';img.draggable=false;img.alt='';
    const vazio=document.createElement('div');vazio.className='atlas-exp-carousel-empty';
    vazio.append(...fallback.filter(n=>!(n.nodeType===1&&n.matches('img, .atlas-exp-carousel'))));
    if(!vazio.textContent.trim()&&!vazio.children.length)vazio.textContent='Sem imagem cadastrada';
    const aviso=document.createElement('span');aviso.className='atlas-exp-carousel-status';aviso.setAttribute('aria-live','polite');
    const botaoSeta=(dir)=>{const b=document.createElement('button');b.type='button';b.className='atlas-exp-arrow '+(dir<0?'atlas-exp-prev':'atlas-exp-next');b.setAttribute('aria-label',dir<0?'Foto anterior':'Próxima foto');b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="'+(dir<0?'M15 4 7 12 15 20':'M9 4 17 12 9 20')+'"/></svg>';b.addEventListener('click',e=>{e.stopPropagation();mudar(dir);});return b;};
    const prev=botaoSeta(-1),next=botaoSeta(1);
    const expandir=document.createElement('button');expandir.type='button';expandir.className='atlas-exp-expand';expandir.setAttribute('aria-label','Ampliar imagem');expandir.title='Ampliar imagem';expandir.innerHTML=ampliar;
    area.append(img,vazio,prev,next,aviso,expandir);el.append(area);host.replaceChildren(el);
    const modal=host.closest('#modalDetalhe');
    let lista=listaRef.slice(),indice=0,uid=null,encerrado=false,geracao=0,objectUrl='',toque=null,viewer=null,contador=null,placeholder=null;
    function ativo(){return !encerrado&&el.isConnected&&host.contains(el)&&(!modal||modal.classList.contains('ativo'));}
    function liberarOriginal(){if(objectUrl){img.removeAttribute('src');URL.revokeObjectURL(objectUrl);objectUrl='';}}
    function mostrar(src,tipo){img.hidden=!src;vazio.hidden=!!src;if(src){img.alt=tipo||'Fotografia';img.src=src;}else img.removeAttribute('src');}
    function controles(){const aberto=!!viewer?.open;prev.hidden=next.hidden=!aberto||lista.length<2;prev.disabled=indice<=0;next.disabled=indice>=lista.length-1;expandir.hidden=aberto||!lista.length;if(contador)contador.textContent=lista.length?`${indice+1} / ${lista.length}`:'';}
    function fecharVisualizador(){
      const d=viewer;if(!d)return;viewer=null;contador=null;toque=null;
      if(visualizadorExpedicao?.dialog===d)visualizadorExpedicao=null;
      if(d.open)d.close();placeholder?.remove();placeholder=null;
      if(el.isConnected)el.append(area);d.remove();controles();
      if(ativo())expandir.focus({preventScroll:true});
    }
    function abrirVisualizador(){
      if(!ativo()||!lista.length||viewer)return;
      visualizadorExpedicao?.fechar();
      const d=document.createElement('dialog');d.id='atlasExpFotoDialog';d.setAttribute('aria-labelledby','atlasExpFotoTitulo');
      const head=document.createElement('header');head.className='atlas-exp-view-head';
      const titulo=document.createElement('h2');titulo.id='atlasExpFotoTitulo';titulo.className='atlas-exp-view-title';titulo.textContent=[item.codigo||item.codigo_qr,item.nome||item.nome_bem||item.descricao].filter(Boolean).join(' • ')||'Imagem do item';
      const fechar=document.createElement('button');fechar.type='button';fechar.className='atlas-exp-view-close';fechar.setAttribute('aria-label','Fechar imagem');fechar.textContent='×';fechar.onclick=fecharVisualizador;head.append(titulo,fechar);
      const corpo=document.createElement('div');corpo.className='atlas-exp-carousel';
      placeholder=document.createElement('div');placeholder.style.aspectRatio='1';placeholder.style.maxHeight='320px';placeholder.setAttribute('aria-hidden','true');el.append(placeholder);
      corpo.append(area);contador=document.createElement('div');contador.className='atlas-exp-view-count';contador.setAttribute('aria-live','polite');d.append(head,corpo,contador);document.body.append(d);viewer=d;
      d.addEventListener('cancel',e=>{e.preventDefault();fecharVisualizador();});d.addEventListener('close',()=>{if(viewer===d)fecharVisualizador();});
      d.addEventListener('click',e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)fecharVisualizador();}});
      d.addEventListener('keydown',navegarTeclado);
      try{d.showModal();visualizadorExpedicao={dialog:d,fechar:fecharVisualizador};render();fechar.focus();}catch(_){fecharVisualizador();}
    }
    expandir.onclick=e=>{e.stopPropagation();abrirVisualizador();};img.onclick=e=>{if(!viewer){e.stopPropagation();abrirVisualizador();}};
    function render(){
      const token=++geracao;liberarOriginal();aviso.textContent='';
      const f=lista[indice];controles();
      mostrar(f?.mini||f?.url||'',f?.tipo);
      if(!f?.id||!uid||!ativo()||(f.mini&&!viewer?.open))return;
      const dono=uid;
      // Mostra a miniatura imediatamente e melhora a resolução só da foto selecionada.
      if(!f.mini)aviso.textContent='Carregando foto…';
      void (async()=>{try{
        const blob=await fotoBlob(id,f.id,dono);
        await sessaoGuia(dono);
        if(!ativo()||token!==geracao||uid!==dono||capaUid!==dono)return;
        objectUrl=URL.createObjectURL(blob);mostrar(objectUrl,f.tipo);aviso.textContent='';
      }catch(_){if(ativo()&&token===geracao&&!f.mini)aviso.textContent='Foto indisponível';}})();
    }
    function mudar(delta){if(!ativo())return;const n=indice+delta;if(n<0||n>=lista.length)return;indice=n;render();}
    function restaurar(){fecharVisualizador();uid=null;lista=listaRef.slice();indice=0;render();}
    let observer=null;
    function encerrar(){encerrado=true;fecharVisualizador();geracao++;uid=null;liberarOriginal();img.removeAttribute('src');observer?.disconnect();carrosseisExpedicao.delete(el);}
    carrosseisExpedicao.set(el,{restaurar,encerrar,fallback});
    // O fechamento da Expedição apenas retira a classe ativo; revogar os blobs também nesse caso.
    if(typeof MutationObserver!=='undefined'&&modal){observer=new MutationObserver(()=>{if(!ativo())encerrar();});observer.observe(modal,{attributes:true,attributeFilter:['class'],childList:true,subtree:true});}
    function navegarTeclado(e){if(viewer?.open&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();e.stopPropagation();mudar(e.key==='ArrowLeft'?-1:1);}}
    area.addEventListener('touchstart',e=>{toque=e.touches.length===1?{id:e.touches[0].identifier,x:e.touches[0].clientX,y:e.touches[0].clientY}:null;},{passive:true});
    area.addEventListener('touchcancel',()=>{toque=null;},{passive:true});
    area.addEventListener('touchend',e=>{const t0=toque;toque=null;if(!viewer?.open||!t0||e.touches.length)return;const t=Array.from(e.changedTouches).find(t=>t.identifier===t0.id);if(!t)return;const x=t.clientX-t0.x,y=t.clientY-t0.y;if(Math.abs(x)>45&&Math.abs(x)>Math.abs(y)*1.5){if(e.cancelable)e.preventDefault();mudar(x<0?1:-1);}},{passive:false});
    render();
    if(!id||global.navigator.onLine===false)return;
    void (async()=>{try{
      const session=await sessaoGuia(),dono=session.user.id;capaUsuario(dono);const epoch=capaEpoch;
      const pronta=capaMemoria(id,dono);
      if(ativo()&&pronta?.miniatura){uid=dono;lista=[{id:pronta.foto_id,tipo:'Capa do patrimônio',mini:pronta.miniatura},...listaRef];indice=0;render();}
      const r=await metadadosGaleria(id,dono);
      await sessaoGuia(dono);
      if(!ativo()||capaUid!==dono||epoch!==capaEpoch)return;
      const reais=(r.fotos||[]).map(f=>({id:f.id,tipo:(tipos[f.tipo]||f.tipo||'Foto real')+(f.descricao?' — '+descricaoVisivel(f.descricao):''),mini:miniFotoValida(f.miniatura)?f.miniatura:(f.id===r.capa_id&&miniValida(r.capa_mini)?r.capa_mini:'')}));
      const selecionada=lista[indice]?.url;
      lista=[...listaRef,...reais];if(!r.capa_id&&!listaRef.length){const posReal=(r.fotos||[]).findIndex(f=>f.tipo==='FOTO_REAL');if(posReal>0)lista.unshift(lista.splice(posReal,1)[0]);}const posCapa=lista.findIndex(f=>f.id&&f.id===r.capa_id);
      if(posCapa>0)lista.unshift(lista.splice(posCapa,1)[0]);
      uid=dono;indice=posCapa>=0?0:Math.max(0,lista.findIndex(f=>f.url&&f.url===selecionada));render();
    }catch(_){if(ativo()){uid=null;lista=listaRef.slice();indice=0;render();}}})();
  }
  function galIcon(k){
    const paths={ALL:'<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 3-3 6 6"/>',FOTO_REAL:'<path d="M4 7h4l2-3h4l2 3h4a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Z"/><circle cx="12" cy="13" r="4"/>',ETIQUETA:'<path d="M3 4h9l9 9-8 8-10-10Z"/><circle cx="8" cy="8" r="1"/>',NUMERO_SERIE:'<path d="M5 5v14M9 5v14M12 5v14M16 5v14M19 5v14"/>',AVARIAS:'<path d="M12 3 2 21h20Z M12 9v5m0 3v.1"/>',OUTROS:'<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',CONSERVACAO:'<path d="m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6Z"/>',DIMENSOES:'<path d="m3 16 13-13 5 5L8 21Z M13 6l2 2m-6 2 2 2m-6 2 2 2"/>',PRODUTO:'<rect x="5" y="4" width="14" height="18" rx="2"/><rect x="9" y="2" width="6" height="4" rx="1"/>',UPLOAD:'<rect x="3" y="3" width="16" height="16" rx="2"/><path d="m3 15 5-5 4 4 3-3m3 3v8m-4-4h8"/><circle cx="8" cy="7" r="1"/>'};
    return '<svg class="ag-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">'+(paths[k]||paths.ALL)+'</svg>';
  }
  function criarDialog(){
    if(dialog)return dialog;css();
    dialog=document.createElement('dialog');dialog.id='atlasGaleriaDialog';dialog.setAttribute('aria-labelledby','agTitulo');
    dialog.innerHTML='<header class="ag-head"><div><h2 class="ag-title" id="agTitulo"></h2><div class="ag-sub"></div></div><button class="ag-close" type="button" aria-label="Fechar">×</button></header><div class="ag-stage"><img class="ag-image" alt="" hidden><div class="ag-empty">Carregando imagens…</div></div><div class="ag-bar"><span class="ag-caption"></span><div class="ag-tools"><button type="button" data-ag="prev" aria-label="Foto anterior">‹</button><span class="ag-index"></span><button type="button" data-ag="next" aria-label="Próxima foto">›</button><button type="button" data-ag="minus" aria-label="Reduzir zoom">−</button><button type="button" data-ag="plus" aria-label="Aumentar zoom">+</button><button type="button" data-ag="reset" aria-label="Restaurar zoom">1:1</button></div></div><div class="ag-thumbs"></div><div class="ag-note">Toque ou clique na imagem para ampliar. Use as setas ou deslize para navegar.</div>';
    dialog.querySelector('.ag-head').insertAdjacentHTML('afterbegin',galIcon('ALL'));
    const layout=document.createElement('div');layout.className='ag-layout';
    const filters=document.createElement('nav');filters.className='ag-filters';filters.setAttribute('aria-label','Categorias de fotos');
    const viewer=document.createElement('div');viewer.className='ag-viewer';
    const frame=document.createElement('div');frame.className='ag-image-frame';frame.append(dialog.querySelector('.ag-stage'));
    for(const k of ['prev','next']){const btn=dialog.querySelector('[data-ag='+k+']');btn.classList.add('ag-nav');btn.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${k==='prev'?'M15 4L7 12l8 8':'M9 4l8 8-8 8'}"/></svg>`;frame.append(btn);}
    frame.append(dialog.querySelector('.ag-index'));
    viewer.append(frame,dialog.querySelector('.ag-bar'),dialog.querySelector('.ag-thumbs'));
    const details=document.createElement('aside');details.className='ag-details';details.innerHTML='<div class="ag-detail-tabs"><button type="button" data-tab="produto" aria-pressed="true">Patrimônio</button><button type="button" data-tab="foto" aria-pressed="false">Fotografia</button></div><section class="ag-product"><h3>Detalhes do patrimônio</h3><dl></dl></section><section class="ag-photo" hidden><h3>Detalhes da foto</h3><dl><dt>Categoria</dt><dd data-detail="tipo"></dd><dt>Descrição</dt><dd data-detail="descricao"></dd><dt>Data do registro</dt><dd data-detail="data"></dd><dt>Responsável</dt><dd data-detail="usuario"></dd></dl><div class="ag-cover-actions"><button type="button" data-cover>☆ Definir como capa</button><button type="button" data-reset>Restaurar referência</button></div></section>';
    details.querySelector('[data-tab=produto]').insertAdjacentHTML('afterbegin',galIcon('PRODUTO'));details.querySelector('[data-tab=foto]').insertAdjacentHTML('afterbegin',galIcon('FOTO_REAL'));
    const side=document.createElement('div');side.className='ag-side';side.append(details);layout.append(filters,viewer,side);dialog.querySelector('.ag-note').remove();dialog.append(layout);document.body.append(dialog);
    const q=s=>dialog.querySelector(s);
    const selecionarAba=k=>{q('.ag-product').hidden=k!=='produto';q('.ag-photo').hidden=k!=='foto';dialog.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.tab===k)));};
    dialog.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>selecionarAba(b.dataset.tab));
    const painel=document.createElement('div');painel.className='ag-private';
    painel.innerHTML=`<div class="ag-actions"><button type="button" data-reference>Imagem de referência</button><button type="button" data-camera>${galIcon('FOTO_REAL')}Tirar foto</button><button type="button" data-upload>${galIcon('UPLOAD')}Adicionar fotos</button></div><div class="ag-editor" hidden><strong>Adicionar fotos reais</strong><div class="ag-pending"></div><div class="ag-fields"><select aria-label="Categoria">${Object.entries(tipos).map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select><input type="text" maxlength="500" placeholder="Descrição opcional" aria-label="Descrição da foto"></div><button type="button" data-cancel>Cancelar</button> <button type="button" data-save>Salvar fotos</button></div><input type="file" accept="image/*" multiple hidden><input type="file" accept="image/*" capture="environment" hidden><div role="status" class="ag-status"></div>`;
    side.append(painel.querySelector('.ag-actions'));const ref=side.querySelector('[data-reference]');filters.append(ref);dialog.append(painel);const files=painel.querySelectorAll('input[type=file]');
    q('[data-upload]').onclick=()=>files[0].click();q('[data-camera]').onclick=()=>void abrirGuia();
    files.forEach(el=>el.onchange=()=>{const fs=Array.from(el.files);el.value='';if(!estado||!fs.length)return;limparSelecao(estado);estado.pendentes=fs;const host=q('.ag-pending');for(const f of fs){const u=URL.createObjectURL(f);estado.previews.push(u);const im=document.createElement('img');im.src=u;im.alt=f.name;host.append(im);}q('.ag-editor').hidden=false;});
    q('[data-cancel]').onclick=()=>limparSelecao(estado);q('[data-save]').onclick=()=>void gravar('upload');
    q('[data-cover]').onclick=()=>void gravar('cover');q('[data-reset]').onclick=()=>void gravar('reset');
    q('[data-reference]').onclick=()=>filtrar('REF');
    q('.ag-close').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{serial++;limparSelecao(estado);liberar(estado);estado=null;q('.ag-image').removeAttribute('src');q('.ag-thumbs').replaceChildren();});
    dialog.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
    q('[data-ag=prev]').onclick=()=>mudar(-1);q('[data-ag=next]').onclick=()=>mudar(1);
    q('[data-ag=plus]').onclick=()=>zoom(estado?.zoom+0.5);q('[data-ag=minus]').onclick=()=>zoom(estado?.zoom-0.5);q('[data-ag=reset]').onclick=()=>zoom(1);
    const img=q('.ag-image');img.onclick=e=>{if(e.detail!==0&&Date.now()<bloquearCliqueAte)return;zoom(estado?.zoom>1?1:2);};
    img.onload=()=>{if(estado)zoom(estado.zoom);};
    img.onerror=()=>{img.hidden=true;q('.ag-empty').hidden=false;q('.ag-empty').textContent='Imagem indisponível.';};
    dialog.addEventListener('keydown',e=>{if(!e.target.matches('input,select,textarea')&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){e.preventDefault();mudar(e.key==='ArrowLeft'?-1:1);}});
    const stage=q('.ag-stage');let toque=null,bloquearCliqueAte=0;
    stage.addEventListener('touchstart',e=>{bloquearCliqueAte=0;toque=estado?.zoom===1&&e.touches.length===1?{x:e.touches[0].clientX,y:e.touches[0].clientY,id:e.touches[0].identifier,sessao:estado}:null;},{passive:true});
    stage.addEventListener('touchmove',e=>{if(e.touches.length!==1||estado?.zoom!==1)toque=null;},{passive:true});
    stage.addEventListener('touchcancel',()=>{toque=null;},{passive:true});
    dialog.addEventListener('close',()=>{toque=null;bloquearCliqueAte=0;});
    stage.addEventListener('touchend',e=>{const inicio=toque;toque=null;if(!inicio||inicio.sessao!==estado||estado?.zoom!==1||e.touches.length)return;const t=Array.from(e.changedTouches).find(t=>t.identifier===inicio.id);if(!t)return;const x=t.clientX-inicio.x,y=t.clientY-inicio.y;if(Math.abs(x)>45&&Math.abs(x)>Math.abs(y)*1.5){bloquearCliqueAte=Date.now()+450;if(e.cancelable)e.preventDefault();mudar(x<0?1:-1);}},{passive:false});
    return dialog;
  }
  function zoom(n){
    if(!estado)return;estado.zoom=Math.min(4,Math.max(1,Number(n)||1));const d=dialog,stage=d.querySelector('.ag-stage'),img=d.querySelector('.ag-image');
    stage.classList.toggle('ag-zoom',estado.zoom>1);
    if(estado.zoom>1&&img.naturalWidth){const ajuste=Math.min(stage.clientWidth/img.naturalWidth,stage.clientHeight/img.naturalHeight,1);img.style.width=Math.round(img.naturalWidth*ajuste*estado.zoom)+'px';img.style.height='auto';}
    else{img.style.width='';img.style.height='';stage.scrollLeft=0;stage.scrollTop=0;}
    d.querySelector('[data-ag=minus]').disabled=estado.zoom<=1||!estado.lista.length;d.querySelector('[data-ag=plus]').disabled=estado.zoom>=4||!estado.lista.length;d.querySelector('[data-ag=reset]').disabled=estado.zoom===1||!estado.lista.length;
  }
  function mudar(delta){if(!estado)return;const n=estado.indice+delta;if(n<0||n>=estado.lista.length)return;estado.indice=n;render();}
  function render(){
    if(!estado||!dialog)return;const q=s=>dialog.querySelector(s),{lista,indice,carregando,erro}=estado,f=lista[indice],img=q('.ag-image'),vazio=q('.ag-empty');
    estado.zoom=1;zoom(1);
    img.hidden=!f?.url;vazio.hidden=!!f?.url;vazio.textContent=f?.id?(f.falhou?'Fotografia indisponível.':'Carregando fotografia…'):carregando?'Carregando imagens…':erro?'Não foi possível consultar as referências.':'Nenhuma imagem cadastrada.';
    if(f?.url){img.alt=f.tipo+' — '+estado.nome;if(img.getAttribute('src')!==f.url)img.src=f.url;}else img.removeAttribute('src');
    q('.ag-caption').textContent=f?.tipo||'Galeria de imagens';q('.ag-index').textContent=lista.length?(indice+1)+' / '+lista.length:'0 / 0';
    q('[data-ag=prev]').disabled=indice<=0;q('[data-ag=next]').disabled=indice>=lista.length-1;q('[data-ag=prev]').hidden=q('[data-ag=next]').hidden=lista.length<2;q('.ag-index').hidden=!lista.length;
    const thumbs=q('.ag-thumbs');thumbs.replaceChildren();lista.forEach((f,i)=>{const b=document.createElement('button');b.type='button';b.className='ag-thumb';b.setAttribute('aria-label',f.tipo+' '+(i+1));b.setAttribute('aria-current',String(i===indice));const t=document.createElement('img');if(f.mini||f.url)t.src=f.mini||f.url;t.alt=f.tipo;t.loading='lazy';if(f.id)b.dataset.fotoId=f.id;b.append(t);b.onclick=()=>{estado.indice=i;render();};thumbs.append(b);});thumbs.hidden=!lista.length;const ativo=thumbs.children[indice];if(ativo){const l=ativo.offsetLeft;const r=l+ativo.offsetWidth;if(l<thumbs.scrollLeft)thumbs.scrollLeft=l;else if(r>thumbs.scrollLeft+thumbs.clientWidth)thumbs.scrollLeft=r-thumbs.clientWidth;} atualizarPainel();if(f?.id&&!estado.provisoria)void carregarOriginal(estado,f);
  }
  const tipos={FOTO_REAL:'Foto real',CONSERVACAO:'Conservação',ETIQUETA:'Etiqueta',NUMERO_SERIE:'Número de série',DIMENSOES:'Dimensões',AVARIAS:'Avarias',OUTROS:'Outros'};
  async function requisicao(path,options={}){
    const {expectedUser,...fetchOptions}=options;
    const {data,error}=await banco().auth.getSession();
    if(expectedUser&&data?.session?.user?.id!==expectedUser)throw Error('Sessão alterada.');
    if(error||!data?.session?.access_token)throw Error('Sessão segura indisponível. Entre novamente.');
    const r=await fetch('https://arquivos.sathtech.com.br/api/patrimonios/'+path,{...fetchOptions,cache:'no-store',headers:{...fetchOptions.headers,Authorization:'Bearer '+data.session.access_token}});
    if(!r.ok){const j=await r.json().catch(()=>null);throw Error(j?.error||'Servidor de fotos indisponível ('+r.status+').');}return r;
  }
  async function api(id,suffix='fotos',options={}){return (await requisicao(encodeURIComponent(id)+'/'+suffix,options)).json();}
  // Capas pequenas no Supabase (RLS existente); originais continuam na API privada.
  const capasCache=new Map(),capasEmCurso=new Map();let capaUid=null,capaEpoch=0,capaAuthSub=null,capaBytes=0;
  const CAPA_TTL=60_000,CAPA_MAX=8*1024*1024;
  function limparCapas(){capasCache.clear();capasEmCurso.clear();capaBytes=0;capaEpoch++;}
  function capaUsuario(uid){if(capaUid!==uid){limparCapas();capaUid=uid;}
    if(!capaAuthSub){const a=banco()?.auth;if(a?.onAuthStateChange)capaAuthSub=a.onAuthStateChange((event,session)=>{const novo=session?.user?.id||null;if(novo!==capaUid||event==='SIGNED_OUT'){limparCapas();capaUid=novo;cacheUsuario(novo);restaurarCapasExpedicao();if(estado?.uid&&estado.uid!==novo){if(guia){liberarGuia(guia);guia=null;guiaDialog?.close();}dialog?.close();}for(const img of document.querySelectorAll('.atlas-gal-pat-card img[alt="Foto real — capa"]')){img.removeAttribute('src');img.hidden=true;}}}).data?.subscription;}}
  function invalidarCapa(id){capaEpoch++;capasEmCurso.clear();capaExcluir(String(id));}
  function capaExcluir(id){const v=capasCache.get(id);if(v){capaBytes-=(v.row?.miniatura?.length||0)*2;capasCache.delete(id);}}
  function miniValida(v){return typeof v==='string'&&v.length<=98304&&/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(v);}
  function capaGuardar(id,row){id=String(id);capaExcluir(id);const r=row?{foto_id:row.foto_id,miniatura:miniValida(row.miniatura)?row.miniatura:null}:null;capasCache.set(id,{row:r,at:Date.now()});capaBytes+=(r?.miniatura?.length||0)*2;while(capaBytes>CAPA_MAX||capasCache.size>180)capaExcluir(capasCache.keys().next().value);}
  function capaMemoria(id,uid){if(uid!==capaUid)return undefined;const v=capasCache.get(String(id));if(!v)return undefined;if(Date.now()-v.at>CAPA_TTL){capaExcluir(String(id));return undefined;}return v.row;}
  async function consultarCapas(ids,uid,forcar=false){
    await sessaoGuia(uid);capaUsuario(uid);const epoch=capaEpoch;
    const unicos=[...new Set(ids.map(String).filter(v=>/^[1-9][0-9]{0,18}$/.test(v)))];const esperar=[],novos=[];
    for(const id of unicos){if(capasEmCurso.has(id))esperar.push(capasEmCurso.get(id));else if(forcar||capaMemoria(id,uid)===undefined)novos.push(id);}
    for(let i=0;i<novos.length;i+=30){const lote=novos.slice(i,i+30);let tarefa;
      tarefa=(async()=>{const {data,error}=await banco().from('atlas_patrimonio_capas').select('patrimonio_id,foto_id,miniatura').in('patrimonio_id',lote);if(error)throw error;if(capaUid!==uid||epoch!==capaEpoch)return;const mapa=new Map((data||[]).map(r=>[String(r.patrimonio_id),r]));for(const id of lote)capaGuardar(id,mapa.get(id)||null);})().finally(()=>{for(const id of lote)if(capasEmCurso.get(id)===tarefa)capasEmCurso.delete(id);});
      lote.forEach(id=>capasEmCurso.set(id,tarefa));esperar.push(tarefa);
    }await Promise.all(esperar);
  }
  async function anteciparCapas(ids){if(!Array.isArray(ids)||!ids.length||global.navigator.onLine===false)return;void referencias().catch(()=>{});try{const s=await sessaoGuia();await consultarCapas(ids.slice(0,100),s.user.id);}catch(_){/* capa original continua disponível */}}
  async function gerarMiniatura(blob,maximo=320,limite=98304){const u=URL.createObjectURL(blob);try{const img=new Image();await new Promise((ok,fail)=>{img.onload=ok;img.onerror=()=>fail(Error('Não foi possível criar a miniatura.'));img.src=u;});const c=document.createElement('canvas'),ctx=c.getContext('2d');if(!ctx||!img.naturalWidth||!img.naturalHeight)throw Error('Imagem inválida.');const escala=Math.min(1,maximo/img.naturalWidth,maximo/img.naturalHeight);c.width=Math.max(1,Math.round(img.naturalWidth*escala));c.height=Math.max(1,Math.round(img.naturalHeight*escala));ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height);for(const qualidade of [.76,.62,.48]){const mini=c.toDataURL('image/jpeg',qualidade);if(miniValida(mini)&&mini.length<=limite)return mini;}throw Error('Miniatura excedeu o tamanho permitido.');}finally{URL.revokeObjectURL(u);}}
  async function persistirMiniatura(id,foto,mini,uid){if(!miniValida(mini))throw Error('Miniatura inválida.');await sessaoGuia(uid);const {data,error}=await banco().from('atlas_patrimonio_capas').update({miniatura:mini}).eq('patrimonio_id',id).eq('foto_id',foto).select('foto_id').maybeSingle();if(error)throw error;if(!data)throw Error('A capa foi alterada por outro usuário.');if(capaUid===uid){invalidarCapa(id);capaGuardar(String(id),{foto_id:foto,miniatura:mini});}}
  const cacheFotos=new Map();let cacheUid=null,cacheBytes=0;
  const CACHE_MAX=32*1024*1024,CACHE_TTL=10*60*1000;
  function cacheRemover(k){const v=cacheFotos.get(k);if(v){cacheBytes-=v.blob.size;cacheFotos.delete(k);}}
  function cacheUsuario(uid){if(uid!==cacheUid){cacheFotos.clear();cacheBytes=0;cacheUid=uid;}}
  function cacheGuardar(uid,id,foto,blob){if(uid!==cacheUid||!blob||blob.size>CACHE_MAX)return;const k=id+':'+foto;cacheRemover(k);cacheFotos.set(k,{blob,at:Date.now()});cacheBytes+=blob.size;while(cacheBytes>CACHE_MAX||cacheFotos.size>48)cacheRemover(cacheFotos.keys().next().value);}
  async function fotoBlob(id,foto,expectedUser){const session=await sessaoGuia(expectedUser),uid=session.user.id;cacheUsuario(uid);const k=id+':'+foto,v=cacheFotos.get(k);if(v&&Date.now()-v.at<CACHE_TTL){cacheFotos.delete(k);cacheFotos.set(k,v);return v.blob;}cacheRemover(k);const blob=await (await requisicao(encodeURIComponent(id)+'/fotos/'+encodeURIComponent(foto)+'/imagem',{expectedUser:uid})).blob();cacheGuardar(uid,id,foto,blob);return blob;}
  function liberar(e){for(const u of e?.urls||[])URL.revokeObjectURL(u);if(e)e.urls=[];}
  function limparSelecao(e){if(!e)return;for(const u of e.previews||[])URL.revokeObjectURL(u);e.previews=[];e.pendentes=[];dialog.querySelector('.ag-pending').replaceChildren();dialog.querySelector('.ag-editor').hidden=true;}
  function filtrar(k,selecionar){const e=estado;if(!e)return;e.filtro=k;e.lista=(e.todas||e.lista).filter(f=>k==='ALL'||(k==='REF'?!f.id:f.categoria===k));e.indice=Math.max(0,e.lista.findIndex(f=>f.id&&f.id===selecionar));render();}
  function atualizarPainel(){
    if(!estado)return;const e=estado,q=s=>dialog.querySelector(s),f=e.lista[e.indice];
    q('.ag-status').textContent=e.msg||'';const all=e.todas||e.lista;
    const nav=q('.ag-filters');const ref=q('[data-reference]');nav.replaceChildren();for(const [k,v] of [['ALL','Todas as fotos'],...Object.entries(tipos).filter(([k])=>!['CONSERVACAO','DIMENSOES'].includes(k)||all.some(f=>f.categoria===k))]){const b=document.createElement('button');b.type='button';b.className='ag-filter';b.setAttribute('aria-pressed',String(e.filtro===k));b.innerHTML=galIcon(k);b.append(document.createTextNode(v));const n=document.createElement('span');n.textContent=String(k==='ALL'?all.length:all.filter(x=>x.categoria===k).length);b.append(n);b.onclick=()=>filtrar(k);nav.append(b);}nav.append(ref);ref.hidden=!all.some(x=>!x.id);ref.setAttribute('aria-pressed',String(e.filtro==='REF'));
    q('[data-detail=tipo]').textContent=f?tipos[f.categoria]||f.tipo:'—';q('[data-detail=descricao]').textContent=descricaoVisivel(f?.descricao)||'—';q('[data-detail=data]').textContent=f?.created_at?new Date(f.created_at).toLocaleString('pt-BR'):'—';q('[data-detail=usuario]').textContent=f?.usuario_id?'Usuário #'+f.usuario_id:'—';
    for(const k of ['upload','camera','cover','reset']){const b=q('[data-'+k+']');b.hidden=!e.editar||!e.id;b.disabled=e.busy||!e.pronto;}
    q('[data-cover]').disabled=e.busy||!e.pronto||!f?.id||f.id===e.capa;q('[data-cover]').textContent=f?.id&&f.id===e.capa?'★ Foto de capa':'☆ Definir como capa';q('[data-reset]').textContent=all.some(x=>!x.id)?'Restaurar referência':'Remover capa';q('[data-reset]').disabled=e.busy||!e.pronto||!e.capa;q('[data-cover]').hidden=!e.editar||!f?.id||f.id===e.capa;q('[data-reset]').hidden=!e.editar||!e.capa;q('[data-reference]').disabled=!all.some(x=>!x.id);q('[data-save]').disabled=e.busy;q('[data-cancel]').disabled=e.busy;
  }
  // Miniaturas privadas no Supabase. Originais baixados apenas sob demanda;
  // fotografias antigas sem miniatura são migradas em pequenos lotes.
  const miniFotoValida=v=>miniValida(v)&&v.length<=49152;
  async function persistirMiniFoto(id,foto,mini,uid){
    if(!miniFotoValida(mini))return;await sessaoGuia(uid);
    const {error}=await banco().from('atlas_patrimonio_fotos').update({miniatura:mini}).eq('patrimonio_id',id).eq('id',foto).is('miniatura',null);
    if(error)throw error;
  }
  async function prepararMiniFoto(id,foto,blob,uid){
    if(!foto||!blob)return;const mini=await gerarMiniatura(blob,240,49152);await persistirMiniFoto(id,foto,mini,uid);return mini;
  }
  async function metadadosGaleria(id,uid){
    // O RLS destas tabelas verifica a sessão e a obra atual do patrimônio.
    // A API anterior permanece como fallback se a migração ainda não estiver instalada.
    await sessaoGuia(uid);
    try{
      const db=banco(),fotos=[];
      const capaTask=db.from('atlas_patrimonio_capas').select('foto_id,miniatura').eq('patrimonio_id',id).maybeSingle();
      const leitura=async()=>{for(let offset=0;;offset+=100){const {data,error}=await db.from('atlas_patrimonio_fotos').select('id,patrimonio_id,obra_id,usuario_id,tipo,descricao,created_at,miniatura').eq('patrimonio_id',id).order('created_at',{ascending:true}).order('id',{ascending:true}).range(offset,offset+99);if(error)throw error;fotos.push(...(data||[]));if((data||[]).length<100)break;}};
      const [capa]=await Promise.all([capaTask,leitura()]);if(capa.error)throw capa.error;
      await sessaoGuia(uid);return {fotos,capa_id:capa.data?.foto_id||null,capa_mini:capa.data?.miniatura||null,miniaturas:true};
    }catch(_){return api(id,'fotos',{expectedUser:uid});}
  }
  function atualizarImagemGaleria(e,f){
    if(estado!==e||!e.todas?.includes(f)||e.uid!==cacheUid)return;
    for(const b of dialog.querySelectorAll('.ag-thumb[data-foto-id]'))if(b.dataset.fotoId===f.id){const t=b.querySelector('img'),src=f.mini||f.url;if(src&&t.getAttribute('src')!==src)t.src=src;}
    if(e.lista[e.indice]!==f)return;
    const img=dialog.querySelector('.ag-image'),vazio=dialog.querySelector('.ag-empty');
    if(f.url){img.hidden=false;vazio.hidden=true;img.alt=f.tipo+' — '+e.nome;if(img.getAttribute('src')!==f.url)img.src=f.url;}
    else if(f.falhou&&!f.mini){img.hidden=true;vazio.hidden=false;vazio.textContent='Fotografia indisponível.';}
  }
  async function carregarOriginal(e,f){
    if(!f?.id||!e.uid||estado!==e||f.original||f.falhou)return;
    if(f.tarefa)return f.tarefa;
    f.tarefa=(async()=>{try{
      const blob=await fotoBlob(e.id,f.id,e.uid);if(estado!==e||!e.todas?.includes(f)||cacheUid!==e.uid)return;
      const u=URL.createObjectURL(blob);e.urls.push(u);f.original=u;f.url=u;atualizarImagemGaleria(e,f);
      if(!f.mini){try{f.mini=await gerarMiniatura(blob,240,49152);if(estado!==e||!e.todas?.includes(f)||cacheUid!==e.uid)return;atualizarImagemGaleria(e,f);if(e.editar&&e.miniaturas)await persistirMiniFoto(e.id,f.id,f.mini,e.uid);}catch(_){/* original permanece disponível */}}
    }catch(_){f.falhou=true;atualizarImagemGaleria(e,f);}finally{f.tarefa=null;}})();return f.tarefa;
  }
  async function preencherMiniaturasAntigas(e,registros){
    const faltam=registros.filter(f=>!f.mini);let pos=0;
    async function worker(){while(pos<faltam.length&&estado===e&&cacheUid===e.uid){const f=faltam[pos++];if(!e.todas.includes(f))return;await carregarOriginal(e,f);}}
    await Promise.all(Array.from({length:Math.min(2,faltam.length)},worker));
  }
  async function carregar(e,selecionar){
    const carga=(e.carga||0)+1;e.carga=carga;
    const session=await sessaoGuia(),uid=session.user.id;cacheUsuario(uid);capaUsuario(uid);
    if(estado!==e||e.carga!==carga)return;
    // A capa já autorizada nesta sessão pode aparecer enquanto o RLS
    // confirma as demais miniaturas; não habilitar edição antes da resposta.
    const pronta=capaMemoria(e.id,uid);
    if(!e.pronto&&pronta?.miniatura){
      e.uid=uid;e.provisoria=true;
      const f={id:pronta.foto_id,mini:pronta.miniatura,url:pronta.miniatura,tipo:'Capa do patrimônio',categoria:'CAPA'};
      e.todas=[f,...imagens(e.item,e.opts.referencia)];e.lista=e.todas.filter(x=>e.filtro==='ALL'||(e.filtro==='REF'?!x.id:x.categoria===e.filtro));e.indice=0;render();
    }
    // Reutilizar apenas a consulta recém-iniciada deste mesmo cartão e sessão.
    const pre=e.preconsulta;e.preconsulta=null;
    const adiantada=pre&&Date.now()-pre.inicio<5000?await pre.tarefa:null;
    if(estado!==e||e.carga!==carga||cacheUid!==uid)return;
    const r=adiantada?.uid===uid&&Date.now()-pre.inicio<5000?adiantada.r:await metadadosGaleria(e.id,uid);
    if(estado!==e||e.carga!==carga||cacheUid!==uid)return;
    const anteriores=new Map((e.todas||[]).filter(f=>f.id).map(f=>[f.id,f]));
    const alvo=selecionar||e.lista[e.indice]?.id;const registros=(r.fotos||[]).map(f=>{
      const a=e.uid===uid?anteriores.get(f.id):null;
      const mini=miniFotoValida(f.miniatura)?f.miniatura:(f.id===r.capa_id&&miniValida(r.capa_mini)?r.capa_mini:a?.mini||'');
      const original=a?.original||'';
      return {...f,mini,original,url:original||mini,categoria:f.tipo,tipo:(tipos[f.tipo]||f.tipo)+(f.id===r.capa_id?' • Capa':'')+(f.descricao?' — '+descricaoVisivel(f.descricao):'')};
    });
    const usados=new Set(registros.map(f=>f.original).filter(Boolean));for(const u of e.urls)if(!usados.has(u))URL.revokeObjectURL(u);e.urls=Array.from(usados);
    e.uid=uid;e.provisoria=false;e.miniaturas=!!r.miniaturas;e.capa=r.capa_id;
    const refsAtuais=imagens(e.item,e.opts.referencia);const lista=[...refsAtuais,...registros];if(!r.capa_id&&!refsAtuais.length){const posReal=lista.findIndex(f=>f.categoria==='FOTO_REAL');if(posReal>0)lista.unshift(lista.splice(posReal,1)[0]);}const capa=lista.findIndex(f=>f.id&&f.id===r.capa_id);if(capa>0)lista.unshift(lista.splice(capa,1)[0]);
    e.todas=lista;e.lista=lista.filter(f=>e.filtro==='ALL'||(e.filtro==='REF'?!f.id:f.categoria===e.filtro));e.indice=Math.max(0,e.lista.findIndex(f=>f.id&&f.id===alvo));e.pronto=true;e.carregando=false;e.msg='';render();
    // Só fotos ainda sem miniatura precisam ser baixadas em segundo plano.
    void preencherMiniaturasAntigas(e,registros).catch(()=>{});
  }
  async function gravar(acao,arquivo){
    const e=estado;if(!e?.editar||e.busy||!e.pronto)return;const p=dialog.querySelector('.ag-private');e.busy=true;e.msg='Processando…';atualizarPainel();
    try{let selecionar,avisoCapa='';
      if(acao==='upload'){const arquivos=e.pendentes.slice(),tipo=p.querySelector('select').value,descricao=p.querySelector('input[type=text]').value;let enviados=0;for(const arquivo of arquivos){if(estado!==e)return;try{const form=new FormData();form.append('imagem',arquivo);form.append('tipo',tipo);form.append('descricao',descricao);const sess=await sessaoGuia(e.uid);const r=await api(e.id,'fotos',{method:'POST',body:form,expectedUser:sess.user.id});selecionar=r.foto?.id;enviados++;e.pendentes.shift();if(e.miniaturas)try{await prepararMiniFoto(e.id,selecionar,arquivo,sess.user.id);}catch(_){}}catch(err){await carregar(e,selecionar);e.msg=enviados+' foto(s) enviada(s). '+err.message+' Selecione novamente apenas as restantes.';limparSelecao(e);return;}}limparSelecao(e);}
      else if(acao==='cover'){selecionar=e.lista[e.indice]?.id;if(!selecionar)return;const session=await sessaoGuia(),uid=session.user.id;capaUsuario(uid);let mini=null;try{mini=await gerarMiniatura(await fotoBlob(e.id,selecionar,uid));}catch(_){}await api(e.id,'capa',{method:'PUT',expectedUser:uid,headers:{'Content-Type':'application/json'},body:JSON.stringify({foto_id:selecionar})});invalidarCapa(e.id);if(mini){try{await persistirMiniatura(e.id,selecionar,mini,uid);}catch(_){avisoCapa='Capa salva. A miniatura será preparada na próxima abertura.';}}else avisoCapa='Capa salva. A miniatura será preparada na próxima abertura.';}
      else {await api(e.id,'capa',{method:'DELETE'});invalidarCapa(e.id);}
      if(estado!==e)return;if(acao!=='upload')e.opts.onCapa?.();await carregar(e,selecionar);if(estado===e)e.msg=avisoCapa||e.msg||'Alteração salva.';
    }catch(err){if(estado===e)e.msg=err.message||'Não foi possível concluir.';}
    finally{if(estado===e){e.busy=false;render();}}
  }
  async function abrir(item,opts={}){
    if(!item)return;const d=criarDialog();++serial;limparSelecao(estado);liberar(estado);
    const nome=String(item.nome_bem||item.nome||item.descricao||'Patrimônio');
    const e=estado={nome,item,opts,id:opts.patrimonioId,preconsulta:opts.preconsulta,editar:!!opts.editar,urls:[],previews:[],pendentes:[],filtro:'ALL',lista:imagens(item,opts.referencia),indice:0,zoom:1,carregando:true,erro:false,busy:false,pronto:false,msg:''};
    d.querySelector('#agTitulo').textContent='Patrimônio • Galeria de Fotos';d.querySelector('.ag-sub').textContent=[item.codigo_qr||item.codigo,nome,item.marca,item.modelo].filter(Boolean).join(' • ');
    d.querySelector('[data-tab=produto]').click();
    const dl=d.querySelector('.ag-product dl');dl.replaceChildren();
    for(const [label,value] of [['Código',item.codigo_qr||item.codigo],['Marca',item.marca],['Modelo',item.modelo],['Número de série',item.numero_serie],['Tipo',item.tipo_item],['Conservação',estadosConservacao[item.estado_conservacao]||item.estado_conservacao],['Altura',item.altura],['Largura',item.largura],['Profundidade',item.profundidade],['Peso',item.peso]]){if(['Altura','Largura','Profundidade','Peso'].includes(label)&&(value==null||value===''))continue;const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;if(label==='Conservação')dd.dataset.productConservacao='';dd.textContent=value==null||value===''?'Não informado':String(value);dl.append(dt,dd);}
    d.querySelector('.ag-private input[type=text]').value='';render();if(!d.open)d.showModal();
    const refTask=(async()=>{try{if(chave(item)&&!item.imagem_referencia?.foto_url&&!item.foto_referencia_url)await referencias();}catch(_){e.erro=true;}if(estado!==e)return;const selected=e.lista[e.indice]?.id;const reais=(e.todas||e.lista).filter(f=>f.id);e.todas=[...imagens(item,opts.referencia),...reais];if(e.capa){const i=e.todas.findIndex(f=>f.id===e.capa);if(i>0)e.todas.unshift(e.todas.splice(i,1)[0]);}filtrar(e.filtro,selected);})();
    const photoTask=(async()=>{if(e.id)try{await carregar(e);}catch(err){if(estado===e){if(e.provisoria){e.provisoria=false;e.todas=imagens(e.item,e.opts.referencia);e.lista=e.todas.filter(f=>e.filtro==='ALL'||e.filtro==='REF');e.indice=0;}e.msg=err.message||'Fotos reais indisponíveis.';}}})();
    await Promise.all([refTask,photoTask]);if(estado===e){e.carregando=false;render();}
  }
  // Captura guiada: uma sessão de câmera, rascunho local por usuário e patrimônio.
  const etapasGuiaLegadas=[
    ['FRENTE','Vista frontal','FOTO_REAL','Enquadre toda a frente do patrimônio.'],
    ['DIREITA','Lateral direita','FOTO_REAL','Fotografe a lateral direita.'],
    ['TRASEIRA','Vista traseira','FOTO_REAL','Fotografe a parte de trás.'],
    ['ESQUERDA','Lateral esquerda','FOTO_REAL','Fotografe a lateral esquerda.'],
    ['CONSERVACAO','Estado de conservação','CONSERVACAO','Informe o estado geral do equipamento.'],
    ['ETIQUETA','Etiqueta patrimonial','ETIQUETA','Aproxime até a etiqueta ficar legível.'],
    ['NUMERO_SERIE','Número de série','NUMERO_SERIE','Enquadre a placa ou o número de série.'],
    ['DIMENSOES','Dimensões','DIMENSOES','Registre a medida com uma referência ou trena.'],
    ['AVARIAS','Avarias','AVARIAS','Registre danos, se houver.']
  ];
  const etapasGuia=etapasGuiaLegadas.filter(t=>!['CONSERVACAO','DIMENSOES'].includes(t[0]));
  const motivosGuia=[['NAO_POSSUI','Não possui'],['NAO_SE_APLICA','Não se aplica'],['SEM_AVARIAS','Sem avarias'],['ILEGIVEL','Ilegível'],['SEM_ACESSO','Sem acesso no momento']];
  const estadosConservacao={OTIMO:'Ótimo',BOM:'Bom',REGULAR:'Regular',RUIM:'Ruim'};
  const tabelaGuia='atlas_patrimonio_foto_etapas';
  let guia=null,guiaDialog=null,guiaDB=null;
  const marcaGuia=/^\[ATLAS-GUIA:([A-Z_]+):([0-9a-f-]{36})\]\s*/i;
  function descricaoVisivel(v){return String(v||'').replace(marcaGuia,'');}
  function etapaDaFoto(f){const m=String(f.descricao||'').match(marcaGuia);if(m&&etapasGuiaLegadas.some(t=>t[0]===m[1]&&t[2]===f.tipo))return m[1];const t=etapasGuiaLegadas.find(t=>t[2]===f.tipo&&(t[2]!=='FOTO_REAL'||normalizar(f.descricao)===normalizar(t[1])));return t?.[0];}
  function idCaptura(f){return String(f.descricao||'').match(marcaGuia)?.[2];}
  function abrirBancoGuia(){
    if(!guiaDB)guiaDB=new Promise((resolve,reject)=>{if(!global.indexedDB)return reject(Error('Armazenamento local indisponível.'));const req=indexedDB.open('atlas-fotos-rascunhos',1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('capturas'))req.result.createObjectStore('capturas');};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Feche outras abas do Atlas para liberar os rascunhos.'));}).catch(err=>{guiaDB=null;throw err;});
    return guiaDB;
  }
  async function localGuia(key,mode,value){const db=await abrirBancoGuia();return new Promise((resolve,reject)=>{const tx=db.transaction('capturas',mode==='get'?'readonly':'readwrite'),st=tx.objectStore('capturas'),r=mode==='get'?st.get(key):mode==='delete'?st.delete(key):st.put(value,key);tx.oncomplete=()=>resolve(r.result);tx.onerror=()=>reject(tx.error||r.error);tx.onabort=()=>reject(tx.error||Error('Rascunho não foi gravado.'));});}
  async function sessaoGuia(expected){const {data,error}=await banco().auth.getSession();const s=data?.session;if(error||!s?.user?.id||!s.access_token)throw Error('Sua sessão segura expirou. Entre novamente.');if(expected&&s.user.id!==expected)throw Error('O usuário da sessão mudou. Entre novamente com a conta que iniciou a captura.');return s;}
  function guardarGuia(g){return localGuia(g.key,'put',g.rascunho);}
  async function lerEtapas(e){const {data,error}=await banco().from(tabelaGuia).select('etapa,motivo').eq('patrimonio_id',e.id);if(error)throw Error('Não foi possível consultar as etapas. Confira a instalação SQL e a conexão.');return data||[];}
  function etapaRemota(g,k){if(k==='CONSERVACAO')return g.dispensas.some(s=>s.etapa===k&&s.motivo==='CONSERVACAO_REGISTRADA');return g.fotos.some(f=>etapaDaFoto(f)===k)||g.dispensas.some(s=>s.etapa===k&&['NAO_POSSUI','NAO_SE_APLICA','SEM_AVARIAS'].includes(s.motivo));}
  function pararCamera(g){if(!g)return;g.stream?.getTracks().forEach(t=>t.stop());g.stream=null;if(guia===g&&guiaDialog)guiaDialog.querySelector('video').srcObject=null;}
  function liberarGuia(g){pararCamera(g);for(const u of g.previews||[])URL.revokeObjectURL(u);g.previews=[];}
  function uiGuia(){
    if(guiaDialog)return guiaDialog;const d=document.createElement('dialog');d.id='atlasCapturaGuiada';d.setAttribute('aria-labelledby','acgTitulo');
    d.innerHTML=`<header><div><h2 id="acgTitulo">Atlas • Captura guiada</h2><p data-g="nome"></p></div><button type="button" data-g="close" aria-label="Fechar captura">×</button><p class="acg-count" data-g="count"></p><div class="acg-progress" role="progressbar" aria-label="Progresso da captura" aria-valuemin="0" aria-valuemax="9"><div></div></div></header><main><section class="acg-camera"><div class="acg-instruction"><strong data-g="etapa"></strong><p data-g="instrucao"></p></div><div class="acg-stage"><video autoplay muted playsinline></video><img data-g="still" alt="Foto capturada" hidden><div class="acg-frame" aria-hidden="true"></div><div class="acg-camera-msg" data-g="cammsg" hidden></div></div><div class="acg-controls"><button type="button" data-g="back">‹ Voltar</button><button type="button" data-g="shutter" aria-label="Capturar foto"><span></span></button><button type="button" data-g="skip">Pular ›</button></div><div class="acg-alt"><button type="button" data-g="retrycam" hidden>Ativar câmera</button><button type="button" data-g="file">Selecionar arquivo</button><button type="button" data-g="keep" hidden>Manter registro e avançar ›</button><input type="file" accept="image/*" hidden></div><div class="acg-skip" hidden><label>Motivo da etapa pulada<select data-g="reason"><option value="">Selecione um motivo</option>${motivosGuia.map(([k,v])=>`<option value="${k}">${v}</option>`).join('')}</select></label><button type="button" data-g="confirm">Confirmar e avançar</button><button type="button" data-g="cancelskip">Cancelar</button></div></section><section class="acg-condition" hidden><h3>Estado de conservação</h3><p data-g="condition-current"></p><div class="acg-condition-options">${Object.entries(estadosConservacao).map(([k,v])=>`<button type="button" data-condition="${k}">${v}</button>`).join('')}</div><button type="button" data-g="condition-back">‹ Voltar</button></section><section class="acg-review" hidden><h3>Conferir levantamento</h3><p data-g="summary"></p><div data-g="reviews" class="acg-reviews"></div></section><div role="status" class="acg-status" data-g="status"></div></main><footer><div class="acg-steps" data-g="steps"></div><div class="acg-footer"><button type="button" data-g="pause">Guardar e sair</button><button type="button" data-g="save" hidden>Salvar tudo</button></div></footer>`;
    document.body.append(d);guiaDialog=d;const q=k=>d.querySelector('[data-g="'+k+'"]');
    q('close').onclick=q('pause').onclick=()=>fecharGuia();d.addEventListener('cancel',ev=>{ev.preventDefault();fecharGuia();});
    q('shutter').onclick=()=>void capturarGuia();q('back').onclick=q('condition-back').onclick=()=>{const g=guia;if(!g||g.busy||g.pos<=0)return;irEtapa(g,g.pos-1);};d.querySelectorAll('[data-condition]').forEach(b=>b.onclick=()=>{const g=guia;if(g&&!g.busy&&g.pendentes[g.pos]?.[0]==='CONSERVACAO')void registrarGuia(g,{condicao:b.dataset.condition});});
    q('skip').onclick=()=>{if(!guia||guia.busy)return;guia.skipOpen=true;renderGuia(guia);q('reason').focus();};
    q('cancelskip').onclick=()=>{if(guia){guia.skipOpen=false;renderGuia(guia);}};
    q('confirm').onclick=()=>{const g=guia,k=g?.pendentes[g.pos]?.[0],r=q('reason').value;if(!g||!g.skipOpen||!k||!motivosGuia.some(m=>m[0]===r)||(r==='SEM_AVARIAS'&&k!=='AVARIAS'))return;void registrarGuia(g,{motivo:r});};
    q('file').onclick=()=>d.querySelector('input[type=file]').click();d.querySelector('input[type=file]').onchange=ev=>{const f=ev.target.files[0];ev.target.value='';if(f)void arquivoGuia(f);};
    q('keep').onclick=()=>{const g=guia;if(!g||g.busy||!g.rascunho[g.pendentes[g.pos]?.[0]])return;avancarGuia(g);renderGuia(g);if(g.pos<g.pendentes.length)void iniciarCamera(g);};q('retrycam').onclick=()=>void iniciarCamera(guia);q('save').onclick=()=>void salvarGuia();
    return d;
  }
  function faltaGuia(g,t){return !g.rascunho[t[0]]||(t[0]==='CONSERVACAO'&&!g.rascunho[t[0]].condicao);}
  function avancarGuia(g){const prox=g.pendentes.findIndex((t,i)=>i>g.pos&&faltaGuia(g,t)),faltante=g.pendentes.findIndex(t=>faltaGuia(g,t));g.pos=prox>=0?prox:faltante>=0?faltante:g.pendentes.length;g.skipOpen=false;g.msg='';}
  function irEtapa(g,i){g.pos=i;g.skipOpen=false;g.msg='';renderGuia(g);if(g.pos<g.pendentes.length&&g.pendentes[g.pos][0]!=='CONSERVACAO')void iniciarCamera(g);}
  function renderGuia(g){
    if(guia!==g)return;const d=guiaDialog,q=k=>d.querySelector('[data-g="'+k+'"]'),t=g.pendentes[g.pos],rev=!t;
    q('nome').textContent=[g.e.item.codigo_qr||g.e.item.codigo,g.e.nome].filter(Boolean).join(' • ');
    const cond=t?.[0]==='CONSERVACAO';d.querySelector('.acg-camera').hidden=rev||cond;d.querySelector('.acg-condition').hidden=!cond;d.querySelector('.acg-review').hidden=!rev;d.querySelector('.acg-skip').hidden=!g.skipOpen||rev||cond;if(!g.skipOpen){q('reason').value='';}if(g.skipOpen){for(const o of q('reason').options)o.hidden=o.value==='SEM_AVARIAS'&&t?.[0]!=='AVARIAS';}q('confirm').disabled=q('cancelskip').disabled=q('reason').disabled=g.busy;if(cond){q('condition-current').textContent='Estado cadastrado: '+(estadosConservacao[g.e.item.estado_conservacao]||g.e.item.estado_conservacao||'Não informado')+'. Selecione o estado atual.';q('condition-back').disabled=g.busy||g.pos===0;d.querySelectorAll('[data-condition]').forEach(b=>{b.disabled=g.busy;b.dataset.current=String(b.dataset.condition===(g.rascunho.CONSERVACAO?.condicao||g.e.item.estado_conservacao));});}
    const registrados=g.etapas.filter(t=>etapaRemota(g,t[0])||!faltaGuia(g,t)).length;
    const fotosFeitas=g.etapas.filter(t=>t[0]!=='CONSERVACAO'&&(g.fotos.some(f=>etapaDaFoto(f)===t[0])||g.rascunho[t[0]]?.blob)).length;q('count').textContent=`${fotosFeitas} foto(s) • ${registrados}/${g.etapas.length} etapas encaminhadas`;d.querySelector('.acg-progress>div').style.width=registrados/g.etapas.length*100+'%';d.querySelector('.acg-progress').setAttribute('aria-valuenow',String(registrados));d.querySelector('.acg-progress').setAttribute('aria-valuemax',String(g.etapas.length));
    q('status').textContent=g.msg||'';q('close').disabled=q('pause').disabled=g.busy;q('save').hidden=!rev;q('save').disabled=g.busy||!Object.keys(g.rascunho).length;q('save').textContent=g.busy?'Salvando…':'Salvar tudo';
    q('steps').replaceChildren();for(const [k,label] of g.etapas){const b=document.createElement('button');b.type='button';const i=g.pendentes.findIndex(t=>t[0]===k);b.textContent=String(g.etapas.findIndex(t=>t[0]===k)+1);b.title=label;b.setAttribute('aria-label',label);b.dataset.state=etapaRemota(g,k)?'done':(g.rascunho[k]?.blob||g.rascunho[k]?.condicao)?'draft':g.rascunho[k]?.motivo?'skip':t?.[0]===k?'current':'pending';b.disabled=g.busy||i<0||i>g.pos;b.onclick=()=>irEtapa(g,i);q('steps').append(b);}
    for(const u of g.previews)URL.revokeObjectURL(u);g.previews=[];q('still').hidden=true;q('still').removeAttribute('src');
    if(!rev){const index=g.etapas.findIndex(a=>a[0]===t[0]);q('etapa').textContent=`${index+1}/${g.etapas.length} • ${t[1]}`;const anterior=g.rascunho[t[0]];q('instrucao').textContent=(anterior?.blob?'Foto já capturada. Mantenha ou refaça. ':anterior?.motivo?'Etapa pulada anteriormente. Mantenha ou refaça. ':'')+t[3];q('keep').hidden=!anterior||cond||g.skipOpen;q('keep').disabled=g.busy;q('back').disabled=g.busy||g.pos===0;q('skip').disabled=q('file').disabled=g.busy||g.skipOpen;q('shutter').disabled=g.busy||g.skipOpen||!g.stream||!d.querySelector('video').videoWidth;q('retrycam').hidden=!!g.stream;q('retrycam').disabled=g.busy||g.cameraStarting;q('cammsg').hidden=!!g.stream;q('cammsg').textContent=g.cammsg||'Ative a câmera ou selecione uma imagem do aparelho.';
      if(g.rascunho[t[0]]?.blob&&!g.stream){const u=URL.createObjectURL(g.rascunho[t[0]].blob);g.previews.push(u);q('still').src=u;q('still').hidden=false;q('cammsg').hidden=true;}
    }else{pararCamera(g);const a=Object.values(g.rascunho);q('summary').textContent=`${a.filter(x=>x.blob).length} foto(s) aguardando envio • ${a.filter(x=>x.motivo).length} etapa(s) pulada(s)${a.some(x=>x.condicao)?' • Conservação do rascunho anterior':''}.`;const host=q('reviews');host.replaceChildren();for(const [k,label] of g.etapas){const x=g.rascunho[k],remote=etapaRemota(g,k);const b=document.createElement('button');b.type='button';b.disabled=g.busy||remote||!x;const labelEl=document.createElement('strong');labelEl.textContent=label;if(x?.blob){const im=document.createElement('img'),u=URL.createObjectURL(x.blob);g.previews.push(u);im.src=u;im.alt=label;b.append(im);}const small=document.createElement('small');small.textContent=remote?(g.fotos.some(f=>etapaDaFoto(f)===k)?'Foto já registrada':k==='CONSERVACAO'?'Conservação registrada':motivosGuia.find(m=>m[0]===g.dispensas.find(z=>z.etapa===k)?.motivo)?.[1]||'Já registrada'):x?.motivo?(motivosGuia.find(m=>m[0]===x.motivo)?.[1]||'Pulada'):x?.condicao?'Estado: '+estadosConservacao[x.condicao]:x?.blob?'Toque para refazer':'Pendente';b.append(labelEl,small);b.onclick=()=>irEtapa(g,g.pendentes.findIndex(t=>t[0]===k));host.append(b);}}
  }
  async function iniciarCamera(g){
    if(!g||guia!==g||g.busy||g.cameraStarting||g.stream||g.pos>=g.pendentes.length||g.pendentes[g.pos][0]==='CONSERVACAO')return;g.cameraStarting=true;g.cammsg='Solicitando acesso à câmera…';renderGuia(g);
    let stream;
    try{if(!global.isSecureContext||!navigator.mediaDevices?.getUserMedia)throw Error('A câmera precisa de HTTPS ou localhost.');stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1600},height:{ideal:1200}}});if(guia!==g||g.pos>=g.pendentes.length){stream.getTracks().forEach(t=>t.stop());return;}g.stream=stream;const v=guiaDialog.querySelector('video');v.srcObject=stream;v.onloadedmetadata=()=>{if(guia===g)renderGuia(g);};await v.play();g.cammsg='';}
    catch(err){if(stream)stream.getTracks().forEach(t=>t.stop());g.stream=null;g.cammsg=err?.name==='NotAllowedError'?'Permita a câmera nas configurações do navegador.':err?.name==='NotFoundError'?'Nenhuma câmera encontrada.':err?.message||'Não foi possível abrir a câmera.';}
    finally{g.cameraStarting=false;if(guia===g)renderGuia(g);}
  }
  async function registrarGuia(g,valor){
    if(guia!==g||g.busy)return;const k=g.pendentes[g.pos]?.[0];if(!k)return;g.skipOpen=false;g.busy=true;g.msg='Guardando no aparelho…';renderGuia(g);const anterior=g.rascunho[k];
    try{g.rascunho[k]=valor;await guardarGuia(g);avancarGuia(g);}
    catch(err){if(anterior)g.rascunho[k]=anterior;else delete g.rascunho[k];g.msg='Não foi possível guardar esta etapa no aparelho. '+(err.message||'Verifique o espaço disponível.');}
    finally{g.busy=false;renderGuia(g);if(g.pos<g.pendentes.length&&g.pendentes[g.pos][0]!=='CONSERVACAO')void iniciarCamera(g);}
  }
  async function capturarGuia(){const g=guia;if(!g||g.busy||g.skipOpen||!g.stream||g.pendentes[g.pos]?.[0]==='CONSERVACAO')return;const v=guiaDialog.querySelector('video');if(!v.videoWidth||!v.videoHeight)return;g.busy=true;renderGuia(g);try{const c=document.createElement('canvas'),s=Math.min(1,1600/Math.max(v.videoWidth,v.videoHeight));c.width=Math.max(1,Math.round(v.videoWidth*s));c.height=Math.max(1,Math.round(v.videoHeight*s));c.getContext('2d').drawImage(v,0,0,c.width,c.height);const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));if(!blob)throw Error('Não foi possível capturar.');g.busy=false;await registrarGuia(g,{blob,token:crypto.randomUUID()});}catch(err){g.msg=err.message;g.busy=false;renderGuia(g);}}
  async function arquivoGuia(f){const g=guia;if(!g||g.busy||g.skipOpen||g.pendentes[g.pos]?.[0]==='CONSERVACAO')return;g.busy=true;renderGuia(g);try{const u=URL.createObjectURL(f),im=new Image();try{im.src=u;await im.decode();const s=Math.min(1,1600/Math.max(im.naturalWidth,im.naturalHeight));if(!Number.isFinite(s)||!im.naturalWidth)throw Error('Imagem inválida.');const c=document.createElement('canvas');c.width=Math.max(1,Math.round(im.naturalWidth*s));c.height=Math.max(1,Math.round(im.naturalHeight*s));c.getContext('2d').drawImage(im,0,0,c.width,c.height);const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));if(!blob)throw Error('Formato não suportado.');g.busy=false;await registrarGuia(g,{blob,token:crypto.randomUUID()});}finally{URL.revokeObjectURL(u);}}catch(err){g.msg='Não foi possível ler a imagem. Use JPG, PNG ou WebP. '+(err.message||'');g.busy=false;renderGuia(g);}}
  function fecharGuia(){const g=guia;if(!g||g.busy)return;liberarGuia(g);guia=null;guiaDialog.close();if(estado===g.e){g.e.msg=Object.keys(g.rascunho).length?'Rascunho guardado neste aparelho. Abra Tirar foto para continuar.':'';atualizarPainel();}}
  async function abrirGuia(){
    const e=estado;if(!e?.editar||!e.id||!e.pronto||e.busy||guia)return;e.busy=true;e.msg='Preparando levantamento…';atualizarPainel();
    try{const s=await sessaoGuia();const [r,dispensas]=await Promise.all([api(e.id,'fotos',{expectedUser:s.user.id}),lerEtapas(e)]);const key=s.user.id+':'+e.id;const rascunho=(await localGuia(key,'get'))||{};if(estado!==e)return;const etapas=etapasGuiaLegadas.filter(t=>etapasGuia.includes(t)||Object.prototype.hasOwnProperty.call(rascunho,t[0]));const g={e,uid:s.user.id,key,rascunho,etapas,fotos:r.fotos||[],dispensas,pendentes:[],pos:0,stream:null,previews:[],busy:false,msg:''};
      // O servidor prevalece se outro funcionário já tiver concluído uma etapa.
      for(const [k] of g.etapas)if(etapaRemota(g,k))delete g.rascunho[k];await guardarGuia(g);g.etapas=g.etapas.filter(t=>etapasGuia.includes(t)||g.rascunho[t[0]]);g.pendentes=g.etapas.filter(t=>!etapaRemota(g,t[0]));g.pos=g.pendentes.findIndex(t=>faltaGuia(g,t));if(g.pos<0)g.pos=g.pendentes.length;
      if(!g.pendentes.length){e.msg='Levantamento já concluído. Use Adicionar fotos para registros extras.';return;}
      if(estado!==e)return;e.msg='';guia=g;uiGuia().showModal();renderGuia(g);if(g.pos<g.pendentes.length)void iniciarCamera(g);
    }catch(err){if(estado===e)e.msg=err.message||'Não foi possível iniciar o levantamento.';}
    finally{e.busy=false;if(estado===e)atualizarPainel();}
  }
  async function salvarGuia(){
    const g=guia;if(!g||g.busy||g.pos<g.pendentes.length)return;g.busy=true;pararCamera(g);g.msg='Conferindo os registros do servidor…';renderGuia(g);let enviados=0;
    try{await sessaoGuia(g.uid);const {data:uid,error}=await banco().rpc('atlas_usuario_id');if(error||!uid)throw Error('Usuário Atlas não identificado.');
      const [r,dispensas]=await Promise.all([api(g.e.id,'fotos',{expectedUser:g.uid}),lerEtapas(g.e)]);g.fotos=r.fotos||[];g.dispensas=dispensas;
      for(const [k,label,tipo] of g.etapas){const x=g.rascunho[k];if(!x)continue;await sessaoGuia(g.uid);if(!etapaRemota(g,k)){
          g.msg='Salvando '+label+'…';renderGuia(g);
          if(k==='CONSERVACAO'){if(!estadosConservacao[x.condicao])throw Error('Informe o estado de conservação antes de salvar.');const {error}=await banco().rpc('atlas_registrar_conservacao_foto',{p_patrimonio_id:g.e.id,p_estado:x.condicao});if(error)throw Error('Não foi possível registrar a conservação. '+error.message);g.e.item.estado_conservacao=x.condicao;const campo=dialog.querySelector('[data-product-conservacao]');if(campo)campo.textContent=estadosConservacao[x.condicao];g.dispensas.push({etapa:k,motivo:'CONSERVACAO_REGISTRADA'});}
          else if(x.blob){if(!g.fotos.some(f=>idCaptura(f)===x.token)){const form=new FormData();form.append('imagem',x.blob,k.toLowerCase()+'.jpg');form.append('tipo',tipo);form.append('descricao',`[ATLAS-GUIA:${k}:${x.token}] ${label}`);const res=await api(g.e.id,'fotos',{method:'POST',body:form,expectedUser:g.uid});if(!res?.ok||!res.foto?.id)throw Error('O servidor não confirmou a fotografia.');g.fotos.push(res.foto);if(g.e.miniaturas)try{await prepararMiniFoto(g.e.id,res.foto.id,x.blob,g.uid);}catch(_){} } }
          else if(x.motivo){await sessaoGuia(g.uid);const {error}=await banco().from(tabelaGuia).upsert({patrimonio_id:g.e.id,etapa:k,motivo:x.motivo,usuario_id:uid},{onConflict:'patrimonio_id,etapa'});if(error)throw Error('Não foi possível registrar o motivo de '+label+'.');}
        }
        const old=g.rascunho[k];delete g.rascunho[k];try{await guardarGuia(g);}catch(err){g.rascunho[k]=old;throw err;}enviados++;
      }
      await localGuia(g.key,'delete');g.busy=false;fecharGuia();if(estado===g.e){g.e.busy=true;try{await carregar(g.e);g.e.msg='Levantamento salvo. Etapas temporariamente puladas continuam pendentes.';}catch(err){g.e.msg='Registros salvos; atualize a galeria para conferi-los.';}finally{g.e.busy=false;render();}}
    }catch(err){g.msg=`${enviados} etapa(s) confirmada(s). ${err.message||'Falha ao salvar.'} O restante continua no rascunho deste aparelho. Tente Salvar tudo novamente.`;g.busy=false;renderGuia(g);}
  }
  // Esc fecha uma camada por vez, mesmo se o foco voltar ao body após
  // fechar a captura. Não deixa os listeners do modal de fundo executarem.
  let escGaleriaPressionado=false;
  global.addEventListener('keydown',ev=>{
    if(ev.key!=='Escape')return;
    if(ev.repeat&&escGaleriaPressionado){ev.preventDefault();ev.stopImmediatePropagation();return;}
    if(!ev.repeat)escGaleriaPressionado=false;
    const exp=visualizadorExpedicao;
    if(exp?.dialog.open){ev.preventDefault();ev.stopImmediatePropagation();escGaleriaPressionado=true;exp.fechar();return;}
    const superior=guiaDialog?.open?guiaDialog:dialog?.open?dialog:null;
    if(!superior)return;
    const caminho=ev.composedPath();
    // Respeita um eventual diálogo nativo de outro componente.
    const externo=Array.from(document.querySelectorAll('dialog:modal')).some(d=>d!==dialog&&d!==guiaDialog);
    if(externo&&!caminho.includes(superior))return;
    ev.preventDefault();ev.stopImmediatePropagation();escGaleriaPressionado=true;
    if(superior===guiaDialog)fecharGuia(); // respeita gravação, rascunho e câmera
    else superior.close();
  },true);
  global.addEventListener('keyup',ev=>{if(ev.key==='Escape')escGaleriaPressionado=false;},true);
  global.addEventListener('blur',()=>{escGaleriaPressionado=false;});
  global.AtlasGaleria={__loaded:true,abrir,botao,montarPatrimonio,montarExpedicao,imagens,anteciparCapas,renderizarCatalogoExpedicao};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',iniciarCapasCatalogoExp,{once:true});else iniciarCapasCatalogoExp();
})(window);
