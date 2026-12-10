/* Atlas — preparação de leituras autorizadas entre módulos.
 * Somente memória desta janela. Nenhum dado operacional persistido.
 * A RPC e as permissões atuais continuam sendo a fonte oficial.
 */
(function(global){
  "use strict";
  const TTL_PAGINA = 6000;
  const TTL_PERFIL = 30000;
  const ESPERA_PAGINA = 650;
  const CAMPOS_PERFIL = "id,nome,usuario,email,perfil,empresa_id,obra_id,ativo,permissoes,obras_liberadas,foto_url,telefone,cargo,senha_provisoria,trocar_senha,senha_temporaria,auth_user_id,auth_status,owner_sistema";
  const PAGINA_PADRAO = Object.freeze({p_pagina:1,p_busca:"",p_obra:"",p_status:"",p_tipo:"",p_cadastrador:"",p_antigo:false,p_inativos:false});
  let confirmado = null, emConfirmacao = null, antecipado = null, geracao = 0;
  let authObservada = null;
  const EXP_PADRAO=Object.freeze({p_pagina:1,p_limite:30,p_busca:"",p_obra:"TODAS",p_categoria:"TODAS",p_status:"TODOS",p_ordem:"RECENTES"});
  // Apenas operações de leitura explícitas. Não existe proxy genérico de RPC.
  const leituras=new Map();
  const tempos = {perfis:0,perfisCompartilhados:0,paginasPreparadas:0,paginasReutilizadas:0,expedicaoPreparada:0,expedicaoReutilizada:0,destinosConsultados:0,destinosCompartilhados:0};
  const db = () => global.client || global.supabaseClient;
  const uuid = v => String(v || "").trim().toLowerCase();
  const copia = v => JSON.parse(JSON.stringify(v));
  function usuario(){
    try{return JSON.parse(localStorage.getItem("usuario_logado") || localStorage.getItem("usuarioLogado") || "null");}
    catch(_){return null;}
  }
  function contexto(){
    const u=usuario(), marca=localStorage.getItem("bdr_login_cache_em");
    if(!marca || !u?.id || !uuid(u.auth_user_id)) return null;
    return {u, uid:uuid(u.auth_user_id), chave:JSON.stringify([marca,String(u.id),uuid(u.auth_user_id)])};
  }
  function assinatura(u){
    return JSON.stringify([String(u?.id),uuid(u?.auth_user_id),u?.auth_status,u?.ativo,u?.perfil,u?.empresa_id,u?.obra_id,u?.permissoes,u?.obras_liberadas,u?.owner_sistema,u?.trocar_senha,u?.senha_temporaria,u?.senha_provisoria]);
  }
  function limpar(){
    geracao++;
    confirmado=null;
    emConfirmacao=null;
    antecipado=null;
    leituras.clear();
  }
  function contextoIgual(c,g){
    return !!c && g===geracao && contexto()?.chave===c.chave;
  }
  function observarAuth(cliente){
    if(authObservada===cliente) return;
    authObservada=cliente;
    cliente.auth.onAuthStateChange?.((evento,sessao)=>{
      const c=contexto();
      if(evento==="SIGNED_OUT" || (c && uuid(sessao?.user?.id)!==c.uid)) limpar();
    });
  }
  global.addEventListener("storage",e=>{
    if(e.key!==null && !["usuario_logado","usuarioLogado","bdr_login_cache_em"].includes(e.key)) return;
    const c=contexto();
    const chave=confirmado?.chave || emConfirmacao?.chave || antecipado?.chave;
    if(!c || (chave && c.chave!==chave)) limpar();
    else if(confirmado && assinatura(c.u)!==confirmado.assinatura){
      // Mudança de obra/permissão invalida somente a preparação.
      confirmado=null; antecipado=null; leituras.clear();
    }
  });
  global.addEventListener("offline",limpar);
  global.addEventListener("pagehide",limpar);
  async function sessaoValida(cliente,c,g){
    const res=await cliente.auth.getSession();
    if(!contextoIgual(c,g) || res?.error || !res?.data?.session?.access_token ||
       uuid(res?.data?.session?.user?.id)!==c.uid) throw Error("Sessão segura indisponível.");
    return res.data.session;
  }
  async function confirmarPerfil(){
    const c=contexto(), cliente=db();
    const status=String(c?.u?.auth_status || "").trim().toUpperCase();
    if(!c || !cliente?.auth?.getUser || (status && status!=="ATIVO") || navigator.onLine===false)
      throw Error("Acesso seguro ainda não confirmado.");
    observarAuth(cliente);
    if(emConfirmacao?.chave===c.chave){
      tempos.perfisCompartilhados++;
      const resultado=await emConfirmacao.promessa;
      if(contexto()?.chave!==c.chave || assinatura(contexto().u)!==assinatura(resultado)) throw Error("Sessão alterada durante a confirmação.");
      return copia(resultado);
    }
    const g=geracao;
    const tarefa={chave:c.chave,promessa:null};
    emConfirmacao=tarefa;
    tarefa.promessa=(async()=>{
      tempos.perfis++;
      const sessao=await sessaoValida(cliente,c,g);
      const [authResp,cadastroResp]=await Promise.all([
        cliente.auth.getUser(sessao.access_token),
        cliente.from("usuarios_sistema").select(CAMPOS_PERFIL).eq("auth_user_id",c.u.auth_user_id).limit(1)
      ]);
      const conta=authResp?.data?.user, fresco=cadastroResp?.data?.[0];
      if(!contextoIgual(c,g) || authResp?.error || cadastroResp?.error ||
         uuid(conta?.id)!==c.uid || uuid(fresco?.auth_user_id)!==c.uid ||
         String(fresco?.id)!==String(c.u.id) ||
         String(fresco?.auth_status || "").trim().toUpperCase()!=="ATIVO" ||
         fresco?.ativo===false || String(fresco?.ativo).toLowerCase()==="false")
        throw Error("Identidade ou cadastro não confirmado.");
      await sessaoValida(cliente,c,g);
      const marcador=conta.app_metadata?.atlas_troca_senha_pendente;
      if(marcador===true || (marcador!==false && ["senha_provisoria","senha_temporaria","trocar_senha"].some(k=>String(fresco[k]).toLowerCase()==="true")))
        throw Error("Troca de senha obrigatória pendente.");
      const seguro={};
      for(const campo of CAMPOS_PERFIL.split(",")) if(Object.hasOwn(fresco,campo)) seguro[campo]=fresco[campo];
      if(typeof marcador==="boolean") seguro.trocar_senha=marcador;
      const sig=assinatura(seguro);
      if(antecipado && (antecipado.chave!==c.chave || antecipado.assinatura!==sig)) antecipado=null;
      for(const [nome,r] of leituras) if(r.chave!==c.chave || r.assinatura!==sig) leituras.delete(nome);
      localStorage.setItem("usuario_logado",JSON.stringify(seguro));
      localStorage.setItem("usuarioLogado",JSON.stringify(seguro));
      localStorage.setItem("perfil_usuario",seguro.perfil || "");
      confirmado={chave:c.chave,assinatura:sig,em:Date.now()};
      return seguro;
    })();
    try{return copia(await tarefa.promessa);}
    catch(e){if(contextoIgual(c,g)){confirmado=null;antecipado=null;leituras.clear();}throw e;}
    finally{if(emConfirmacao===tarefa) emConfirmacao=null;}
  }
  function perfilPronto(c){
    return !!c && confirmado?.chave===c.chave && confirmado.assinatura===assinatura(c.u) &&
      Date.now()-confirmado.em<=TTL_PERFIL;
  }
  function podePatrimonio(u){
    return global.BDRMenuPermissoes?.temPermissao?.("PATRIMONIO_VER",u)===true;
  }
  function paginaPadrao(params){
    return !!params && Object.keys(params).length===Object.keys(PAGINA_PADRAO).length &&
      Object.keys(PAGINA_PADRAO).every(k=>params[k]===PAGINA_PADRAO[k]);
  }
  function escopoNormal(e){
    if(!e || !e.id || (e.obras!==null && !Array.isArray(e.obras)))return null;
    return JSON.stringify({id:String(e.id),obras:e.obras===null?null:[...new Set(e.obras.map(String))].sort()});
  }
  function paginaValida(data,escopo){
    return !!data && Array.isArray(data.itens) && Array.isArray(data.cadastradores) &&
      Number.isInteger(Number(data.total)) && Number(data.total)>=0 && data.itens.length<=30 &&
      data.itens.every(p=>p && (escopo.obras===null || escopo.obras.includes(String(p.obra_id))));
  }
  async function prepararPatrimonio(){
    const c=contexto(), cliente=db();
    if(navigator.onLine===false || navigator.connection?.saveData || !cliente ||
       !perfilPronto(c) || !podePatrimonio(c.u)) return false;
    if(antecipado?.chave===c.chave && (!antecipado.em || Date.now()-antecipado.em<=TTL_PAGINA))
      return !!(await antecipado.promessa);
    const g=geracao, registro={chave:c.chave,assinatura:assinatura(c.u),em:0,escopo:null,promessa:null};
    antecipado=registro;
    const vigente=()=>antecipado===registro && contextoIgual(c,g) && perfilPronto(contexto()) && assinatura(contexto().u)===registro.assinatura;
    registro.promessa=(async()=>{
      try{
        await sessaoValida(cliente,c,g);
        if(!vigente())return null;
        const [vinculos,pagina]=await Promise.all([
          Number(c.u.id)===1?Promise.resolve({data:[]}):cliente.from("usuario_obras").select("obra_id").eq("usuario_id",c.u.id),
          cliente.rpc("atlas_patrimonio_pagina",{...PAGINA_PADRAO})
        ]);
        if(!vigente() || vinculos.error || pagina.error || !Array.isArray(vinculos.data))return null;
        const escopo={id:String(c.u.id),obras:Number(c.u.id)===1?null:[...new Set(vinculos.data.map(v=>String(v.obra_id)).filter(Boolean))].sort()};
        if(!paginaValida(pagina.data,escopo))return null;
        await sessaoValida(cliente,c,g);
        if(!vigente())return null;
        registro.escopo=escopoNormal(escopo);
        registro.em=Date.now();
        setTimeout(()=>{if(antecipado===registro)antecipado=null;},TTL_PAGINA);
        tempos.paginasPreparadas++;
        return pagina.data;
      }catch(_){return null;}
    })();
    const dados=await registro.promessa;
    if(!dados && antecipado===registro)antecipado=null;
    return !!dados;
  }
  async function consumirPaginaPatrimonio(params,escopo){
    const c=contexto(), registro=antecipado, g=geracao, cliente=db();
    if(!registro || !paginaPadrao(params) || !perfilPronto(c) || !podePatrimonio(c.u) ||
       registro.chave!==c.chave || registro.assinatura!==assinatura(c.u) || navigator.onLine===false) return null;
    let timer;
    try{
      const dados=await Promise.race([registro.promessa,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),ESPERA_PAGINA);})]);
      if(!dados || !registro.em || Date.now()-registro.em>TTL_PAGINA || registro.escopo!==escopoNormal(escopo))return null;
      await sessaoValida(cliente,c,g);
      if(antecipado!==registro || !perfilPronto(contexto()) || assinatura(contexto().u)!==registro.assinatura ||
         Date.now()-registro.em>TTL_PAGINA || !paginaValida(dados,escopo))return null;
      antecipado=null; // Uso único: filtros e atualizações seguintes consultam o servidor.
      tempos.paginasReutilizadas++;
      return copia(dados);
    }catch(_){return null;}
    finally{clearTimeout(timer);if(antecipado===registro)antecipado=null;}
  }
  function podeExpedicao(u){
    return global.BDRMenuPermissoes?.temPermissao?.("EXPEDICAO_VER",u)===true;
  }
  function podeLeitura(nome,u){
    return nome==="expedicao"?podeExpedicao(u):podePatrimonio(u)||podeExpedicao(u);
  }
  function expValida(data,c){
    return !!data && String(data.usuario_id)===String(c.u.id) &&
      Array.isArray(data.itens) && data.itens.length<=30 &&
      Number.isSafeInteger(Number(data.total_filtrado)) && Number(data.total_filtrado)>=0 &&
      Number(data.pagina)===1 && !!data.totais && !!data.filtros;
  }
  function registroValido(nome,r,c){
    return !!r && !!c && leituras.get(nome)===r && contextoIgual(c,r.g) &&
      perfilPronto(c) && r.chave===c.chave && r.assinatura===assinatura(c.u) &&
      podeLeitura(nome,c.u) && navigator.onLine!==false && (!r.em || Date.now()-r.em<=TTL_PAGINA);
  }
  // Para contas restritas, conferir também os vínculos atuais. Uma mudança
  // nessa tabela pode ocorrer sem alterar o cadastro local de permissões.
  async function escopoLeitura(cliente,c){
    if(Number(c.u.id)===1)return "owner";
    const r=await cliente.from("usuario_obras").select("obra_id").eq("usuario_id",c.u.id);
    if(r?.error || !Array.isArray(r?.data))throw Error("Escopo indisponível.");
    return JSON.stringify([...new Set(r.data.map(v=>String(v.obra_id)))].sort());
  }
  function prepararLeitura(nome,{especulativa=true}={}){
    const c=contexto(),cliente=db();
    if(!cliente || !perfilPronto(c) || !podeLeitura(nome,c.u) ||
       navigator.onLine===false || (especulativa&&navigator.connection?.saveData))return null;
    const anterior=leituras.get(nome);
    if(registroValido(nome,anterior,c))return anterior;
    const r={g:geracao,chave:c.chave,assinatura:assinatura(c.u),em:0,promessa:null};
    leituras.set(nome,r);
    r.promessa=(async()=>{
      try{
        await sessaoValida(cliente,c,r.g);
        if(!registroValido(nome,r,contexto()))return null;
        const [resp,escopo]=await Promise.all([
          nome==="expedicao"
            ? cliente.rpc("atlas_expedicao_catalogo_pagina",{...EXP_PADRAO})
            : cliente.rpc("atlas_obras_destino_expedicao"),
          escopoLeitura(cliente,c)
        ]);
        if(resp?.error || !registroValido(nome,r,contexto()))return null;
        if(nome==="expedicao"?!expValida(resp.data,c):!Array.isArray(resp.data))return null;
        await sessaoValida(cliente,c,r.g);
        if(!registroValido(nome,r,contexto()))return null;
        r.escopo=escopo;
        r.em=Date.now();
        setTimeout(()=>{if(leituras.get(nome)===r)leituras.delete(nome);},TTL_PAGINA);
        if(nome==="expedicao")tempos.expedicaoPreparada++;else tempos.destinosConsultados++;
        return resp.data;
      }catch(_){return null;}
    })();
    void r.promessa.then(d=>{if(d===null&&leituras.get(nome)===r)leituras.delete(nome);});
    return r;
  }
  async function prepararExpedicao({especulativa=true}={}){
    const r=prepararLeitura("expedicao",{especulativa});
    return !!r && (await r.promessa)!==null;
  }
  async function prepararDestinos(){
    const r=prepararLeitura("destinos");
    return !!r && (await r.promessa)!==null;
  }
  async function lerPreparacao(nome,r,{reverEscopo=true}={}){
    const c=contexto();
    if(!registroValido(nome,r,c))return null;
    let t;
    try{
      const dados=await Promise.race([r.promessa,new Promise(resolve=>{t=setTimeout(()=>resolve(null),ESPERA_PAGINA);})]);
      if(dados===null || !registroValido(nome,r,contexto()) || !r.em)return null;
      const cliente=db();
      const [,escopo]=await Promise.all([sessaoValida(cliente,c,r.g),reverEscopo?escopoLeitura(cliente,c):Promise.resolve(r.escopo)]);
      if(!registroValido(nome,r,contexto()) || r.escopo!==escopo){
        if(leituras.get(nome)===r)leituras.delete(nome);
        return null;
      }
      return copia(dados);
    }catch(_){return null;}finally{clearTimeout(t);}
  }
  async function consumirPaginaExpedicao(params){
    if(!params || Object.keys(params).length!==Object.keys(EXP_PADRAO).length ||
       !Object.keys(EXP_PADRAO).every(k=>params[k]===EXP_PADRAO[k]))return null;
    const r=leituras.get("expedicao");
    if(!r)return null;
    const dados=await lerPreparacao("expedicao",r);
    if(leituras.get("expedicao")!==r)return null;
    leituras.delete("expedicao");
    if(dados!==null)tempos.expedicaoReutilizada++;
    return dados;
  }
  async function consultarDestinos(){
    const c=contexto(), anterior=leituras.get("destinos");
    const reutilizar=registroValido("destinos",anterior,c);
    const r=reutilizar?anterior:prepararLeitura("destinos",{especulativa:false});
    if(!r)return null;
    // Uma leitura solicitada pelo módulo é aguardada normalmente; só a
    // antecipação especulativa tem espera limitada, evitando travar a entrada.
    if(!reutilizar && (await r.promessa)===null)return null;
    const dados=await lerPreparacao("destinos",r,{reverEscopo:reutilizar});
    if(dados!==null&&reutilizar)tempos.destinosCompartilhados++;
    return dados;
  }
  // Um pedido/movimentação ou alteração de obra invalida a preparação,
  // inclusive requisições que ainda não terminaram.
  function invalidarLeituras(){antecipado=null;leituras.clear();}
  global.AtlasDataEngine=Object.freeze({confirmarPerfil,prepararPatrimonio,consumirPaginaPatrimonio,
    prepararExpedicao,consumirPaginaExpedicao,prepararDestinos,consultarDestinos,invalidarLeituras,
    diagnostico:()=>({...tempos})});
})(window);
