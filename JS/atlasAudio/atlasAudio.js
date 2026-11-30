/* ATLAS AUDIO V3.1 — efeitos curtos via Web Audio API.
   Mantem os arquivos de som oficiais, mas nao cria elementos HTMLAudio
   que podem aparecer como midia / Play no iOS.
   API publica permanece: notificacao, scannerOK, scannerErro, concluido,
   liberar, parar, pararTodos, definirVolume, volume, liberado.
*/
(function () {
  'use strict';

  if (window.AtlasAudio && window.AtlasAudio.__loaded) return;

  const CONFIG = {
    volume: 0.85,
    arquivos: {
      notificacao: 'assets/audio/notificacao.mp3',
      scannerOK: 'assets/audio/scanner-ok.mp3',
      scannerErro: 'assets/audio/scanner-erro.mp3',
      concluido: 'assets/audio/concluido.mp3'
    },
    intervaloMinimoMs: 180,
    intervaloNotificacaoGlobalMs: 1800
  };
  const buffers = new Map();
  const carregamentos = new Map();
  const ativos = new Map();
  const pendentes = new Set();
  const ultimoToque = new Map();
  let contexto = null, liberacaoPendente=null;
  const TIPOS=['notificacao','scanner','confirmacao'];
  const baseAudio=new URL('../../',document.currentScript?.src||new URL('./JS/atlasAudio/atlasAudio.js',location.href));
  function usuarioAtual(){try{return JSON.parse(localStorage.getItem('usuario_logado')||localStorage.getItem('usuarioLogado')||'null');}catch(_){return null;}}
  function chave(){const id=usuarioAtual()?.id;return id?'atlas_audio_preferencias_v1:'+id:null;}
  function preferencias(){
    const p={notificacao:false,scanner:false,confirmacao:false};
    try{const k=chave();if(k){const v=JSON.parse(localStorage.getItem(k)||'null');TIPOS.forEach(t=>p[t]=v?.[t]===true);}}catch(_){}
    return p;
  }
  function permitido(nome){
    const p=preferencias();
    if(nome==='notificacao'){
      const u=usuarioAtual();const perms=(Array.isArray(u?.permissoes)?u.permissoes:String(u?.permissoes||'').split(',')).map(x=>String(x).trim().toUpperCase());
      return p.notificacao&&!perms.includes('NOTIF_MODO_VISUAL')&&!perms.includes('NOTIF_MODO_SILENCIOSO');
    }
    if(nome==='concluido')return p.confirmacao;
    return ['scannerOK','scannerErro'].includes(nome)&&p.scanner;
  }
  function temSomAtivo(){return ['notificacao','scannerOK','concluido'].some(permitido);}
  function salvarPreferencias(v){
    const k=chave();if(!k)return false;
    try{const p={};TIPOS.forEach(t=>p[t]=v?.[t]===true);localStorage.setItem(k,JSON.stringify(p));pararTodos();return true;}catch(_){return false;}
  }

  function obterContexto() {
    if (contexto && contexto.state !== 'closed') return contexto;
    const Classe = window.AudioContext || window.webkitAudioContext;
    if (!Classe) return null;
    try { contexto = new Classe({ latencyHint: 'interactive' }); }
    catch (_) { contexto = new Classe(); }
    return contexto;
  }

  async function liberar(evento){
    if(!temSomAtivo()||(evento&&evento.isTrusted!==true))return false;
    if(contexto?.state==='running')return true;
    if(liberacaoPendente)return liberacaoPendente;
    // Apenas interação real; não iniciar áudio via timer ou clique sintético.
    const ativado=navigator.userActivation?navigator.userActivation.isActive===true:evento?.isTrusted===true;
    if(!ativado)return false;
    try{
      const ctx=obterContexto();if(!ctx)return false;
      if(ctx.state==='running')return true;
      liberacaoPendente=Promise.resolve(ctx.resume()).then(()=>ctx.state==='running').catch(()=>false).finally(()=>{liberacaoPendente=null;});
      return await liberacaoPendente;
    }catch(_){return false;}
  }

  function obterBuffer(nome) {
    if (buffers.has(nome)) return Promise.resolve(buffers.get(nome));
    if (carregamentos.has(nome)) return carregamentos.get(nome);
    const arquivo = CONFIG.arquivos[nome];
    if (!arquivo) return Promise.resolve(null);
    const promessa = fetch(new URL(arquivo,baseAudio), {cache:'force-cache'})
      .then(resposta => {
        if (!resposta.ok) throw new Error('Arquivo de efeito indisponivel');
        return resposta.arrayBuffer();
      })
      .then(bytes => obterContexto().decodeAudioData(bytes))
      .then(buffer => {buffers.set(nome,buffer);return buffer;})
      .catch(()=>null)
      .finally(()=>carregamentos.delete(nome));
    carregamentos.set(nome,promessa);
    return promessa;
  }

  function encerrar(nome) {
    const atual=ativos.get(nome);
    if (!atual) return;
    ativos.delete(nome);
    try{ atual.source.stop(0); }catch(_){}
    try{ atual.source.disconnect(); }catch(_){}
    try{ atual.gain.disconnect(); }catch(_){}
  }

  function iniciarEfeito(nome,ctx,buffer){
    if(!buffer)return false;
    encerrar(nome);
    const gain=ctx.createGain();
    gain.gain.setValueAtTime(CONFIG.volume,ctx.currentTime);
    gain.connect(ctx.destination);
    const source=ctx.createBufferSource();
    source.buffer=buffer;source.connect(gain);
    source.onended=()=>{if(ativos.get(nome)?.source===source)encerrar(nome);};
    ativos.set(nome,{source,gain});source.start(0);return true;
  }

  async function tocar(nome) {
    if(!CONFIG.arquivos[nome]||!permitido(nome)||document.hidden)return false;
    const agora=Date.now();
    const ultimo=ultimoToque.get(nome)||0;
    if (agora-ultimo < CONFIG.intervaloMinimoMs ||
        ativos.has(nome) || pendentes.has(nome)) return false;

    // Evita avisos repetidos entre paginas/abas.
    if (nome==='notificacao') {
      try {
        const chave='atlas_audio_notificacao_ultimo_toque';
        if (agora-Number(localStorage.getItem(chave)||0) < CONFIG.intervaloNotificacaoGlobalMs) return false;
      }catch(_){}
    }

    pendentes.add(nome);
    try {
      if (!await liberar()) return false;
      const ctx=obterContexto();
      const buffer=await obterBuffer(nome);
      if(!buffer||!permitido(nome)||document.hidden||ctx.state!=='running')return false;
      if(!iniciarEfeito(nome,ctx,buffer))return false;
      ultimoToque.set(nome,agora);
      if (nome==='notificacao') {
        try{localStorage.setItem('atlas_audio_notificacao_ultimo_toque',String(agora));}catch(_){}
      }
      return true;
    } catch (e) {
      console.warn('Atlas Audio: nao foi possivel emitir efeito.',e?.message||e);
      return false;
    } finally {
      pendentes.delete(nome);
    }
  }

  function parar(nome){encerrar(nome);}
  function pararTodos(){[...ativos.keys()].forEach(encerrar);}
  function definirVolume(valor){
    const n=Number(valor);
    if(!Number.isFinite(n)||n<0||n>1) return false;
    CONFIG.volume=n;
    for(const {gain} of ativos.values()){
      gain.gain.setValueAtTime(n,contexto?.currentTime||0);
    }
    return true;
  }

  // Não consumir a interação real com eventos sintéticos.
  for(const evento of ['pointerdown','pointerup','touchend','click','keydown']){
    document.addEventListener(evento,e=>{if(e.isTrusted===true&&temSomAtivo())void liberar(e);},{capture:true,passive:true});
  }
  window.addEventListener('storage',e=>{
    if(!e.key||e.key===chave()||['usuario_logado','usuarioLogado'].includes(e.key))pararTodos();
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pararTodos();});

  window.AtlasAudio={
    __loaded:true,
    versao:'3.2-audio-opcional',
    preferencias,salvarPreferencias,permitido,
    notificacao:()=>tocar('notificacao'),
    scannerOK:()=>tocar('scannerOK'),
    scannerErro:()=>tocar('scannerErro'),
    concluido:()=>tocar('concluido'),
    liberar,parar,pararTodos,definirVolume,
    get liberado(){return contexto?.state==='running';},
    get volume(){return CONFIG.volume;}
  };
})();