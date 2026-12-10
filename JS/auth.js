/* =========================================================
   BDR AUTH - TRANSIÇÃO SEGURA PARA SUPABASE AUTH
   - Usuários migrados: senha validada exclusivamente pelo Supabase Auth.
   - Usuários ainda não migrados: login legado temporário até migração.
   - Nunca grava senha no localStorage.
========================================================= */
function getClient(){
  return window.client || window.supabaseClient || null;
}

function bdrEstaOnline(){
  return navigator.onLine === true;
}

function mostrarMensagemAuth(texto, cor="red"){
  const msg = document.getElementById("mensagem");
  if(!msg) return;
  msg.style.color = cor;
  msg.textContent = texto || "";
}

function senhaEhTemporariaBDR(usuario){
  return usuario?.senha_temporaria === true ||
         usuario?.senha_provisoria === true ||
         usuario?.trocar_senha === true ||
         String(usuario?.senha_temporaria).toLowerCase() === "true" ||
         String(usuario?.senha_provisoria).toLowerCase() === "true" ||
         String(usuario?.trocar_senha).toLowerCase() === "true";
}

function destinoPadraoBDR(usuario){
  const perms = String(usuario?.permissoes || "").toUpperCase();
  if(perms.includes("DASHBOARD_VER")) return "atlas.html#m=dashboard";
  if(perms.includes("PATRIMONIO_VER")) return "atlas.html#m=patrimonio";
  if(perms.includes("ESTOQUE_VER")) return "atlas.html#m=estoque";
  if(perms.includes("EXPEDICAO_VER")) return "atlas.html#m=expedicao";
  if(perms.includes("RELATORIOS_VER")) return "atlas.html#m=relatorios";
  return "atlas.html#m=dashboard";
}

async function buscarUsuarioLoginBDR(db, login){
  const campos = "id,nome,usuario,email,perfil,empresa_id,obra_id,ativo,permissoes,obras_liberadas,foto_url,telefone,cargo,senha_provisoria,trocar_senha,senha_temporaria,auth_user_id,auth_status,owner_sistema";

  let inicioConsulta = relogioLoginBDR();
  let resp = await db
    .from("usuarios_sistema")
    .select(campos)
    .eq("usuario", login)
    .limit(1);

  medirEtapaLoginBDR("consulta por usuário", inicioConsulta);
  if(resp.error) throw resp.error;
  if(resp.data?.[0]) return resp.data[0];

  inicioConsulta = relogioLoginBDR();
  resp = await db
    .from("usuarios_sistema")
    .select(campos)
    .eq("email", login)
    .limit(1);

  medirEtapaLoginBDR("consulta por e-mail", inicioConsulta);
  if(resp.error) throw resp.error;
  return resp.data?.[0] || null;
}

function salvarSessaoAtlas(usuario, login){
  const usuarioSessao = {...usuario};
  delete usuarioSessao.senha;

  localStorage.setItem("usuario_logado", JSON.stringify(usuarioSessao));
  localStorage.setItem("usuarioLogado", JSON.stringify(usuarioSessao));
  localStorage.setItem("perfil_usuario", usuarioSessao.perfil || "");
  localStorage.setItem("bdr_login_cache_em", new Date().toISOString());
  window.AtlasSessao?.registrarLogin();

  if(document.getElementById("lembrar")?.checked){
    localStorage.setItem("bdr_login_lembrado", login);
  }else{
    localStorage.removeItem("bdr_login_lembrado");
  }

  return usuarioSessao;
}

// Somente a tela de login usa estas rotinas. A sessão central permanece intacta.
let bdrLoginEmAndamento = false;

function estadoAuthLoginBDR(usuario){
  return String(usuario?.auth_status || "LEGADO").trim().toUpperCase();
}

function identidadeLoginBDR(id){
  return String(id || "").trim().toLowerCase();
}

// Não guardar dados da conta anterior quando uma nova autenticação começa.
function limparSessaoLoginBDR(){
  try{sessionStorage.removeItem("bdr_diag_login");}catch(_e){}
  for(const chave of [
    "usuario_logado", "usuarioLogado", "perfil_usuario",
    "bdr_login_cache_em", "atlas_sessao_atividade"
  ]){
    localStorage.removeItem(chave);
  }
}

// A senha legada não é solicitada para contas migradas. Revalidar os
// indicadores do cadastro evita usar o caminho legado após uma migração.
async function validarSenhaLegadaLoginBDR(db, usuario, senha){
  const {data, error} = await db.from("usuarios_sistema")
    .select("senha,ativo,auth_status,auth_user_id")
    .eq("id", usuario.id)
    .limit(1);
  if(error) throw error;
  const atual = data?.[0];
  if(!atual || atual.ativo === false || String(atual.ativo).toLowerCase() === "false") return false;
  if(estadoAuthLoginBDR(atual) !== estadoAuthLoginBDR(usuario) ||
     identidadeLoginBDR(atual.auth_user_id) !== identidadeLoginBDR(usuario.auth_user_id)){
    return false;
  }
  return (estadoAuthLoginBDR(atual) === "LEGADO" ||
          estadoAuthLoginBDR(atual) === "AGUARDANDO_ATIVACAO") &&
         String(atual.senha || "") === String(senha);
}

// A consulta remota usa o JWT explícito retornado pelo login. A leitura
// da sessão persistida pode ocorrer em paralelo, mas nenhuma delas basta
// sozinha. Se o SDK renovou o JWT, validar também o token efetivamente salvo.
async function confirmarSessaoLoginBDR(db, authData, identidade){
  const tokenLogin = authData?.session?.access_token;
  if(!tokenLogin || identidadeLoginBDR(authData.session?.user?.id) !== identidade) return null;
  const [leitura, consulta] = await Promise.allSettled([
    db.auth.getSession(),
    db.auth.getUser(tokenLogin)
  ]);
  if(leitura.status !== "fulfilled" || leitura.value?.error) return null;
  const sessao = leitura.value?.data?.session;
  const token = sessao?.access_token;
  if(!token || identidadeLoginBDR(sessao?.user?.id) !== identidade) return null;

  let conta;
  if(token === tokenLogin){
    if(consulta.status !== "fulfilled") return null;
    conta = consulta.value;
  }else{
    // Renovação legítima: a identidade do token armazenado precisa ser
    // confirmada no servidor, não apenas a identidade do token anterior.
    conta = await db.auth.getUser(token);
  }
  if(conta?.error || identidadeLoginBDR(conta?.data?.user?.id) !== identidade) return null;
  return conta.data.user;
}

// Somente o HTML público da página de destino, sem consultar dados,
// antecipar autenticação ou inicializar o painel antes das verificações.
function anteciparPaginaLoginBDR(destino){
  try{
    if(navigator.connection?.saveData || document.visibilityState === "hidden") return;
    const url = new URL(destino, window.location.href);
    if(url.origin !== window.location.origin) return;
    url.hash = "";
    const link = document.createElement("link");
    if(!link.relList?.supports("prefetch")) return;
    link.rel = "prefetch";
    link.href = url.href;
    document.head.appendChild(link);
  }catch(_e){}
}

function medirEtapaLoginBDR(nome, inicio){
  // Apenas durações, disponíveis na gravação Performance do navegador.
  // Nenhuma credencial, token, nome de usuário ou informação pessoal.
  try{performance.measure("BDR login: " + nome, {start:inicio, end:performance.now()});}catch(_e){}
}
function relogioLoginBDR(){
  try{return performance.now();}catch(_e){return 0;}
}

async function fazerLogin(){
  if(bdrLoginEmAndamento) return;
  const loginDigitado = document.getElementById("usuario")?.value.trim();
  const login = loginDigitado?.includes("@") ? loginDigitado.toLowerCase() : loginDigitado;
  const senha = document.getElementById("senha")?.value;

  mostrarMensagemAuth("");
  if(!login || !senha){
    mostrarMensagemAuth("Informe usuário e senha.");
    return;
  }
  if(!bdrEstaOnline()){
    mostrarMensagemAuth("Sem internet. Conecte-se para fazer login.");
    return;
  }
  const db = getClient();
  if(!db?.auth){
    mostrarMensagemAuth("Erro: serviço de autenticação indisponível.");
    return;
  }

  bdrLoginEmAndamento = true;
  const botao = document.querySelector("#formLogin .btn-login");
  const formulario = document.getElementById("formLogin");
  const textoBotao = botao?.textContent;
  if(botao){botao.disabled = true; botao.textContent = "Entrando...";}
  formulario?.setAttribute("aria-busy", "true");
  let redirecionando = false;
  let authIniciado = false;
  let tentativaIniciada = false;
  const inicio = relogioLoginBDR();

  // Em falhas após a autenticação, descartar a sessão parcial. Nenhuma
  // navegação protegida é iniciada enquanto a identidade não for confirmada.
  async function descartarAuth(){
    if(authIniciado){
      try{await db.auth.signOut({scope:"local"});}catch(_e){}
      authIniciado = false;
    }
    if(tentativaIniciada){
      try{limparSessaoLoginBDR();}catch(_e){}
    }
  }

  try{
    let etapa = relogioLoginBDR();
    // Preservar o isolamento da consulta RLS em relação à sessão anterior.
    tentativaIniciada = true;
    limparSessaoLoginBDR();
    // O próprio SDK resolve a sessão antes de encerrar. Evitar uma
    // leitura externa redundante, mantendo o isolamento RLS e o logout.
    const {error: erroSaida} = await db.auth.signOut({scope:"local"});
    medirEtapaLoginBDR("encerrar sessão anterior", etapa);
    if(erroSaida){
      mostrarMensagemAuth("Não foi possível encerrar a sessão anterior. Atualize a página e tente novamente.");
      return;
    }

    etapa = relogioLoginBDR();
    const usuario = await buscarUsuarioLoginBDR(db, login);
    medirEtapaLoginBDR("localizar cadastro", etapa);
    if(!usuario || usuario.ativo === false || String(usuario.ativo).toLowerCase() === "false"){
      mostrarMensagemAuth("Usuário ou senha inválidos.");
      return;
    }

    const status = estadoAuthLoginBDR(usuario);
    const identidade = identidadeLoginBDR(usuario.auth_user_id);
    // Uma conta declarada migrada ou em migração nunca cai no legado
    // por falta de vínculo. Estados desconhecidos também não liberam acesso.
    if(!["ATIVO", "LEGADO", "AGUARDANDO_ATIVACAO"].includes(status) ||
       ((status === "ATIVO" || status === "AGUARDANDO_ATIVACAO") && !identidade) ||
       (status === "LEGADO" && identidade)){
      mostrarMensagemAuth("Cadastro de autenticação incompleto. Procure o administrador.");
      return;
    }
    const migrado = status === "ATIVO";
    let trocaPendenteAuth = null;

    if(migrado){
      if(!String(usuario.email || "").trim()){
        mostrarMensagemAuth("Cadastro de autenticação incompleto. Procure o administrador.");
        return;
      }
      etapa = relogioLoginBDR();
      authIniciado = true;
      const {data:authData, error:authError} = await db.auth.signInWithPassword({
        email: String(usuario.email).trim(),
        password: senha
      });
      medirEtapaLoginBDR("autenticar senha", etapa);
      if(authError || !authData?.user){
        // Uma autenticação rejeitada normalmente não cria sessão.
        // Se a resposta veio parcialmente preenchida, limpar por segurança.
        if(authData?.session || authData?.user) await descartarAuth();
        else authIniciado = false;
        mostrarMensagemAuth("Usuário ou senha inválidos.");
        return;
      }
      if(identidadeLoginBDR(authData.user.id) !== identidade){
        await descartarAuth();
        mostrarMensagemAuth("Identidade de autenticação inválida.");
        return;
      }

      etapa = relogioLoginBDR();
      const conta = await confirmarSessaoLoginBDR(db, authData, identidade);
      medirEtapaLoginBDR("confirmar sessão segura", etapa);
      if(!conta){
        await descartarAuth();
        mostrarMensagemAuth("Sua sessão segura não pôde ser confirmada. Entre novamente.");
        return;
      }
      // Priorizar o metadado confirmado pelo servidor, e nunca um falso
      // local que contradiga uma exigência de troca do servidor.
      const marcador = conta.app_metadata?.atlas_troca_senha_pendente;
      trocaPendenteAuth = typeof marcador === "boolean"
        ? marcador : authData.user.app_metadata?.atlas_troca_senha_pendente;
    }else{
      etapa = relogioLoginBDR();
      const valida = await validarSenhaLegadaLoginBDR(db, usuario, senha);
      medirEtapaLoginBDR("validar acesso legado", etapa);
      if(!valida){
        mostrarMensagemAuth("Usuário ou senha inválidos.");
        return;
      }
    }

    if(migrado && typeof trocaPendenteAuth === "boolean"){
      usuario.trocar_senha = trocaPendenteAuth;
    }
    const exigeTroca = migrado
      ? (trocaPendenteAuth === true ||
         (trocaPendenteAuth !== false && senhaEhTemporariaBDR(usuario)))
      : senhaEhTemporariaBDR(usuario);
    const destino = status === "AGUARDANDO_ATIVACAO" || exigeTroca
      ? "alterar-senha.html" : destinoPadraoBDR(usuario);

    const usuarioSessao = salvarSessaoAtlas(usuario, login);
    anteciparPaginaLoginBDR(destino);
    etapa = relogioLoginBDR();
    // Manter o comportamento original: tentar registrar o último acesso
    // antes de navegar, sem tratar falha de auditoria como senha incorreta.
    // Contas Auth não possuem UPDATE nesta tabela. O Auth registra seu próprio acesso.
    // Preservar a tentativa legada até a migração da auditoria personalizada.
    if(!migrado){
      try{
        await db.from("usuarios_sistema")
          .update({ultimo_login:new Date().toISOString()})
          .eq("id", usuarioSessao.id);
      }catch(_e){}
    }
    medirEtapaLoginBDR("registrar último acesso", etapa);

    medirEtapaLoginBDR("total antes da navegação", inicio);
    // Diagnóstico opt-in: somente durações, para o Owner autenticado.
    try{
      if(new URLSearchParams(location.search).get("diagnostico")==="1" &&
         migrado && Number(usuarioSessao.id)===1 && !exigeTroca){
        const etapas=performance.getEntriesByType("measure")
          .filter(e=>e.name.startsWith("BDR login: ") && e.startTime>=inicio)
          .map(e=>({etapa:e.name.slice(11),ms:Math.round(e.duration)}));
        sessionStorage.setItem("bdr_diag_login",JSON.stringify({marca:localStorage.getItem("bdr_login_cache_em"),etapas}));
      }
    }catch(_e){}
    window.location.replace(destino);
    redirecionando = true;
  }catch(_e){
    await descartarAuth();
    mostrarMensagemAuth("Não foi possível autenticar. Tente novamente.");
  }finally{
    if(!redirecionando){
      bdrLoginEmAndamento = false;
      if(botao){botao.disabled = false;botao.textContent = textoBotao;}
      formulario?.removeAttribute("aria-busy");
    }
  }
}

function verificarLogin(){
  const usuario = localStorage.getItem("usuario_logado") || localStorage.getItem("usuarioLogado");
  if(!usuario){
    window.AtlasSessao?.irLogin();
    return false;
  }
  if(window.top === window) window.AtlasSessao?.iniciar();
  return true;
}

function usuarioLogado(){
  try{
    const usuario = localStorage.getItem("usuario_logado") || localStorage.getItem("usuarioLogado");
    return usuario ? JSON.parse(usuario) : null;
  }catch(_e){
    return null;
  }
}

async function logout(){
  try{
    const db = getClient();
    if(db?.auth) await db.auth.signOut();
  }catch(_e){}

  // Não manter badge privado após saída explícita do usuário.
  try{ window.AtlasBadge?.limpar?.(); }catch(_){ }
  localStorage.removeItem("usuario_logado");
  localStorage.removeItem("usuarioLogado");
  localStorage.removeItem("perfil_usuario");
  localStorage.removeItem("bdr_login_cache_em");
  localStorage.removeItem("atlas_sessao_atividade");
  window.AtlasSessao?.irLogin();
}


/* Sessão central Atlas: inatividade real e identidade Auth, sem pop-ups.
   A janela principal controla o relógio; os módulos em iframe registram
   interações no mesmo relógio. Não alterar o fluxo legado durante a migração. */
(function(){
  'use strict';
  const LIMITE = 2 * 60 * 60 * 1000;
  const CHAVE = 'atlas_sessao_atividade';
  const docs = new WeakSet();
  let iniciado = false, encerrando = false, validacao = null, timer = null;
  let ultimoLogin = null;
  const ler = k => {try{return localStorage.getItem(k);}catch(_){return null;}};
  const sessaoId = () => ler('bdr_login_cache_em') || String(usuarioLogado()?.id || '');
  function atividade(){
    try{const a=JSON.parse(ler(CHAVE)||'null');return a?.login===sessaoId()&&Number.isFinite(a.em)?a.em:null;}catch(_){return null;}
  }
  function salvarAtividade(){
    if(!usuarioLogado()) return;
    try{localStorage.setItem(CHAVE,JSON.stringify({login:sessaoId(),em:Date.now()}));}catch(_){}
  }
  function irLogin(){
    try{window.top.location.replace(new URL('login.html',window.top.location.href).href);}catch(_){window.location.replace('login.html');}
  }
  function expirou(){
    const em=atividade();
    return em!==null && Date.now()-em>=LIMITE;
  }
  async function encerrar(){
    if(window.top!==window){
      try{if(window.top.AtlasSessao)return window.top.AtlasSessao.encerrar();}catch(_){}
    }
    if(encerrando)return;
    encerrando=true;
    clearInterval(timer);
    const login=sessaoId();
    const db=getClient();
    // Remover imediatamente a sessão visual; revogar o refresh token local
    // via SDK quando possível. Não limpar fila offline ou preferências.
    try{window.AtlasBadge?.limpar?.();}catch(_){}
    for(const k of ['usuario_logado','usuarioLogado','perfil_usuario','bdr_login_cache_em',CHAVE]){
      try{localStorage.removeItem(k);}catch(_){}
    }
    try{
      if(db?.auth){
        await Promise.race([db.auth.signOut({scope:'local'}),new Promise(resolve=>setTimeout(resolve,1800))]);
      }
    }catch(_){}
    // Se outro login legítimo já começou em outra aba, não limpar seu token.
    if(!usuarioLogado()&&!ler('bdr_login_cache_em')){
      try{
        const chaveAuth=db?.auth?.storageKey;
        if(typeof chaveAuth==='string'&&/^sb-[a-z0-9]+-auth-token$/.test(chaveAuth))localStorage.removeItem(chaveAuth);
      }catch(_){}
      irLogin();
    }else if(sessaoId()!==login){location.reload();}
  }
  function conferirTempo(){
    if(encerrando)return false;
    if(!usuarioLogado()){irLogin();return false;}
    if(expirou()){void encerrar();return false;}
    return true;
  }
  function anexarDocumento(doc){
    if(!doc||docs.has(doc))return;
    docs.add(doc);
    const interacao=e=>{
      if(!e.isTrusted||doc.hidden||!conferirTempo())return;
      const em=atividade();
      if(em===null||Date.now()-em>=5000)salvarAtividade();
    };
    for(const evento of ['pointerdown','pointermove','keydown','input','wheel','touchstart']){
      doc.addEventListener(evento,interacao,{capture:true,passive:true});
    }
  }
  // getSession já tenta renovar tokens expirados pelo SDK. A renovação
  // explícita é reservada à expiração ou a uma falha de autorização na RPC.
  async function validar({exigirAuth=false,renovar=false}={}){
    if(!conferirTempo())return 'encerrada';
    const u=usuarioLogado();
    const loginAntes=sessaoId();
    const migrado=String(u?.auth_status||'').toUpperCase()==='ATIVO'&&Boolean(u?.auth_user_id);
    if(!migrado&&!exigirAuth)return 'legado';
    if(navigator.onLine===false)return 'offline';
    const db=getClient();
    if(!db?.auth)return 'indisponivel';
    try{
      let {data,error}=await db.auth.getSession();
      if(sessaoId()!==loginAntes)return "indisponivel";
      if(error){
        if(error.status===0||error.status>=500||error.name==='AuthRetryableFetchError'||/fetch|network/i.test(error.message||''))return 'indisponivel';
        if(!migrado)return 'legado';
        await encerrar();return 'encerrada';
      }
      let sessao=data?.session;
      if(sessao&&(renovar||Number(sessao.expires_at||0)*1000<=Date.now())){
        ({data,error}=await db.auth.refreshSession());
        if(sessaoId()!==loginAntes)return "indisponivel";
        if(error){
          if(error.status===0||error.status>=500||error.name==='AuthRetryableFetchError'||/fetch|network/i.test(error.message||''))return 'indisponivel';
          await encerrar();return 'encerrada';
        }
        sessao=data?.session;
      }
      if(!conferirTempo())return 'encerrada';
      if(!sessao?.access_token){
        if(!migrado)return 'legado';
        await encerrar();return 'encerrada';
      }
      if(!u?.auth_user_id||String(sessao.user?.id||'').toLowerCase()!==String(u.auth_user_id).toLowerCase()){
        await encerrar();return 'encerrada';
      }
      return 'valida';
    }catch(_){return 'indisponivel';}
  }
  function verificarSeguro(){
    if(!conferirTempo())return Promise.resolve('encerrada');
    if(!validacao)validacao=validar().finally(()=>{validacao=null;});
    return validacao;
  }
  function iniciar(){
    if(window.top!==window)return Promise.resolve('iframe');
    if(iniciado)return verificarSeguro();
    if(!conferirTempo())return Promise.resolve('encerrada');
    iniciado=true;ultimoLogin=sessaoId();
    if(atividade()===null)salvarAtividade();
    anexarDocumento(document);
    timer=setInterval(()=>{if(conferirTempo()&&!document.hidden)void verificarSeguro();},15000);
    window.addEventListener('focus',()=>void verificarSeguro());
    window.addEventListener('pageshow',()=>void verificarSeguro());
    window.addEventListener('online',()=>void verificarSeguro());
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)void verificarSeguro();});
    window.addEventListener('storage',e=>{
      if(e.key==='bdr_login_cache_em'&&e.newValue&&sessaoId()!==ultimoLogin){location.reload();return;}
      if(e.key==='usuario_logado'||e.key==='usuarioLogado'||e.key===CHAVE||e.key===null)conferirTempo();
    });
    return verificarSeguro();
  }
  window.AtlasSessao={iniciar,anexarDocumento,validar,encerrar,irLogin,conferirTempo,registrarLogin:salvarAtividade};
})();
