/* ATLAS AUDIO — controles individuais — efeitos curtos via Web Audio API.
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
      scannerOK: 'assets/audio/scanner-ok.mp3',
      scannerErro: 'assets/audio/scanner-erro.mp3',
      concluido: 'assets/audio/concluido.mp3',
      patrimonioConfirmacao: 'assets/audio/concluido.mp3',
      expedicaoConfirmacao: 'assets/audio/concluido.mp3'
    },
    intervaloMinimoMs: 180,
    intervaloNotificacaoGlobalMs: 1800
  };
  const buffers = new Map();
  const carregamentos = new Map();
  const ativos = new Map();
  const pendentes = new Set();
  const ultimoToque = new Map();
  const avisosAguardando = new Map();
  const ultimosResultados = new Map();
  const validadeAvisoMs = 60000;
  let usuarioAudio = null;
  function resultado(nome,estado){ultimosResultados.set(nome,{estado,em:new Date().toISOString()});return estado==='reproduzido';}
  function sincronizarUsuario(){
    const atual=chave();
    if(atual!==usuarioAudio){usuarioAudio=atual;avisosAguardando.clear();ultimoToque.clear();ultimosResultados.clear();pararTodos();}
    return atual;
  }
  function limparAvisos(){
    for(const [nome,info] of avisosAguardando){
      if(info.usuario!==usuarioAudio||!permitido(nome)||Date.now()-info.em>validadeAvisoMs)avisosAguardando.delete(nome);
    }
  }
  function aguardar(nome,usuario){
    if(ehAviso(nome)&&usuario&&usuario===chave()&&permitido(nome)){
      avisosAguardando.set(nome,{em:Date.now(),usuario});
      return resultado(nome,'aguardando_liberacao');
    }
    return resultado(nome,'audio_indisponivel');
  }
  function descarregarAvisos(){
    sincronizarUsuario();limparAvisos();
    if(contexto?.state!=='running')return;
    for(const [nome] of avisosAguardando){
      if(pendentes.has(nome))continue;
      avisosAguardando.delete(nome);void tocar(nome);
    }
  }
  let contexto = null, liberacaoPendente=null;
  // Sinais originais leves, gerados localmente (sem download ou Storage).
  const SINAIS={
    mensagem:[[880,0,.11],[1175,.10,.14]],
    tarefa:[[660,0,.15],[880,.16,.15],[1047,.32,.22]],
    notificacao:[[523.25,0,.30],[659.25,.14,.34]],
    patrimonio:[[587.33,0,.22],[783.99,.14,.24]],
    expedicao:[[698.46,0,.16],[587.33,.17,.26]]
  };
  const ehSinal=nome=>Object.prototype.hasOwnProperty.call(SINAIS,nome);
  const AVISOS=['notificacao','mensagem','tarefa','patrimonio','expedicao'];
  const TIPOS=[...AVISOS,'scanner','confirmacao','patrimonioConfirmacao','expedicaoConfirmacao'];
  const efeitos=['notificacao','mensagem','tarefa','patrimonio','expedicao','scannerOK','scannerErro','concluido','patrimonioConfirmacao','expedicaoConfirmacao'];
  const ehAviso=nome=>AVISOS.includes(nome);
  const baseAudio=new URL('../../',document.currentScript?.src||new URL('./JS/atlasAudio/atlasAudio.js',location.href));
  function usuarioAtual(){try{return JSON.parse(localStorage.getItem('usuario_logado')||localStorage.getItem('usuarioLogado')||'null');}catch(_){return null;}}
  function chave(){const id=usuarioAtual()?.id;return id?'atlas_audio_preferencias_v1:'+id:null;}
  function preferencias(){
    const p=Object.fromEntries(TIPOS.map(t=>[t,false]));
    try{
      const k=chave(),v=k?JSON.parse(localStorage.getItem(k)||'null'):null;
      if(v&&typeof v==='object'){
        for(const t of TIPOS){
          // Preferências anteriores: os novos controles herdam os antigos,
          // preservando tanto quem ativou os sons quanto quem escolheu silêncio.
          const anterior=ehAviso(t)?'notificacao':t.endsWith('Confirmacao')?'confirmacao':t;
          p[t]=typeof v[t]==='boolean'?v[t]:v[anterior]===true;
        }
      }
    }catch(_){}
    return p;
  }
  function modoAvisos(){
    const u=usuarioAtual(),perms=(Array.isArray(u?.permissoes)?u.permissoes:String(u?.permissoes||'').split(',')).map(x=>String(x).trim().toUpperCase());
    return perms.includes('NOTIF_MODO_SILENCIOSO')?'SILENCIOSO':perms.includes('NOTIF_MODO_VISUAL')?'VISUAL':'SOM';
  }
  function permitido(nome){
    const p=preferencias();
    if(ehAviso(nome))return modoAvisos()==='SOM'&&p[nome];
    if(nome==='concluido')return p.confirmacao;
    if(['patrimonioConfirmacao','expedicaoConfirmacao'].includes(nome))return p[nome];
    return ['scannerOK','scannerErro'].includes(nome)&&p.scanner;
  }
  function temSomAtivo(){return efeitos.some(permitido);}
  function salvarPreferencias(v){
    const k=chave();if(!k||!v||typeof v!=='object')return false;
    try{
      const p=preferencias();
      TIPOS.forEach(t=>{if(typeof v[t]==='boolean')p[t]=v[t];});
      localStorage.setItem(k,JSON.stringify(p));pararTodos();sincronizarUsuario();limparAvisos();return true;
    }catch(_){return false;}
  }

  function obterContexto() {
    if (contexto && contexto.state !== 'closed') return contexto;
    const Classe = window.AudioContext || window.webkitAudioContext;
    if (!Classe) return null;
    try { contexto = new Classe({ latencyHint: 'interactive' }); }
    catch (_) { contexto = new Classe(); }
    contexto.addEventListener?.('statechange',()=>{if(contexto?.state==='running')descarregarAvisos();});
    return contexto;
  }

  async function liberarContexto(evento,previa=false){
    if((!previa&&!temSomAtivo())||(evento&&evento.isTrusted!==true))return false;
    if(contexto?.state==='running')return true;
    if(liberacaoPendente)return liberacaoPendente;
    // Apenas interação real; não iniciar áudio via timer ou clique sintético.
    const ativado=evento?.isTrusted===true||navigator.userActivation?.isActive===true||navigator.userActivation?.hasBeenActive===true;
    if(!ativado)return false;
    try{
      const ctx=obterContexto();if(!ctx)return false;
      if(ctx.state==='running')return true;
      // Alguns navegadores deixam resume() pendente até uma interação.
      // Não prender o recebimento de avisos a essa promessa.
      let timeout;
      liberacaoPendente=Promise.race([
        Promise.resolve(ctx.resume()).then(()=>ctx.state==='running').catch(()=>false),
        new Promise(resolve=>{timeout=setTimeout(()=>resolve(false),1000);})
      ]).finally(()=>{clearTimeout(timeout);liberacaoPendente=null;});
      return await liberacaoPendente;
    }catch(_){return false;}
  }

  async function liberar(evento){
    sincronizarUsuario();limparAvisos();
    const ok=await liberarContexto(evento);
    if(ok)descarregarAvisos();
    return ok;
  }

  function obterBuffer(nome) {
    if (buffers.has(nome)) return Promise.resolve(buffers.get(nome));
    if (carregamentos.has(nome)) return carregamentos.get(nome);
    if(ehSinal(nome)){
      const ctx=obterContexto(),rate=ctx.sampleRate,notas=SINAIS[nome],duracao=Math.max(...notas.map(([,inicio,d])=>inicio+d))+.015;
      const buffer=ctx.createBuffer(1,Math.ceil(rate*duracao),rate),out=buffer.getChannelData(0);
      for(const [hz,inicio,d] of notas){
        const start=Math.round(inicio*rate),length=Math.round(d*rate);
        for(let i=0;i<length;i++){
          const t=i/rate,env=Math.min(1,t/.008)*Math.max(0,1-t/d)**1.7;
          const intensidade=nome==='notificacao'?.17:.23;
          out[start+i]+=intensidade*env*(Math.sin(2*Math.PI*hz*t)+.12*Math.sin(4*Math.PI*hz*t));
        }
      }
      buffers.set(nome,buffer);return Promise.resolve(buffer);
    }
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
    const usuario=sincronizarUsuario();
    if(!efeitos.includes(nome))return false;
    if(!permitido(nome)){avisosAguardando.delete(nome);return resultado(nome,'desativado_ou_modo_sem_som');}
    // Avisos de recebimento podem tocar em segundo plano. Operações locais não.
    if(document.hidden&&!ehAviso(nome))return resultado(nome,'aba_oculta');
    const agora=Date.now(),ultimo=ultimoToque.get(nome)||0;
    if(agora-ultimo<CONFIG.intervaloMinimoMs||ativos.has(nome)||pendentes.has(nome))return false;
    const chaveToque='atlas_audio_'+nome+'_ultimo_toque:'+(usuario||'local');
    if(ehAviso(nome)){
      try{if(agora-Number(localStorage.getItem(chaveToque)||0)<CONFIG.intervaloNotificacaoGlobalMs)return resultado(nome,'intervalo_antiduplicacao');}catch(_){}
    }
    pendentes.add(nome);
    try{
      if(!await liberarContexto())return aguardar(nome,usuario);
      if(usuario!==chave())return false;
      const ctx=obterContexto(),buffer=await obterBuffer(nome);
      if(usuario!==chave()||!permitido(nome))return false;
      if(document.hidden&&!ehAviso(nome))return resultado(nome,'aba_oculta');
      if(ctx.state!=='running')return aguardar(nome,usuario);
      if(!iniciarEfeito(nome,ctx,buffer))return resultado(nome,'efeito_indisponivel');
      ultimoToque.set(nome,Date.now());avisosAguardando.delete(nome);
      if(ehAviso(nome)){try{localStorage.setItem(chaveToque,String(Date.now()));}catch(_){}}
      return resultado(nome,'reproduzido');
    }catch(_){
      return resultado(nome,'erro_audio');
    }finally{
      pendentes.delete(nome);
      // Contexto pode ter sido liberado enquanto o aviso anterior aguardava.
      if(avisosAguardando.has(nome)&&contexto?.state==='running')descarregarAvisos();
    }
  }

  function diagnostico(){
    sincronizarUsuario();limparAvisos();
    return {versao:'3.5-audio-recebimento',estado:contexto?.state||'nao_iniciado',
      abaOculta:document.hidden,modo:modoAvisos(),preferencias:preferencias(),
      permitidos:Object.fromEntries(efeitos.map(n=>[n,permitido(n)])),
      aguardando:[...avisosAguardando.keys()],ultimos:Object.fromEntries(ultimosResultados)};
  }

  // Prévia explícita: pode ouvir mesmo com a categoria desmarcada, sem
  // modificar preferências, sem registrar evento recebido e sem consumir o bloqueio.
  async function testar(nome,evento){
    if(!efeitos.includes(nome)||document.hidden||evento?.isTrusted!==true)return false;
    try{
      if(!await liberarContexto(evento,true))return false;
      const ctx=obterContexto(),buffer=await obterBuffer(nome);
      if(!buffer||document.hidden||ctx.state!=='running')return false;
      pararTodos();
      return iniciarEfeito('previa',ctx,buffer);
    }catch(_){return false;}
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
    if(!e.key||e.key===chave()||['usuario_logado','usuarioLogado'].includes(e.key)){sincronizarUsuario();pararTodos();limparAvisos();}
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){for(const nome of ativos.keys())if(!ehAviso(nome))encerrar(nome);}
    else void liberar();
  });
  window.addEventListener('focus',()=>void liberar());

  window.AtlasAudio={
    __loaded:true,
    versao:'3.5-audio-recebimento',
    preferencias,salvarPreferencias,permitido,modoAvisos,testar,diagnostico,
    notificacao:()=>tocar('notificacao'),
    mensagem:()=>tocar('mensagem'),
    tarefa:()=>tocar('tarefa'),
    patrimonio:()=>tocar('patrimonio'),
    expedicao:()=>tocar('expedicao'),
    patrimonioConfirmacao:()=>tocar('patrimonioConfirmacao'),
    expedicaoConfirmacao:()=>tocar('expedicaoConfirmacao'),
    scannerOK:()=>tocar('scannerOK'),
    scannerErro:()=>tocar('scannerErro'),
    concluido:()=>tocar('concluido'),
    liberar,parar,pararTodos,definirVolume,
    get liberado(){return contexto?.state==='running';},
    get volume(){return CONFIG.volume;}
  };
})();