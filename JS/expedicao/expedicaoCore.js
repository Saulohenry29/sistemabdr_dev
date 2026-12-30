/* ATLAS EXPEDIÇÃO 3.2.0 - SEPARAÇÃO GUIADA POR QR */
/* =========================================================
   ATUALIZADO: EXPEDIÇÃO COM OFFLINE BDR
========================================================= */
/* =========================================================
   BDR ERP - EXPEDIÇÃO MARKETPLACE INTERNO
   Catálogo compacto + carrinho + aprovação + reserva + retirada
========================================================= */
var itensCatalogo = window.itensCatalogo || [];
let atlasCatalogoOnline = false;
let atlasCatalogoPronto = false;
let atlasCatalogoTotais = null;
let atlasCatalogoFiltros = null;
let atlasCatalogoCarregando = false;
let atlasCatalogoVersao = 0;
let atlasCargaGeral = null,atlasCargaRevisao=0;
let atlasExpPrimeiraCarga=true,atlasExpMotorCatalogo=null;
function atlasExpMotorCentral(){
  try{
    if(window.parent!==window && window.parent.location.origin===location.origin &&
       new URLSearchParams(location.search).get("atlas")==="1" && localStorage.getItem("bdr_login_cache_em"))
      return window.parent.AtlasDataEngine || null;
  }catch(_){}
  return null;
}
let atlasSnapshotOffline = null;
let atlasSnapshotTimer = null;
let atlasSnapshotGerando = false;
function atlasUsuarioCacheExp(){const id=String(usuarioAtual()?.id||'');return /^[1-9]\d*$/.test(id)?id:'';}
function atlasCacheExpChave(){const id=atlasUsuarioCacheExp();return id?BDR_EXP_CACHE_KEY+':'+id:null;}

var carrinho = window.carrinho || [];
window.carrinho = carrinho;
var pedidos = window.pedidos || [];
var obras = window.obras || [];
var filtroAtual = window.filtroAtual || "TODOS";
var pedidoRetiradaAtual = window.pedidoRetiradaAtual || null;
var pedidoHTML = window.pedidoHTML || null;
var renderizarPedidos = window.renderizarPedidos || null;

/* =========================================================
   OFFLINE BDR - Expedição
   A tela cria solicitações e muda status mesmo sem internet.
========================================================= */

function ir(p){ window.location.href = p; }
function db(){ return window.client || window.supabaseClient || window.clientSupabase || globalThis.client; }

async function bdrExpOnlineReal(){
  if(navigator.onLine === false) return false;

  // V11.1: a fonte de verdade é o teste real do bdrCore.
  // Não deixe bdrOnline() antigo prender a Expedição em offline fantasma.
  if(typeof window.bdrOnlineReal === "function"){
    try{ return await window.bdrOnlineReal(); }catch(e){ return false; }
  }

  if(typeof window.bdrOnline === "function"){
    try{ return window.bdrOnline() !== false; }catch(e){}
  }

  return navigator.onLine !== false;
}

async function bdrExpOfflineReal(){
  return !(await bdrExpOnlineReal());
}

function bdrExpErroInternet(err){
  const msg = String(err?.message || err || "").toLowerCase();
  return msg.includes("failed to fetch") ||
         msg.includes("internet_disconnected") ||
         msg.includes("networkerror") ||
         msg.includes("err_internet") ||
         msg.includes("err_name_not_resolved");
}

const BDR_EXP_CACHE_KEY = "bdr_expedicao_cache_v1";
const BDR_EXP_STATUS_KEY = "bdr_expedicao_status_offline_v1";

// O catálogo online é somente uma página: nunca sobrescreve a base offline com 30 itens.
// A cópia completa é independente, privada por usuário e atualizada no máximo a cada 24h.
function salvarCacheExpedicao(snapshot=null){
  try{
    const chave=atlasCacheExpChave(),uid=atlasUsuarioCacheExp();if(!chave)return;
    const antigo=snapshot||atlasSnapshotOffline||carregarCacheExpedicao();
    if(!antigo||String(antigo.usuario_id)!==uid||!Array.isArray(antigo.itensCatalogo))return;
    localStorage.setItem(chave, JSON.stringify({...antigo,pedidos,obras}));
  }catch(e){}
}
function carregarCacheExpedicao(){
  try{
    const chave=atlasCacheExpChave();if(!chave)return null;
    const c=JSON.parse(localStorage.getItem(chave)||'null');
    return c?.completo===true && String(c.usuario_id)===atlasUsuarioCacheExp() && Array.isArray(c.itensCatalogo)?c:null;
  }catch(e){return null;}
}
function atlasAgendarSnapshotOffline(){
  clearTimeout(atlasSnapshotTimer);
  const uid=atlasUsuarioCacheExp();if(!uid||!atlasCatalogoOnline||atlasSnapshotGerando)return;
  const c=carregarCacheExpedicao();
  if(c&&Date.now()-Date.parse(c.salvo_em)<86400000)return;
  // Carga offline isolada, depois da tela e dos pedidos. Nunca bloqueia o catálogo.
  atlasSnapshotTimer=setTimeout(async()=>{
    if(!atlasCatalogoOnline||navigator.onLine===false||atlasUsuarioCacheExp()!==uid||atlasSnapshotGerando)return;
    atlasSnapshotGerando=true;
    try{
      const sessao=await window.AtlasSessao?.validar({exigirAuth:true});
      if(sessao!=="valida"||atlasUsuarioCacheExp()!==uid)return;
      const lista=await carregarCatalogo();
      if(atlasCatalogoOnline&&atlasUsuarioCacheExp()===uid){
        atlasSnapshotOffline={usuario_id:uid,completo:true,itensCatalogo:lista,salvo_em:new Date().toISOString()};
        salvarCacheExpedicao(atlasSnapshotOffline);
      }
    }catch(e){console.warn('Atlas: cópia offline não atualizada.',e?.message||e);}
    finally{atlasSnapshotGerando=false;}
  },15000);
}

function statusExpOffline(){
  try{ return JSON.parse(localStorage.getItem(BDR_EXP_STATUS_KEY) || "{}"); }
  catch(e){ return {}; }
}

function salvarStatusExpOffline(obj){
  try{ localStorage.setItem(BDR_EXP_STATUS_KEY, JSON.stringify(obj || {})); }catch(e){}
}

function marcarExpPendente(chave, texto){
  const s = statusExpOffline();
  s[chave] = {texto:texto || "⏳ Salvo offline • aguardando internet", data:new Date().toISOString()};
  salvarStatusExpOffline(s);
  aplicarStatusExpTela();
}

function aplicarStatusExpTela(){
  const btn = document.querySelector(".btn-submit");
  const s = statusExpOffline();
  const total = Object.keys(s).length;

  if(btn && total > 0){
    btn.innerHTML = "⏳ Solicitação salva offline";
    btn.style.background = "#f59e0b";
    btn.title = "Existe solicitação aguardando sincronização.";
  }
}

window.addEventListener("bdrOfflineSincronizado", e => {
  if(e.detail?.tipo === "nova_solicitacao" || e.detail?.tipo === "acao_pedido"){
    salvarStatusExpOffline({});
    setTimeout(aplicarStatusExpTela, 200);
  }
});
document.addEventListener("DOMContentLoaded", () => setTimeout(aplicarStatusExpTela, 700));
function valor(id){ return String(document.getElementById(id)?.value || "").trim(); }
function esc(v){ return String(v ?? "").replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c])); }
function usuarioAtual(){ try{ const u=localStorage.getItem("usuario_logado") || localStorage.getItem("usuarioLogado"); return u ? JSON.parse(u) : null; }catch(e){ return null; } }

/* Contexto operacional oficial da Expedição.
   O navegador não lê atlas_usuario_obras diretamente. A obra operacional é
   obtida exclusivamente pela RPC do backend; obras_liberadas permanecem apenas
   como escopo de consulta/permissão. */
let atlasObraOperacionalId = 0;

async function carregarContextoOperacionalExpedicao(){
  const u = usuarioAtual() || {};
  const usuarioId = Number(u.id || u.usuario_id || 0);
  if(!usuarioId || !db()) return 0;

  const { data, error } = await db().rpc("atlas_obra_operacional_expedicao", {
    p_usuario_id: usuarioId
  });

  if(error) throw new Error("Não foi possível carregar a obra operacional da Expedição: " + error.message);

  const linha = Array.isArray(data) ? (data[0] || null) : data;
  atlasObraOperacionalId = Number(linha?.obra_id || 0);
  try{
    if(atlasObraOperacionalId) localStorage.setItem("atlas_expedicao_obra_operacional", String(atlasObraOperacionalId));
    else localStorage.removeItem("atlas_expedicao_obra_operacional");
  }catch(_){}
  return atlasObraOperacionalId;
}

function carregarContextoOperacionalExpedicaoCache(){
  try{ atlasObraOperacionalId = Number(localStorage.getItem("atlas_expedicao_obra_operacional") || 0); }catch(_){ atlasObraOperacionalId = 0; }
  return atlasObraOperacionalId;
}

/* =========================================================
   ATLAS CARRINHO PERSISTENTE POR USUÁRIO
   - Mantém carrinho após F5/fechar navegador
   - Salva separado por usuário logado
   - Limpa somente após enviar solicitação com sucesso
========================================================= */
function chaveCarrinhoExpedicao(){
  const u = usuarioAtual() || {};
  const id = u.id || u.usuario_id || u.email || u.usuario || u.nome || "anonimo";
  return "atlas_carrinho_expedicao_" + String(id).replace(/[^a-zA-Z0-9_@.-]/g, "_");
}

function carregarCarrinhoExpedicaoSalvo(){
  try{
    const chave = chaveCarrinhoExpedicao();
    const antigo = "carrinhoExpedicao";
    let raw = localStorage.getItem(chave);

    // Compatibilidade com versões anteriores do Atlas.
    if(!raw){
      raw = localStorage.getItem(antigo);
    }

    const lista = raw ? JSON.parse(raw) : [];
    carrinho = Array.isArray(lista) ? lista : [];
    window.carrinho = carrinho;

    if(carrinho.length){
      localStorage.setItem(chave, JSON.stringify(carrinho));
    }

    return carrinho;
  }catch(e){
    carrinho = [];
    window.carrinho = carrinho;
    return carrinho;
  }
}

function limparCarrinhoExpedicaoSalvo(){
  try{
    localStorage.removeItem(chaveCarrinhoExpedicao());
    localStorage.removeItem("carrinhoExpedicao");
  }catch(e){}
  carrinho = [];
  window.carrinho = carrinho;
}
function perfil(){ return String(usuarioAtual()?.perfil || "").toUpperCase(); }
function perms(){ return String(usuarioAtual()?.permissoes || "").toUpperCase(); }
function podeTudo(){ return ["MASTER","ADMIN"].includes(perfil()) || perms().includes("VER_TODAS_OBRAS"); }
function podeVerOutras(){ return podeTudo() || perms().includes("VER_ESTOQUE_OUTRAS_OBRAS"); }
function podeSolicitarOutras(){ return podeTudo() || perms().includes("SOLICITAR_OUTRAS_OBRAS"); }
function podeAlmoxarife(){ return ["MASTER","ADMIN","ALMOXARIFE","ALMOXARIFADO"].includes(perfil()); }
function dataBR(d){ if(!d) return "-"; const x=new Date(String(d).replace(" ","T")); return isNaN(x.getTime()) ? String(d) : x.toLocaleString("pt-BR"); }
function normalStatus(s){ s = String(s || "").toUpperCase().replaceAll(" ","_"); if(["DISPONIVEL","NO_ESTOQUE"].includes(s)) return "ESTOQUE"; return s; }
function rotStatus(s){ const m={ESTOQUE:"DISPONÍVEL",DISPONIVEL:"DISPONÍVEL",NO_ESTOQUE:"DISPONÍVEL",EM_USO:"EM USO",MANUTENCAO:"MANUTENÇÃO",BAIXADO:"BAIXADO",QUEBRADO:"QUEBRADO",RESERVADO:"RESERVADO",INDISPONIVEL:"INDISPONÍVEL"}; return m[String(s||"").toUpperCase().replaceAll(" ","_")] || s || "-"; }
function statusClass(s){ return "st-" + String(s || "").toUpperCase().replaceAll(" ","_"); }
function nomeObra(id){ const o=obras.find(x=>String(x.id)===String(id)); return o ? `${o.codigo_obra || "-"} - ${o.nome || "-"}` : "Sem obra"; }
function obraCurta(id, fallback){ const txt = fallback || nomeObra(id); return txt.replace(/^\d+\s*-\s*/,'').slice(0,28); }
function fotoItem(i){ return window.AtlasExpedicaoImagens?.url?.(i) || i.foto_url || i.imagem_url || ""; }
function placeholderIcon(i){ const t = `${i.nome || i.descricao || ""}`.toLowerCase(); if(t.includes("furadeira")||t.includes("parafusadeira")) return "🔩"; if(t.includes("notebook")||t.includes("computador")) return "💻"; if(t.includes("impressora")) return "🖨️"; if(t.includes("solda")) return "⚡"; if(t.includes("capacete")) return "⛑️"; if(t.includes("cadeira")) return "🪑"; return "📦"; }
function carregarTopo(){ const u=usuarioAtual(); document.getElementById("usuarioNome").innerText = u ? "Olá, " + (u.nome || "usuário") : "Olá, usuário"; document.getElementById("usuarioPerfil").innerText = u ? (u.perfil || "-") : "-"; }
/* =========================================================
   TOPBAR OFICIAL ATLAS
   Controlada exclusivamente por JS/atlasTopbar.js.
========================================================= */

function abrirAba(nome, btn){ document.querySelectorAll(".tab").forEach(t=>t.classList.remove("active")); document.getElementById("tab-"+nome)?.classList.add("active"); document.querySelectorAll(".tab-btn").forEach(b=>b.classList.remove("active")); btn?.classList.add("active"); renderizarPedidos(); }
function filtrarStatus(st, btn){ filtroAtual = st; document.querySelectorAll(".chip-exp").forEach(b=>b.classList.remove("active")); btn?.classList.add("active"); renderizarCatalogo(); }

function carregarTudo(tentativaAuth=false){
  if(atlasCargaGeral)return atlasCargaGeral;
  atlasCargaRevisao++;
  atlasCargaGeral=atlasCarregarTudoInterno(tentativaAuth).finally(()=>{atlasCargaGeral=null;});
  return atlasCargaGeral;
}
async function atlasCarregarTudoInterno(tentativaAuth=false){
  if(window.AtlasSessao && !window.AtlasSessao.conferirTempo())return;
  if(!db()){ alert("Supabase não carregado."); return; }

  carregarTopo();
  carregarCarrinhoExpedicaoSalvo();
  clearTimeout(atlasSnapshotTimer);
  atlasSnapshotOffline=null;
  atlasCatalogoPronto=false;
  atlasCatalogoTotais=null;atlasCatalogoFiltros=null;
  atlasCatalogoVersao++;
  atlasCatalogoCarregando=true;
  const gridInicial=document.getElementById('catalogoGrid');
  if(gridInicial){gridInicial.inert=true;gridInicial.setAttribute('aria-busy','true');}

  const onlineReal = await bdrExpOnlineReal();

  if(!onlineReal){
    atlasCatalogoOnline = false;
    atlasCatalogoTotais=null;atlasCatalogoFiltros=null;atlasCatalogoPronto=true;atlasCatalogoCarregando=false;
    carregarContextoOperacionalExpedicaoCache();
    const cache = carregarCacheExpedicao();
    if(cache){
      itensCatalogo = cache.itensCatalogo || [];
      pedidos = cache.pedidos || [];
      obras = cache.obras || [];
      window.itensCatalogo = itensCatalogo;
      window.pedidos = pedidos;
      window.obras = obras;
      renderizarTudo();
      return;
    }

    atlasCatalogoPronto=false;itensCatalogo=[];window.itensCatalogo=itensCatalogo;
    if(gridInicial){gridInicial.replaceChildren();gridInicial.inert=false;gridInicial.removeAttribute('aria-busy');}
    alert("Sem internet e sem cópia offline completa da expedição. Abra com internet e mantenha o módulo aberto para preparar a cópia.");
    return;
  }

  try{
    // A primeira carga na shell confirma o perfil em paralelo à sessão
    // existente. Nenhuma preparação substitui essas verificações.
    const motor=atlasExpPrimeiraCarga&&!tentativaAuth&&usuarioAtual()?.auth_user_id?atlasExpMotorCentral():null;
    const [sessao]=await Promise.all([
      window.AtlasSessao?.validar({exigirAuth:true,renovar:tentativaAuth}),
      motor?.confirmarPerfil ? motor.confirmarPerfil() : Promise.resolve(null)
    ]);
    if(sessao==="encerrada"){itensCatalogo=[];window.itensCatalogo=itensCatalogo;if(gridInicial){gridInicial.replaceChildren();gridInicial.inert=false;gridInicial.removeAttribute("aria-busy");}return;}
    if(sessao==="legado")throw new Error("Esta conta precisa concluir a ativação do acesso seguro para consultar a Expedição.");
    if(sessao!=="valida")throw new Error("Não foi possível confirmar a sessão segura da Expedição. Tente novamente.");
    // Mesmo quando o usuário demora a abrir a Expedição, aproveitar o tempo
    // das consultas de contexto/imagens para adiantar a página padrão.
    if(motor?.prepararExpedicao && [...new URLSearchParams(location.search).keys()].every(k=>k==="atlas") &&
       !valor("buscaCatalogo") && filtroAtual==="TODOS"){
      void motor.prepararExpedicao({especulativa:false}).catch(()=>{});
    }
    // Contexto e nomes de obras são independentes, mas ambos precisam estar
    // validados antes de liberar o catálogo e suas ações.
    const [, ob] = await Promise.all([
      carregarContextoOperacionalExpedicao(),
      (async()=>{
        const dados=await motor?.consultarDestinos?.();
        return dados!==null && dados!==undefined
          ? {data:dados,error:null} : db().rpc("atlas_obras_destino_expedicao");
      })(),
      window.AtlasExpedicaoImagens?.carregar()
    ]);
    if(ob.error) throw ob.error;
    obras = ob.data || [];
    window.obras = obras;

    // Não depende do histórico de pedidos para apresentar o catálogo.
    // carregarCatalogo ainda confere escopo e disponibilidade/reservas.
    atlasCatalogoOnline=true;
    atlasCatalogoPronto=true;
    atlasExpMotorCatalogo=motor;
    atlasExpPrimeiraCarga=false;
    const tarefaCatalogo=renderizarCatalogo(true,true);
    const tarefaPedidos = Promise.all([carregarPedidos(), atlasCarregarRemessasPatrimoniais()]).then(() => {
      window.pedidos = pedidos;
      atualizarKPIs();
      renderizarPedidos();
    });
    // Aguarda ambas terminarem antes de persistir a base completa ou tratar
    // falhas: não deixa tarefas antigas escreverem depois de iniciar retry.
    const resultados = await Promise.allSettled([tarefaCatalogo, tarefaPedidos]);
    const falha = resultados.find(r => r.status === "rejected");
    if(falha) throw falha.reason;
    atualizarKPIs();
    renderizarCarrinho();
    atlasExpUltimaAtualizacao=Date.now();
    salvarCacheExpedicao();
    atlasAgendarSnapshotOffline();
    document.getElementById("atlasExpedicaoErroCarga")?.remove();
  }catch(e){
    if(!tentativaAuth && (e?.code==="42501" || e?.code==="PGRST301" || /permission denied for function atlas_obras_destino_expedicao|jwt expired/i.test(e?.message||""))){
      return atlasCarregarTudoInterno(true);
    }
    if(bdrExpErroInternet(e)){
      atlasCatalogoOnline = false;
      atlasCatalogoTotais=null;atlasCatalogoFiltros=null;atlasCatalogoPronto=true;atlasCatalogoCarregando=false;
      const cache = carregarCacheExpedicao();
      if(cache){
        itensCatalogo = cache.itensCatalogo || [];
        pedidos = cache.pedidos || [];
        obras = cache.obras || [];
        window.itensCatalogo=itensCatalogo;window.pedidos=pedidos;window.obras=obras;
        renderizarTudo();
        return;
      }
    }
    atlasCatalogoPronto=false;atlasCatalogoCarregando=false;atlasCatalogoOnline=false;
    if(gridInicial){gridInicial.replaceChildren();gridInicial.inert=false;gridInicial.removeAttribute('aria-busy');}
    atlasExpedicaoExibirErroCarga(e);
    throw e;
  }
}

function atlasExpedicaoExibirErroCarga(e){
  let aviso=document.getElementById("atlasExpedicaoErroCarga");
  const kpi=document.getElementById("kpiTotal");
  if(!aviso && kpi){
    aviso=document.createElement("div");
    aviso.id="atlasExpedicaoErroCarga";
    aviso.setAttribute("role","status");
    aviso.style.cssText="padding:10px 14px;margin:10px 0;color:#991b1b;background:#fef2f2;border-radius:8px;font-size:13px";
    kpi.closest(".kpi")?.parentElement?.before(aviso);
  }
  if(aviso)aviso.textContent="Não foi possível atualizar a Expedição. "+(e?.message||"Tente novamente.");
  for(const id of ["kpiTotal","kpiEstoque","kpiUso","kpiManutencao","kpiReservado","kpiPedidos"]){
    const el=document.getElementById(id);if(el)el.textContent="—";
  }
}

/* Remessas diretas do Patrimônio: consulta independente dos pedidos comuns.
   O recebimento de RP em trânsito é tratado separadamente dos pedidos PED,
   com a mesma RPC transacional utilizada no módulo Patrimônio. */
let atlasRemessasPatrimoniais = [];
let atlasFiscalRemessasIds = new Set();
let atlasRPReceberIds = new Set();
async function atlasAtualizarRecebimentosRP(){
  atlasRPReceberIds=new Set();
  const {data,error}=await db().rpc('atlas_rp_recebimentos_autorizados');
  if(error)throw error;
  if(!Array.isArray(data))throw new Error('Autorização de recebimento indisponível.');
  atlasRPReceberIds=new Set(data.map(Number));
}
let atlasRemessasErro = "";

let atlasRPFilaCarga=null;
function atlasCarregarRemessasPatrimoniais(){
  if(atlasRPFilaCarga)return atlasRPFilaCarga;
  atlasRPFilaCarga=atlasCarregarRemessasPatrimoniaisInterno().finally(()=>{atlasRPFilaCarga=null;});
  return atlasRPFilaCarga;
}
async function atlasCarregarRemessasPatrimoniaisInterno(){
  let remessas = [], fiscalIds = new Set(), receberIds = new Set(), erroCarga = "";
  try{
    const resultado = await db().from("atlas_patrimonio_remessas")
      .select("*")
      .order("enviado_em", {ascending:false})
      .limit(200);
    if(resultado.error) throw resultado.error;
    remessas = resultado.data || [];
    try{
      const {data,error}=await db().rpc('atlas_rp_recebimentos_autorizados');
      if(error)throw error;
      if(!Array.isArray(data))throw new Error('Autorização de recebimento indisponível.');
      receberIds=new Set(data.map(Number));
      // A fila de recebimento não depende das 200 remessas mais recentes.
      const mapa=new Map(remessas.map(r=>[Number(r.id),r]));
      const faltantes=[...receberIds].filter(id=>!mapa.has(id));
      for(let i=0;i<faltantes.length;i+=100){
        const res=await db().from("atlas_patrimonio_remessas").select("*").in("id",faltantes.slice(i,i+100));
        if(res.error)throw res.error;
        (res.data||[]).forEach(r=>mapa.set(Number(r.id),r));
      }
      remessas=[...mapa.values()];
    }catch(e){erroCarga=String(e.message||e);console.warn('Atlas: recebimentos autorizados indisponíveis',e.message||e);}
    const fiscal=await db().rpc('atlas_rp_fiscal_pendentes');
    if(!fiscal.error&&Array.isArray(fiscal.data)){
      fiscalIds=new Set(fiscal.data.map(r=>Number(r.id)));
      const mapa=new Map(remessas.map(r=>[Number(r.id),r]));
      fiscal.data.forEach(r=>mapa.set(Number(r.id),{...mapa.get(Number(r.id)),...r}));
      remessas=[...mapa.values()];
    }else if(fiscal.error)console.warn('Atlas: fila fiscal indisponível',fiscal.error.message);
    atlasRemessasPatrimoniais=remessas;
    atlasFiscalRemessasIds=fiscalIds;
    atlasRPReceberIds=receberIds;
    atlasRemessasErro=erroCarga;
  }catch(erro){
    atlasRemessasPatrimoniais=[];
    atlasFiscalRemessasIds=new Set();
    atlasRPReceberIds=new Set();
    atlasRemessasErro = String(erro?.message || erro);
    console.error("Atlas Expedição — consulta de remessas patrimoniais:", erro);
  }
}

/* =========================================================
   ATLAS SPRINT 2.8.1 - DISPONIBILIDADE REAL DO CATÁLOGO
   Se um patrimônio/item já foi aprovado/reservado em um pedido,
   ele aparece como RESERVADO mesmo que a tabela patrimonio ainda
   esteja com status ESTOQUE.
========================================================= */
async function aplicarReservasNoCatalogoAtlas(lista){
  try{
    if(!Array.isArray(lista) || !lista.length || !db()) return lista;

    const idsPat = lista
      .filter(i => i.patrimonio_id)
      .map(i => Number(i.patrimonio_id))
      .filter(Boolean);

    const idsProd = lista
      .filter(i => i.produto_id && !i.patrimonio_id)
      .map(i => Number(i.produto_id))
      .filter(Boolean);

    if(!idsPat.length && !idsProd.length) return lista;

    const statusBloqueantes = [
      "PENDENTE",
      "SOLICITADO",
      "APROVADO",
      "RESERVADO",
      "EM_SEPARACAO",
      "AGUARDANDO_RETIRADA",
      "AGUARDANDO_CONFIRMACAO",
      "EM_TRANSITO"
    ];

    /*
      Consulta as reservas ativas pelo próprio estado da Expedição e cruza
      com o catálogo em memória. Assim evitamos enviar milhares de IDs de
      patrimônio/produto na URL do PostgREST.
    */
    const idsPatSet = new Set(idsPat.map(String));
    const idsProdSet = new Set(idsProd.map(String));
    const reservas = [];
    const paginaReservas = 1000;
    let inicioReservas = 0;

    while(true){
      const fimReservas = inicioReservas + paginaReservas - 1;
      const rReservas = await db()
        .from("itens_retirada")
        .select("id,pedido_id,patrimonio_id,produto_id,status,quantidade,obra_destino_id,patrimonio_codigo,patrimonio_nome")
        .in("status", statusBloqueantes)
        .order("id", { ascending:true })
        .range(inicioReservas, fimReservas);

      if(rReservas.error) throw rReservas.error;

      const lote = Array.isArray(rReservas.data) ? rReservas.data : [];
      reservas.push(...lote.filter(r =>
        (r.patrimonio_id && idsPatSet.has(String(r.patrimonio_id))) ||
        (r.produto_id && idsProdSet.has(String(r.produto_id)))
      ));

      if(lote.length < paginaReservas) break;
      inicioReservas += paginaReservas;
    }

    const pedidoIds = [...new Set(reservas.map(r => Number(r.pedido_id)).filter(Boolean))];
    const pedidosMap = {};

    if(pedidoIds.length){
      const rp = await db()
        .from("pedidos_retirada")
        .select("id,codigo,status,obra_nome,obra_destino_id,obra_origem_id,solicitante")
        .in("id", pedidoIds);

      if(rp.error) throw rp.error;
      if(Array.isArray(rp.data)){
        rp.data.forEach(p => pedidosMap[String(p.id)] = p);
      }
    }

    const reservaPorPat = {};
    const reservadoPorProd = {};

    // Uma reserva antiga não pode bloquear um item de pedido já encerrado.
    function pedidoEncerrado(s){return ["RECEBIDO","RECEBIDO_PARCIAL","RECEBIDO_COM_DIVERGENCIA","RECEBIDA","RECEBIDA_DIVERGENCIA","ENTREGUE","RECUSADO","RECUSADA","CANCELADO","CANCELADA","NEGADO","NEGADA"].includes(String(s||"").trim().toUpperCase());}
    reservas.forEach(r => {
      const pedido = pedidosMap[String(r.pedido_id)] || {};
      if(pedidoEncerrado(pedido.status)) return;
      const info = {
        ...r,
        pedido_codigo: pedido.codigo || ("PED-" + r.pedido_id),
        pedido_visual: "PED-" + r.pedido_id,
        pedido_status: pedido.status || r.status,
        solicitante: pedido.solicitante || "-",
        destino_nome: pedido.obra_nome || nomeObra(pedido.obra_destino_id || r.obra_destino_id),
        origem_id: pedido.obra_origem_id || null,
        destino_id: pedido.obra_destino_id || r.obra_destino_id || null
      };

      // Patrimônio é único: uma reserva bloqueia o item inteiro.
      if(r.patrimonio_id && !reservaPorPat[String(r.patrimonio_id)]){
        reservaPorPat[String(r.patrimonio_id)] = info;
      }

      // Estoque comum: soma somente a quantidade comprometida.
      if(r.produto_id){
        const chave = String(r.produto_id);
        const qtdReserva = Math.max(0, Number(r.quantidade || 1));
        reservadoPorProd[chave] = Number(reservadoPorProd[chave] || 0) + qtdReserva;
      }
    });

    return lista.map(i => {
      // PATRIMÔNIO
      if(i.patrimonio_id){
        const res = reservaPorPat[String(i.patrimonio_id)];
        if(!res){
          return {
            ...i,
            qtd_total:1,
            qtd_reservada:0,
            qtd_disponivel:1
          };
        }

        return {
          ...i,
          status:"RESERVADO",
          qtd_total:1,
          qtd_reservada:1,
          qtd_disponivel:0,
          reservado_atlas:true,
          reserva_atlas:res,
          reserva_pedido_id:res.pedido_id,
          reserva_pedido_visual:res.pedido_visual,
          reserva_destino_nome:res.destino_nome,
          reserva_solicitante:res.solicitante
        };
      }

      // ESTOQUE COM QUANTIDADE
      const totalFisico = Math.max(0, Number(i.qtd || i.quantidade || 0));
      const reservado = Math.max(0, Number(reservadoPorProd[String(i.produto_id)] || 0));
      const disponivel = Math.max(0, totalFisico - reservado);

      return {
        ...i,
        status: disponivel > 0 ? "ESTOQUE" : "INDISPONIVEL",
        qtd_total: totalFisico,
        qtd_reservada: reservado,
        qtd_disponivel: disponivel,
        // O campo qtd passa a representar o que ainda pode ser solicitado.
        qtd: disponivel,
        reservado_atlas: reservado > 0,
        indisponivel_atlas: disponivel <= 0
      };
    });

  }catch(e){
    console.warn("Atlas Expedição: falha ao aplicar reservas no catálogo:", e?.message || e);
    throw e;
  }
}

async function atlasBuscarCatalogoSequencial(tabela, statuses, obrasEscopo=null){
  const pagina = 1000;
  const todos = [];
  let inicio = 0;

  while(true){
    const fim = inicio + pagina - 1;
    let consulta=db().from(tabela).select("*").in("status",statuses);
    if(obrasEscopo!==null)consulta=consulta.in("obra_id",obrasEscopo);
    const r=await consulta.order("id",{ascending:false}).range(inicio,fim);

    if(r.error) return {data: todos, error: r.error};

    const lote = r.data || [];
    todos.push(...lote);

    if(lote.length < pagina) break;
    inicio += pagina;
  }

  return {data: todos, error: null};
}

// Mesmo conjunto e ordem da consulta antiga; páginas independentes em lotes
// limitados, sem alterar o contrato da base completa usado pelos filtros.
async function atlasBuscarCatalogoCompleto(tabela, statuses, obrasEscopo=null){
  if(Array.isArray(obrasEscopo)&&!obrasEscopo.length)return {data:[],error:null};
  const pagina = 1000;
  const consultar=(inicio,contar=false)=>{
    let consulta=db().from(tabela).select("*",contar?{count:"exact"}:{}).in("status",statuses);
    if(obrasEscopo!==null)consulta=consulta.in("obra_id",obrasEscopo);
    return consulta.order("id",{ascending:false}).range(inicio,inicio+pagina-1);
  };
  const primeiro = await consultar(0, true);
  if(primeiro.error) return {data:[], error:primeiro.error};
  const todos = [...(primeiro.data || [])];
  const total = primeiro.count;
  if(!Number.isSafeInteger(total) || total < todos.length || todos.length !== Math.min(total, pagina)){
    return atlasBuscarCatalogoSequencial(tabela, statuses, obrasEscopo);
  }
  // Limita a concorrência por tabela; estoque e patrimônio também rodam
  // juntos. Se houver alteração detectável durante a leitura, refaz a carga.
  for(let inicio=pagina; inicio<total; inicio+=pagina*3){
    const offsets=[];
    for(let n=inicio; n<Math.min(total,inicio+pagina*3); n+=pagina) offsets.push(n);
    const lotes=await Promise.all(offsets.map(n=>consultar(n)));
    for(let i=0;i<lotes.length;i++){
      const r=lotes[i];
      if(r.error) return {data:[],error:r.error};
      const lote=r.data||[];
      if(lote.length!==Math.min(pagina,total-offsets[i])) return atlasBuscarCatalogoSequencial(tabela,statuses);
      todos.push(...lote);
    }
  }
  if(todos.length!==total || new Set(todos.map(r=>String(r.id))).size!==todos.length){
    return atlasBuscarCatalogoSequencial(tabela,statuses);
  }
  return {data:todos,error:null};
}

async function carregarCatalogo(){
  const u = usuarioAtual();
  let lista = [];

  // Cópia offline: consulta só as obras autorizadas, sem baixar dados alheios.
  const [vinculos,cadastro]=await Promise.all([
    db().from("usuario_obras").select("obra_id").eq("usuario_id",u.id),
    db().from("usuarios_sistema").select("id,permissoes,owner_sistema,ativo").eq("id",u.id).maybeSingle()
  ]);
  if(vinculos.error)throw vinculos.error;
  if(cadastro.error)throw cadastro.error;
  if(!cadastro.data||cadastro.data.ativo!==true)throw new Error('Escopo offline indisponível.');
  const owner=Number(cadastro.data.id)===1&&cadastro.data.owner_sistema===true;
  const tokens=String(cadastro.data.permissoes||'').toUpperCase().split(/[;,|]/).map(v=>v.trim());
  if(!owner&&!tokens.includes('EXPEDICAO_VER'))throw new Error('Sem permissão de consulta da Expedição.');
  const ids=new Set((vinculos.data||[]).map(v=>String(v.obra_id)).filter(Boolean));
  tokens.forEach(token=>{const match=/^EXPEDICAO_OBRA_([1-9]\d*)$/.exec(token);if(match)ids.add(match[1]);});
  const obrasEscopo=owner?null:[...ids];
  const [pat,est]=await Promise.all([
    atlasBuscarCatalogoCompleto("patrimonio",["ESTOQUE","NO ESTOQUE","DISPONIVEL","EM_USO","MANUTENCAO","RESERVADO"],obrasEscopo),
    atlasBuscarCatalogoCompleto("estoque_produtos",["DISPONIVEL","ESTOQUE","NO ESTOQUE","EM_USO","MANUTENCAO","RESERVADO"],obrasEscopo)
  ]);
  // Uma consulta com erro não deve aparecer como uma base vazia ou parcial.
  if(pat.error) throw pat.error;
  if(est.error) throw est.error;
  if(!pat.error){
    lista.push(...(pat.data || []).map(p=>({
      origem_tabela:"patrimonio", id:p.id, codigo:p.codigo_qr, nome:p.nome_bem || "Patrimônio", descricao:p.nome_bem || "Patrimônio", tipo:"PATRIMONIO",
      status:normalStatus(p.status), qtd:1, obra_id:p.obra_id, empresa_id:p.empresa_id, obra_nome:nomeObra(p.obra_id),
      localizacao:p.localizacao_fisica || p.endereco_codigo || p.localizacao || "-", marca:p.marca, modelo:p.modelo, valor:p.valor_bem, foto_url:p.foto_url,
      estado:p.estado_conservacao || "-", patrimonio_id:p.id, raw:p
    })));
  }

  if(!est.error){
    lista.push(...(est.data || []).map(p=>({
      origem_tabela:"estoque_produtos", id:p.id, codigo:p.codigo, nome:p.descricao || p.produto || "Produto", descricao:p.descricao || p.produto || "Produto", tipo:p.tipo_controle || "CONSUMO",
      status:normalStatus(p.status), qtd:Number(p.quantidade || p.qtd || 0), obra_id:p.obra_id, empresa_id:p.empresa_id, obra_nome:nomeObra(p.obra_id),
      localizacao:p.localizacao_fisica || [p.rua,p.prateleira,p.coluna,p.nivel].filter(Boolean).join("-") || "-", marca:p.marca, modelo:p.modelo, valor:p.valor_unitario, foto_url:p.foto_url,
      estado:p.estado_material || p.condicao || "-", produto_id:p.id, patrimonio_id:p.patrimonio_id, raw:p
    })));
  }

  if(!owner)lista=lista.filter(item=>ids.has(String(item.obra_id||'')));

  // Atlas 2.8.1: antes de renderizar, recalcula disponibilidade real.
  lista = await aplicarReservasNoCatalogoAtlas(lista);

  // Imagem de referência: uma foto compartilhada por marca + modelo.
  if(window.AtlasExpedicaoImagens){
    lista = window.AtlasExpedicaoImagens.aplicar(lista);
  }

  return lista.filter(i => !["BAIXADO","QUEBRADO"].includes(normalStatus(i.status)));
}

async function carregarPedidos({silenciosa=false,valida=()=>true,alterados=null}={}){
  // Realtime fornece somente IDs; os dados e permissões continuam vindo
  // das mesmas consultas autorizadas, nunca do payload de eventos.
  const parcial=Array.isArray(alterados)&&alterados.length>0&&alterados.length<=10;
  let q=db().from("pedidos_retirada").select("*").order("id",{ascending:false});
  const r=await (parcial?q.in("id",alterados):q.limit(300));
  if(r.error){ if(silenciosa)throw r.error; console.warn("Erro pedidos:", r.error.message); pedidos=[]; return; }
  let novos = r.data || [];
  // Exclusão, mudança de visibilidade ou ausência: recompõe a lista autorizada.
  if(parcial&&novos.length!==alterados.length){
    if(!valida())return;
    return carregarPedidos({silenciosa,valida});
  }
  const ids = novos.map(p=>p.id);
  if(ids.length){
    const it = await db().from("itens_retirada").select("*").in("pedido_id", ids);
    if(it.error&&silenciosa)throw it.error;
    const itens = it.data || [];
    const itensPorPedido = new Map();
    for(const item of itens){
      const chave=String(item.pedido_id);
      if(!itensPorPedido.has(chave)) itensPorPedido.set(chave,[]);
      itensPorPedido.get(chave).push(item);
    }
    novos = novos.map(p=>({...p, itens_retirada: itensPorPedido.get(String(p.id)) || []}));
  }

  // Para remessas em trânsito, o papel ORIGEM/DESTINO e a etapa visual
  // vêm da função oficial do banco, não são inferidos por obras_liberadas.
  const usuarioId = Number(usuarioAtual()?.id || usuarioAtual()?.usuario_id || 0);
  const emTransito = novos.filter(p => String(p.status || "").toUpperCase().replaceAll(" ", "_") === "EM_TRANSITO");
  if(usuarioId && emTransito.length){
    const contextos = await Promise.all(emTransito.map(async p => {
      const { data, error } = await db().rpc("atlas_contexto_expedicao", {
        p_pedido_id: Number(p.id),
        p_usuario_id: usuarioId
      });
      if(error) throw new Error(`Falha ao obter contexto da remessa ${p.codigo || p.id}: ${error.message}`);
      return [Number(p.id), Array.isArray(data) ? (data[0] || null) : data];
    }));
    const porPedido = new Map(contextos);
    novos = novos.map(p => ({...p, _atlas_contexto: porPedido.get(Number(p.id)) || null}));
  }
  if(valida()){
    if(parcial){
      const mapa=new Map(pedidos.map(p=>[String(p.id),p]));
      novos.forEach(p=>mapa.set(String(p.id),p));
      novos=[...mapa.values()].sort((a,b)=>Number(b.id)-Number(a.id)).slice(0,300);
    }
    pedidos=novos;window.pedidos=pedidos;
  }
}

function atualizarKPIs(){
  const c=s=>atlasCatalogoOnline?(atlasCatalogoTotais?.[s]??'—'):itensCatalogo.filter(i=>normalStatus(i.status)===s).length;
  const total=atlasCatalogoOnline?(atlasCatalogoTotais?.total??'—'):itensCatalogo.length;
  const valores={kpiTotal:total,kpiEstoque:c('ESTOQUE'),kpiUso:c('EM_USO'),kpiManutencao:c('MANUTENCAO'),kpiReservado:c('RESERVADO'),kpiPedidos:pedidos.length,
    chipTodos:total,chipEstoque:c('ESTOQUE'),chipUso:c('EM_USO'),chipManutencao:c('MANUTENCAO'),chipReservado:c('RESERVADO')};
  Object.entries(valores).forEach(([id,v])=>{const el=document.getElementById(id);if(el)el.innerText=v;});
}

function renderizarTudo(){ atualizarKPIs(); renderizarCatalogo(true); renderizarCarrinho(); renderizarPedidos(); }
function renderizarCatalogo(){
  const grid = document.getElementById("catalogoGrid");
  const busca = valor("buscaCatalogo").toLowerCase();
  let lista = itensCatalogo.filter(i=>{
    const texto = `${i.codigo||""} ${i.nome||""} ${i.descricao||""} ${i.marca||""} ${i.modelo||""} ${i.obra_nome||""} ${i.localizacao||""}`.toLowerCase();
    const st = normalStatus(i.status);
    return texto.includes(busca) && (filtroAtual === "TODOS" || st === filtroAtual);
  });
  if(!lista.length){ grid.innerHTML = `<div class="cart-empty" style="grid-column:1/-1">Nenhum item encontrado.</div>`; return; }
  grid.innerHTML = lista.map(i => cardItem(i)).join("");
}

/* =========================================================
   ATLAS CARRINHO UX - estilo marketplace
   - adiciona sem abrir o modal
   - marca visualmente o card como adicionado
   - sincroniza window/localStorage
   - atualiza contador do topo
========================================================= */
function itemEstaNoCarrinho(item){
  return carrinho.some(c =>
    c.origem_tabela === item.origem_tabela &&
    Number(c.id) === Number(item.id)
  );
}

function sincronizarCarrinhoExpedicao(){
  window.carrinho = carrinho;
  try{
    const json = JSON.stringify(carrinho || []);
    localStorage.setItem(chaveCarrinhoExpedicao(), json);
    // Mantém compatibilidade com versões antigas; pode ser removido no futuro.
    localStorage.setItem("carrinhoExpedicao", json);
  }catch(e){}
  const topo = document.getElementById("cartQtdTopo");
  if(topo) topo.innerText = carrinho.length;
}

function garantirCssCarrinhoAtlas(){
  if(document.getElementById("atlasCarrinhoUxCss")) return;
  const css = document.createElement("style");
  css.id = "atlasCarrinhoUxCss";
  css.textContent = `
    @keyframes atlasPop{
      0%{transform:scale(.86)}
      55%{transform:scale(1.18)}
      100%{transform:scale(1)}
    }
    @keyframes atlasPulse{
      0%{transform:scale(1)}
      45%{transform:scale(1.22)}
      100%{transform:scale(1)}
    }
    .produto-card.produto-no-carrinho{
      border:2px solid #16a34a!important;
      box-shadow:0 8px 24px rgba(22,163,74,.15)!important;
      background:#fff!important;
    }
    .produto-card.produto-reservado-atlas{
      border:2px solid #7c3aed!important;
      box-shadow:0 8px 24px rgba(124,58,237,.12)!important;
    }
    .produto-saldo-atlas{
      margin:6px 0 7px;
      display:grid;
      gap:3px;
      color:#475569;
      font-size:10px;
      font-weight:900;
      line-height:1.25;
    }
    .produto-saldo-atlas strong{color:#0f172a}
    .produto-saldo-atlas .saldo-ok{color:#15803d}
    .produto-saldo-atlas .saldo-reserva{color:#7c3aed}
    .produto-saldo-atlas .saldo-zero{color:#b91c1c}
    .produto-card.produto-indisponivel-atlas{
      border:2px solid #fca5a5!important;
      background:#fffafa!important;
      box-shadow:0 8px 24px rgba(220,38,38,.10)!important;
    }
    .st-INDISPONIVEL{background:#dc2626!important}
    .produto-reserva-atlas{
      margin:4px 0 7px;
      color:#6d28d9;
      font-size:10px;
      font-weight:900;
      line-height:1.2;
      background:#f5f3ff;
      border:1px solid #ddd6fe;
      border-radius:8px;
      padding:4px 6px;
      white-space:nowrap;
      overflow:hidden;
      text-overflow:ellipsis;
    }
    .btn-card-action.adicionado{
      background:#16a34a!important;
      color:#fff!important;
    }
    .btn-card-action.atlas-pop{
      animation:atlasPop .28s ease-out;
    }
    #cartQtdTopo.atlas-pulse, .btn-cart-top.atlas-pulse{
      animation:atlasPulse .32s ease-out;
    }

    .atlas-toast{
      position:fixed;
      right:16px;
      bottom:18px;
      z-index:9999999;
      background:#111827;
      color:#fff;
      padding:10px 13px;
      border-radius:12px;
      box-shadow:0 14px 35px rgba(15,23,42,.25);
      font-size:12px;
      font-weight:900;
      opacity:0;
      transform:translateY(8px);
      transition:.22s ease;
      pointer-events:none;
      max-width:290px;
    }
    .atlas-toast.ativo{opacity:1;transform:translateY(0)}

    .atlas-item-voando{
      position:fixed;
      z-index:2147483646;
      width:48px;
      height:48px;
      border-radius:14px;
      display:flex;
      align-items:center;
      justify-content:center;
      background:#fff;
      border:2px solid #16a34a;
      box-shadow:0 14px 34px rgba(15,23,42,.28);
      font-size:25px;
      pointer-events:none;
      transition:left .48s cubic-bezier(.2,.8,.2,1),
                 top .48s cubic-bezier(.2,.8,.2,1),
                 transform .48s ease,
                 opacity .48s ease;
      transform:scale(1);
      opacity:1;
    }

    .atlas-item-voando.chegou{
      transform:scale(.28) rotate(12deg);
      opacity:.18;
    }

    .produto-card.atlas-card-confirmado{
      animation:atlasCardConfirmado .42s ease-out;
    }

    @keyframes atlasCardConfirmado{
      0%{transform:scale(1)}
      45%{transform:scale(1.035)}
      100%{transform:scale(1)}
    }
  `;
  document.head.appendChild(css);
}


function atlasToast(msg){
  try{
    const texto = String(msg || "").replace(/<br\s*\/?>(?=.)/gi, " — ").replace(/<[^>]+>/g, "").trim();

    // Dentro da shell, a mensagem pertence ao topo global do Atlas.
    if(typeof window.bdrAvisoAtlas === "function"){
      const tipo = /^[✅✔✓]/u.test(texto) ? "success"
        : /^[⚠🔒]/u.test(texto) ? "warning"
        : "info";
      // O aviso global já desenha o ícone correspondente ao tipo.
      const mensagem = texto.replace(/^(?:[✅✔✓⚠🔒ℹ]\uFE0F?\s*)+/u, "").trim();
      return window.bdrAvisoAtlas(mensagem || texto, "Atlas Expedição", tipo, 4200);
    }

    garantirCssCarrinhoAtlas();
    let t = document.getElementById("atlasToastCarrinho");
    if(!t){
      t = document.createElement("div");
      t.id = "atlasToastCarrinho";
      t.className = "atlas-toast";
      document.body.appendChild(t);
    }
    t.textContent = texto;
    t.classList.add("ativo");
    clearTimeout(window.__atlasToastTimer);
    window.__atlasToastTimer = setTimeout(()=>t.classList.remove("ativo"), 1700);
  }catch(e){}
}

function atlasMotionPop(el){
  try{
    if(window.AtlasMotion && typeof window.AtlasMotion.pop === "function") return window.AtlasMotion.pop(el);
    if(!el) return;
    el.classList.remove("atlas-pop");
    void el.offsetWidth;
    el.classList.add("atlas-pop");
    setTimeout(()=>el.classList.remove("atlas-pop"), 350);
  }catch(e){}
}

function atlasMotionPulse(el){
  try{
    if(window.AtlasMotion && typeof window.AtlasMotion.pulse === "function") return window.AtlasMotion.pulse(el);
    if(!el) return;
    el.classList.remove("atlas-pulse");
    void el.offsetWidth;
    el.classList.add("atlas-pulse");
    setTimeout(()=>el.classList.remove("atlas-pulse"), 380);
  }catch(e){}
}

function animarCarrinhoTopo(){
  atlasMotionPulse(document.getElementById("cartQtdTopo"));
  atlasMotionPulse(document.querySelector(".btn-cart-top"));
}

function animarBotaoItem(origem,id){
  setTimeout(()=>{
    const sel = `.btn-card-action[data-origem="${String(origem).replace(/"/g,'\\"')}"][data-id="${Number(id)}"]`;
    atlasMotionPop(document.querySelector(sel));
  }, 30);
}


function animarItemAteCarrinho(item){
  try{
    garantirCssCarrinhoAtlas();

    const seletor =
      `.btn-card-action[data-origem="${String(item?.origem_tabela || "").replace(/"/g,'\\"')}"]` +
      `[data-id="${Number(item?.id || 0)}"]`;

    const botaoOrigem = document.querySelector(seletor);
    const cardOrigem = botaoOrigem?.closest(".produto-card");
    const carrinhoTopo = document.querySelector(".btn-cart-top");

    if(!botaoOrigem || !carrinhoTopo){
      animarCarrinhoTopo();
      return;
    }

    const origem = botaoOrigem.getBoundingClientRect();
    const destino = carrinhoTopo.getBoundingClientRect();

    const voador = document.createElement("div");
    voador.className = "atlas-item-voando";
    voador.textContent = placeholderIcon(item || {});
    voador.style.left = (origem.left + origem.width / 2 - 24) + "px";
    voador.style.top = (origem.top + origem.height / 2 - 24) + "px";

    document.body.appendChild(voador);
    cardOrigem?.classList.add("atlas-card-confirmado");

    requestAnimationFrame(()=>{
      requestAnimationFrame(()=>{
        voador.style.left = (destino.left + destino.width / 2 - 24) + "px";
        voador.style.top = (destino.top + destino.height / 2 - 24) + "px";
        voador.classList.add("chegou");
      });
    });

    setTimeout(()=>{
      voador.remove();
      cardOrigem?.classList.remove("atlas-card-confirmado");
      animarCarrinhoTopo();
    }, 520);
  }catch(e){
    animarCarrinhoTopo();
  }
}


/* =========================================================
   ATLAS 3.1.9 - REGRAS DE SOLICITAÇÃO
========================================================= */
function atlasMesmaObraOrigemDestino(item, obraDestinoId){
  const u = usuarioAtual() || {};
  const origem = String(item?.obra_id || "");
  const destino = String(obraDestinoId || u?.obra_id || "");
  return !!origem && !!destino && origem === destino;
}

async function atlasResolverObraDestinoUsuario(){
  const u = usuarioAtual() || {};
  const usuarioId = Number(u.id || u.usuario_id || 0);
  const obraCadastro = Number(u.obra_id || 0);

  if(usuarioId){
    const rel = await db()
      .from("usuario_obras")
      .select("obra_id")
      .eq("usuario_id", usuarioId)
      .limit(20);

    if(rel.error) throw rel.error;

    const obrasUsuario = [...new Set(
      (rel.data || []).map(r => Number(r.obra_id || 0)).filter(Boolean)
    )];

    if(obrasUsuario.length === 1) return obrasUsuario[0];
    if(obraCadastro && obrasUsuario.includes(obraCadastro)) return obraCadastro;

    // Mais de uma relação sem obra principal definida é ambígua: não adivinha destino.
    if(obrasUsuario.length > 1) return 0;
  }

  return obraCadastro || 0;
}

function atlasQtdMaximaItem(item){
  if(!item) return 1;
  if(item.origem_tabela === "patrimonio" || item.patrimonio_id) return 1;
  const qtd = Number(
    item.qtd_disponivel ??
    item.qtd ??
    item.quantidade ??
    0
  );
  return Number.isFinite(qtd) && qtd > 0 ? qtd : 0;
}

function atualizarQtdCarrinho(origem,id,valorNovo){
  const item = carrinho.find(c =>
    c.origem_tabela === origem && Number(c.id) === Number(id)
  );
  if(!item) return;

  const max = atlasQtdMaximaItem(item);
  let qtd = Number(String(valorNovo).replace(",", "."));

  if(!Number.isFinite(qtd) || qtd <= 0) qtd = 1;
  if(qtd > max) qtd = max;

  item.quantidade_solicitada = qtd;
  sincronizarCarrinhoExpedicao();
  renderizarCarrinho();
}
window.atualizarQtdCarrinho = atualizarQtdCarrinho;

function cardItem(i){
  garantirCssCarrinhoAtlas();

  const st = normalStatus(i.status);
  const noCarrinho = itemEstaNoCarrinho(i);
  const ehPatrimonio = !!i.patrimonio_id;
  const total = ehPatrimonio ? 1 : Number(i.qtd_total ?? i.qtd ?? 0);
  const reservado = ehPatrimonio ? Number(i.qtd_reservada || 0) : Number(i.qtd_reservada || 0);
  const disponivel = ehPatrimonio
    ? Number(i.qtd_disponivel ?? (st === "ESTOQUE" ? 1 : 0))
    : Number(i.qtd_disponivel ?? i.qtd ?? 0);

  const semDisponibilidade = disponivel <= 0 || st === "INDISPONIVEL";
  const acao = noCarrinho
    ? "fa-check"
    : semDisponibilidade
      ? "fa-lock"
      : st === "ESTOQUE"
        ? "fa-cart-shopping"
        : st === "EM_USO"
          ? "fa-eye"
          : st === "MANUTENCAO"
            ? "fa-wrench"
            : "fa-lock";

  const cls = noCarrinho
    ? "ok adicionado"
    : semDisponibilidade
      ? "block"
      : st === "ESTOQUE"
        ? "ok"
        : st === "EM_USO"
          ? "info"
          : "block";

  const tituloAcao = noCarrinho
    ? "No carrinho • clique para remover"
    : semDisponibilidade
      ? "Indisponível"
      : st === "ESTOQUE"
        ? "Adicionar ao carrinho"
        : st === "EM_USO"
          ? "Registrar interesse"
          : "Indisponível";

  const foto = fotoItem(i);

  let saldoInfo = "";
  if(ehPatrimonio){
    saldoInfo = i.reservado_atlas
      ? `<div class="produto-reserva-atlas">🔒 ${esc(i.reserva_pedido_visual || 'Reservado')} • ${esc(obraCurta(null, i.reserva_destino_nome || 'Destino'))}</div>`
      : `<div class="produto-saldo-atlas"><span class="saldo-ok">1 disponível</span></div>`;
  }else{
    saldoInfo = `
      <div class="produto-saldo-atlas">
        <span><strong>${total}</strong> em estoque</span>
        ${reservado > 0 ? `<span class="saldo-reserva">${reservado} reservado(s)</span>` : ""}
        <span class="${disponivel > 0 ? "saldo-ok" : "saldo-zero"}">${disponivel} disponível(is)</span>
      </div>`;
  }

  return `<div class="produto-card
      ${noCarrinho ? 'produto-no-carrinho' : ''}
      ${ehPatrimonio && i.reservado_atlas ? 'produto-reservado-atlas' : ''}
      ${semDisponibilidade ? 'produto-indisponivel-atlas' : ''}"
      onclick="abrirDetalhe('${i.origem_tabela}',${i.id})">

    <button
      class="btn-card-action ${cls}"
      data-origem="${esc(i.origem_tabela)}"
      data-id="${Number(i.id)}"
      onclick="event.stopPropagation();acaoItem('${i.origem_tabela}',${i.id})"
      title="${tituloAcao}">
      <i class="fa-solid ${acao}"></i>
    </button>

    <div class="produto-foto">
      ${foto
        ? `<img src="${esc(foto)}" onerror="this.outerHTML='<div class=placeholder>${placeholderIcon(i)}</div>'">`
        : `<div class="placeholder">${placeholderIcon(i)}</div>`
      }
      <div class="hover-detalhe">👁 Ver detalhes</div>
    </div>

    <div class="produto-info">
      <div class="produto-nome">${esc(i.nome)}</div>
      <div class="produto-obra">📍 ${esc(obraCurta(i.obra_id,i.obra_nome))}</div>
      ${saldoInfo}
      <div class="produto-rodape">
        <span class="badge-status ${statusClass(i.reservado_atlas ? "RESERVADO" : (semDisponibilidade ? "INDISPONIVEL" : st))}">
          ${i.reservado_atlas ? "RESERVADO" : (semDisponibilidade ? "INDISPONÍVEL" : rotStatus(st))}
        </span>
        <span class="produto-qtd">${ehPatrimonio ? "1 unid" : disponivel + " disp."}</span>
      </div>
    </div>
  </div>`;
}

function buscarItem(origem,id){
  if(!atlasCatalogoPronto||atlasCatalogoCarregando)return undefined;
  return itensCatalogo.find(i=>i.origem_tabela===origem && Number(i.id)===Number(id));
}
function acaoItem(origem,id){
  const item = buscarItem(origem,id);
  if(!item) return;
  const st=normalStatus(item.status);

  // Marketplace Atlas: clicou no check, remove do carrinho.
  if(itemEstaNoCarrinho(item)){
    removerCarrinho(origem,id);
    animarCarrinhoTopo();
    return;
  }

  if(atlasMesmaObraOrigemDestino(item)){
    atlasToast("ℹ Este item já pertence à sua obra/setor.");
    return;
  }

  const disponivel = Number(item.qtd_disponivel ?? item.qtd ?? 0);

  if(st === "INDISPONIVEL" || disponivel <= 0){
    atlasToast("🔒 Indisponível<br><small>Não há quantidade disponível para solicitar.</small>");
    return;
  }

  if(st === "ESTOQUE") addCarrinho(item);
  else if(st === "EM_USO") addInteresse(item);
  else atlasToast("ℹ Item indisponível para solicitação no momento.");
}
function addCarrinho(item){
  if(itemEstaNoCarrinho(item)) return;

  animarItemAteCarrinho(item);

  carrinho.push({...item, tipo_solicitacao:"RETIRADA", quantidade_solicitada:1});
  sincronizarCarrinhoExpedicao();
  renderizarCarrinho();
  renderizarCatalogo();
  animarBotaoItem(item.origem_tabela,item.id);
}
function addInteresse(item){
  if(itemEstaNoCarrinho(item)) return;

  animarItemAteCarrinho(item);

  carrinho.push({...item, tipo_solicitacao:"INTERESSE", quantidade_solicitada:1});
  sincronizarCarrinhoExpedicao();
  renderizarCarrinho();
  renderizarCatalogo();
  animarBotaoItem(item.origem_tabela,item.id);
}
function removerCarrinho(origem,id){
  carrinho = carrinho.filter(c=>!(
    c.origem_tabela===origem && Number(c.id)===Number(id)
  ));

  sincronizarCarrinhoExpedicao();
  renderizarCarrinho();
  renderizarCatalogo();
  animarCarrinhoTopo();
}
function renderizarCarrinho(){
  sincronizarCarrinhoExpedicao();
  const box=document.getElementById("cartItens");
  const q1=document.getElementById("cartQtd"); if(q1) q1.innerText=carrinho.length;
  const q2=document.getElementById("cartResumoItens"); if(q2) q2.innerText=carrinho.length;
  const q3=document.getElementById("cartResumoObras"); if(q3) q3.innerText=new Set(carrinho.map(c=>String(c.obra_id||""))).size;
  if(!carrinho.length){ box.innerHTML=`<div class="cart-empty">Carrinho vazio.</div>`; return; }
  box.innerHTML = carrinho.map(i=>{
    const max = atlasQtdMaximaItem(i);
    const permiteQtd = i.origem_tabela === "estoque_produtos" && !i.patrimonio_id;
    const qtdAtual = Number(i.quantidade_solicitada || 1);

    return `<div class="cart-item">
      <div class="cart-img">${fotoItem(i)?`<img src="${esc(fotoItem(i))}">`:placeholderIcon(i)}</div>
      <div class="cart-info">
        <strong>${esc(i.nome)}</strong>
        <span>${esc(obraCurta(i.obra_id,i.obra_nome))} • ${i.tipo_solicitacao==='INTERESSE'?'Interesse':'Retirada'}</span>
        ${permiteQtd ? `
          <label style="display:flex;align-items:center;gap:7px;margin-top:7px;font-size:11px;font-weight:900;color:#334155">
            Quantidade:
            <input
              type="number"
              min="1"
              max="${max}"
              step="1"
              value="${qtdAtual}"
              style="width:86px;height:34px;border:1px solid #cbd5e1;border-radius:9px;padding:0 8px;font-size:16px;font-weight:900"
              onchange="atualizarQtdCarrinho('${i.origem_tabela}',${i.id},this.value)"
            >
            <small>de ${max}</small>
          </label>` :
          `<div style="margin-top:6px;font-size:11px;font-weight:900;color:#334155">Quantidade: 1</div>`
        }
      </div>
      <button class="cart-remove" onclick="removerCarrinho('${i.origem_tabela}',${i.id})"><i class="fa-solid fa-trash"></i></button>
    </div>`;
  }).join("");
}


/* =========================================================
   ATLAS SPRINT 2.4 - MODAL DO CARRINHO
   Corrige botão superior do carrinho e mantém UX Marketplace.
========================================================= */
function abrirModalCarrinho(){
  try{
    sincronizarCarrinhoExpedicao?.();
    renderizarCarrinho?.();
  }catch(e){}

  const modal = document.getElementById("modalCarrinho");
  if(!modal){
    console.warn("Atlas Expedição: modalCarrinho não encontrado.");
    return;
  }
  modal.classList.add("ativo");

  try{
    const painel = modal.querySelector(".modal") || modal;
    atlasMotionPop?.(painel);
  }catch(e){}
}

function fecharModalCarrinho(){
  document.getElementById("modalCarrinho")?.classList.remove("ativo");
}

window.abrirModalCarrinho = abrirModalCarrinho;
window.fecharModalCarrinho = fecharModalCarrinho;


async function validarDisponibilidadeAtualCarrinhoAtlas(){
  const statusBloqueantes = [
    "APROVADO",
    "RESERVADO",
    "EM_SEPARACAO",
    "AGUARDANDO_RETIRADA",
    "AGUARDANDO_CONFIRMACAO",
    "EM_TRANSITO"
  ];

  for(const item of carrinho){
    // Patrimônio: exclusivo
    if(item.patrimonio_id){
      const { data, error } = await db()
        .from("itens_retirada")
        .select("id")
        .eq("patrimonio_id", item.patrimonio_id)
        .in("status", statusBloqueantes)
        .limit(1);

      if(error) throw error;

      if(Array.isArray(data) && data.length){
        return {
          ok:false,
          item,
          mensagem:"Este patrimônio acabou de ser reservado por outro pedido."
        };
      }

      continue;
    }

    // Estoque: saldo físico menos todas as reservas ativas
    if(item.produto_id){
      const produto = await db()
        .from("estoque_produtos")
        .select("id,quantidade")
        .eq("id", item.produto_id)
        .maybeSingle();

      if(produto.error) throw produto.error;

      const totalFisico = Math.max(
        0,
        Number(produto.data?.quantidade ?? item.qtd_total ?? item.quantidade ?? 0)
      );

      const reservas = await db()
        .from("itens_retirada")
        .select("quantidade")
        .eq("produto_id", item.produto_id)
        .in("status", statusBloqueantes);

      if(reservas.error) throw reservas.error;

      const reservado = (reservas.data || []).reduce(
        (soma, r) => soma + Math.max(0, Number(r.quantidade || 1)),
        0
      );

      const disponivel = Math.max(0, totalFisico - reservado);
      const solicitado = Math.max(0, Number(item.quantidade_solicitada || 1));

      if(solicitado > disponivel){
        return {
          ok:false,
          item,
          solicitado,
          disponivel,
          mensagem:
            "Quantidade indisponível para " + (item.nome || "o item") + ". " +
            "Solicitado: " + solicitado + ". Disponível agora: " + disponivel + "."
        };
      }
    }
  }

  return {ok:true};
}

async function enviarSolicitacao(){
  if(!carrinho.length){
    atlasToast("ℹ Adicione itens ao carrinho.");
    return;
  }

  const u = usuarioAtual();
  let obraDestinoIdUsuario = 0;

  try{
    obraDestinoIdUsuario = await atlasResolverObraDestinoUsuario();
  }catch(e){
    console.warn("Atlas Expedição: não foi possível consultar a obra vinculada ao usuário.", e?.message || e);
    atlasToast("⚠ Não foi possível consultar sua obra de destino agora. Tente novamente.");
    return;
  }

  if(!obraDestinoIdUsuario){
    atlasToast("⚠ Não foi possível determinar uma única obra de destino para seu usuário.");
    return;
  }

  const itemMesmaObra = carrinho.find(i => atlasMesmaObraOrigemDestino(i, obraDestinoIdUsuario));
  if(itemMesmaObra){
    atlasToast("ℹ " + esc(itemMesmaObra.nome || "Item") + " já pertence à sua obra.");
    return;
  }

  const qtdInvalida = carrinho.find(i => {
    const qtd = Number(i.quantidade_solicitada || 1);
    return !Number.isFinite(qtd) || qtd <= 0 || qtd > atlasQtdMaximaItem(i);
  });
  if(qtdInvalida){
    atlasToast("⚠ Confira a quantidade solicitada de " + esc(qtdInvalida.nome || "item") + ".");
    return;
  }

  try{
    const validacaoAtual = await validarDisponibilidadeAtualCarrinhoAtlas();

    if(!validacaoAtual.ok){
      atlasToast("🔒 " + esc(validacaoAtual.mensagem || "Item indisponível."));
      await carregarTudo();
      return;
    }
  }catch(e){
    console.warn("Atlas: falha ao validar saldo atual:", e?.message || e);
    atlasToast("⚠ Não foi possível confirmar o saldo agora. Tente novamente.");
    return;
  }

  const grupos = {};
  carrinho.forEach(i => {
    const k = String(i.obra_id || "SEM_ORIGEM");
    if(!grupos[k]) grupos[k] = [];
    grupos[k].push(i);
  });

  /* =========================================================
     OFFLINE: guarda solicitação inteira
  ========================================================= */
  if(!(await bdrExpOnlineReal())){
    if(typeof salvarOffline !== "function") throw new Error("offlineQueue.js não carregado. Não foi possível salvar solicitação offline.");
    await salvarOffline("nova_solicitacao", "pedidos_retirada", {
      grupos,
      solicitante:u?.nome || "Usuário",
      obraDestinoId:obraDestinoIdUsuario,
      obraNome:nomeObra(obraDestinoIdUsuario),
      observacao:valor("obsSolicitacao") || "Solicitação criada offline."
    });

    limparCarrinhoExpedicaoSalvo();
    if(document.getElementById("obsSolicitacao")) document.getElementById("obsSolicitacao").value = "";
    renderizarCarrinho();

    marcarExpPendente("nova_solicitacao_" + Date.now(), "⏳ Solicitação salva offline • aguardando internet");
    alert("📦 Sem internet. Solicitação salva no aparelho e será enviada quando a internet voltar.");
    return;
  }

  for(const origemId of Object.keys(grupos)){
    const itens=grupos[origemId];
    const codigo="EXP-"+new Date().getFullYear()+"-"+String(Date.now()).slice(-6)+"-"+Math.floor(Math.random()*99);
    const obraDestinoId = obraDestinoIdUsuario;

    const pedido = {
      codigo,
      status:"SOLICITADO",
      solicitante:u?.nome||"Usuário",
      usuario_criacao:u?.nome||"Usuário",
      obra_id:obraDestinoId,
      obra_destino_id:obraDestinoId,
      obra_nome:nomeObra(obraDestinoId),
      obra_origem_id:origemId==="SEM_ORIGEM"?null:Number(origemId),
      observacao:valor("obsSolicitacao") || "Solicitação criada pelo catálogo interno."
    };

    const r=await db().from("pedidos_retirada").insert([pedido]).select().single();
    if(r.error){ alert("Erro ao criar solicitação: "+r.error.message); return; }

    const itensPayload=itens.map(i=>({
      pedido_id:r.data.id,
      patrimonio_id:i.patrimonio_id || (i.origem_tabela==="patrimonio"?i.id:null),
      produto_id:i.produto_id || (i.origem_tabela==="estoque_produtos"?i.id:null),
      patrimonio_codigo:i.codigo,
      patrimonio_nome:i.nome,
      endereco_codigo:i.localizacao,
      obra_origem_id:i.obra_id || null,
      obra_destino_id:obraDestinoId,
      status:i.tipo_solicitacao==="INTERESSE"?"INTERESSE":"PENDENTE",
      quantidade:Number(i.quantidade_solicitada || 1),
      reservado:i.tipo_solicitacao==="INTERESSE" ? false : true,
      estoque_reservado:i.tipo_solicitacao==="INTERESSE" ? false : true,
      data_reserva:i.tipo_solicitacao==="INTERESSE" ? null : new Date().toISOString(),
      usuario_reserva:i.tipo_solicitacao==="INTERESSE" ? null : (u?.nome || "Usuário")
    }));

    const ri=await db().from("itens_retirada").insert(itensPayload);
    if(ri.error){ alert("Pedido criado, mas erro nos itens: "+ri.error.message); return; }

    // A criação do pedido precisa concluir o fluxo oficial de histórico e notificação.
    // O Workflow continua lazy: é carregado somente quando a primeira solicitação exige essa etapa.
    if((!window.AtlasWorkflow || typeof AtlasWorkflow.notificarOrigemPedidoCriado !== "function")
      && window.AtlasExpedicaoLoader?.modulo){
      try{ await window.AtlasExpedicaoLoader.modulo("workflow"); }catch(e){
        console.warn("Atlas Expedição: Workflow não pôde ser carregado para concluir a solicitação.", e?.message || e);
      }
    }

    if(window.AtlasWorkflow && typeof AtlasWorkflow.notificarOrigemPedidoCriado === "function"){
      try{
        await AtlasWorkflow.notificarOrigemPedidoCriado(r.data.id);
      }catch(e){
        console.warn("AtlasWorkflow: falha ao notificar origem:", e?.message || e);
      }
    }else{
      await hist(r.data.id,null,"SOLICITADO",`Solicitação criada por ${u?.nome||"Usuário"}.`);
      await notificarGestao("Nova solicitação de expedição", `${u?.nome||"Usuário"} solicitou ${itens.length} item(ns) de ${nomeObra(origemId)}.`, "expedicao.html?aba=solicitacoes");
    }
  }

  limparCarrinhoExpedicaoSalvo();
  sincronizarCarrinhoExpedicao();
  if(document.getElementById("obsSolicitacao")) document.getElementById("obsSolicitacao").value="";
  renderizarCarrinho();
  renderizarCatalogo();
  fecharModalCarrinho();
  atlasToast("✅ Solicitação enviada com sucesso.");
  await carregarTudo();
}
async function hist(pedidoId, anterior, novo, obs){ try{ const u=usuarioAtual(); await db().from("historico_pedidos_retirada").insert([{pedido_id:pedidoId,status_anterior:anterior,status_novo:novo,usuario:u?.nome||"Sistema",observacao:obs}]); }catch(e){} }
async function notificarGestao(titulo,mensagem,link){
  try{
    const us=await db().from("usuarios_sistema").select("usuario,nome,permissoes").ilike("permissoes","%RECEBER_NOTIFICACOES_GESTAO%");
    const rows=(us.data||[]).map(u=>({titulo,mensagem,modulo:"EXPEDICAO",usuario_destino:u.usuario,link,lida:false,criado_em:new Date().toISOString()}));
    if(rows.length) await db().from("bdr_notificacoes").insert(rows);
  }catch(e){ console.warn("Notificação gestão não enviada:",e.message); }
}
function lista(id, arr){ const el=document.getElementById(id); if(!el) return; if(!arr.length){ el.innerHTML=`<div class="cart-empty">Nenhum registro encontrado.</div>`; return; } el.innerHTML=arr.map(p=>pedidoHTML(p)).join(""); }
async function autorizar(id){
  const payload = {status:"EM_SEPARACAO"};

  if(!(await bdrExpOnlineReal())){
    await salvarOffline("acao_pedido", "pedidos_retirada", {
      id,
      payload,
      historico:{
        pedido_id:id,
        status_anterior:"AGUARDANDO_AUTORIZACAO",
        status_novo:"EM_SEPARACAO",
        usuario:usuarioAtual()?.nome || "Sistema",
        observacao:"Solicitação aprovada offline."
      }
    });
    alert("📦 Aprovação salva offline.");
    return;
  }

  await db().from("pedidos_retirada").update(payload).eq("id",id);
  await hist(id,"AGUARDANDO_AUTORIZACAO","EM_SEPARACAO","Solicitação aprovada.");
  await carregarTudo();
}
async function negar(id){
  const motivo=prompt("Motivo da negativa:")||"Negado";
  const payload = {status:"NEGADO", motivo_recusa:motivo};

  if(!(await bdrExpOnlineReal())){
    await salvarOffline("acao_pedido", "pedidos_retirada", {
      id,
      payload,
      historico:{
        pedido_id:id,
        status_anterior:"AGUARDANDO_AUTORIZACAO",
        status_novo:"NEGADO",
        usuario:usuarioAtual()?.nome || "Sistema",
        observacao:motivo
      }
    });
    alert("📦 Negativa salva offline.");
    return;
  }

  await db().from("pedidos_retirada").update(payload).eq("id",id);
  await hist(id,"AGUARDANDO_AUTORIZACAO","NEGADO",motivo);
  await carregarTudo();
}

async function iniciarSeparacaoAtlas(id){
  try{
    document.querySelectorAll(`button[onclick*="${id}"]`).forEach(btn => { btn.disabled = true; btn.innerText = "Iniciando..."; });
    if(window.AtlasWorkflow?.iniciarSeparacao){
      await window.AtlasWorkflow.iniciarSeparacao(id);
    }else{
      await db().from("pedidos_retirada").update({status:"EM_SEPARACAO"}).eq("id",id);
      await hist(id,"RESERVADO","EM_SEPARACAO","Separação iniciada pelo almoxarifado.");
    }
    fecharModalDetalhe?.();
    await carregarTudo();
    if(typeof window.bdrCarregarNotificacoes === "function") await window.bdrCarregarNotificacoes();
  }catch(e){
    alert("Erro ao iniciar separação: " + (e?.message || e));
  }
}
window.iniciarSeparacaoAtlas = iniciarSeparacaoAtlas;

async function abrirSeparacaoGuiadaAtlas(id){
  try{
    if(!window.AtlasExpedicaoLoader?.modulo){
      throw new Error("Carregador da Expedição não está disponível.");
    }

    await window.AtlasExpedicaoLoader.modulo("scanner");

    if(!window.AtlasSeparacaoQR?.abrir){
      throw new Error("Módulo de Separação Guiada não foi carregado.");
    }

    fecharModalDetalhe?.();
    return await window.AtlasSeparacaoQR.abrir(Number(id));
  }catch(e){
    console.error("Atlas Expedição: falha ao abrir separação guiada", e);
    if(window.AtlasModal?.erro){
      window.AtlasModal.erro("Não foi possível iniciar a separação guiada: " + (e?.message || e));
    }else{
      alert("Não foi possível iniciar a separação guiada: " + (e?.message || e));
    }
    return false;
  }
}
window.abrirSeparacaoGuiadaAtlas = abrirSeparacaoGuiadaAtlas;

async function reservar(id){
  if(!(await bdrExpOnlineReal())){
    await salvarOffline("acao_pedido", "pedidos_retirada", {
      id,
      payload:{status:"AGUARDANDO_RETIRADA"},
      itensPayload:{status:"RESERVADO"},
      historico:{
        pedido_id:id,
        status_anterior:"EM_SEPARACAO",
        status_novo:"AGUARDANDO_RETIRADA",
        usuario:usuarioAtual()?.nome || "Sistema",
        observacao:"Itens reservados offline e aguardando retirada."
      }
    });
    alert("📦 Reserva salva offline.");
    return;
  }

  await db().from("pedidos_retirada").update({status:"AGUARDANDO_RETIRADA"}).eq("id",id);
  await db().from("itens_retirada").update({status:"RESERVADO"}).eq("pedido_id",id);
  await hist(id,"EM_SEPARACAO","AGUARDANDO_RETIRADA","Itens separados e aguardando retirada/transporte.");
  await carregarTudo();
}
async function abrirRetirada(id){
  pedidoRetiradaAtual=id;

  const modal=document.getElementById("modalRetirada");
  const motorista=document.getElementById("retMotorista");
  const veiculo=document.getElementById("retVeiculo");
  const placa=document.getElementById("retPlaca");
  const resumo=document.getElementById("retResumoTransporte");

  if(motorista) motorista.value="";
  if(veiculo) veiculo.value="";
  if(placa) placa.value="";
  if(resumo){ resumo.style.display="none"; resumo.innerHTML=""; }

  try{
    const {data:romaneio}=await db()
      .from("romaneios")
      .select("numero_romaneio,numero_nfe,motorista,placa,transportadora,status")
      .eq("pedido_id",id)
      .maybeSingle();

    if(romaneio){
      if(motorista) motorista.value=romaneio.motorista||"";
      if(placa) placa.value=romaneio.placa||"";
      if(veiculo) veiculo.value=romaneio.transportadora||"";

      if(resumo){
        const partes=[
          romaneio.numero_romaneio ? `ROM ${romaneio.numero_romaneio}` : "",
          romaneio.numero_nfe ? `NF-e ${romaneio.numero_nfe} ✓` : "",
          romaneio.motorista ? `Motorista: ${esc(romaneio.motorista)}` : "",
          romaneio.placa ? `Placa: ${esc(romaneio.placa)}` : ""
        ].filter(Boolean);
        if(partes.length){
          resumo.innerHTML=partes.join(" &nbsp;•&nbsp; ");
          resumo.style.display="block";
        }
      }
    }
  }catch(_){
    // O envio continua disponível para preenchimento manual se não houver snapshot.
  }

  modal?.classList.add("ativo");
  if(!motorista?.value) motorista?.focus();
  else if(!placa?.value) placa?.focus();
  else if(!veiculo?.value) veiculo?.focus();
}
function fecharModalRetirada(){ document.getElementById("modalRetirada").classList.remove("ativo"); pedidoRetiradaAtual=null; }
async function confirmarRetiradaModal(){
  const id=pedidoRetiradaAtual;
  if(!id) return;

  if(!valor("retMotorista")){
    alert("Informe o motorista/responsável.");
    return;
  }

  const payload = {
    status:"EM_TRANSITO",
    motorista_nome:valor("retMotorista"),
    veiculo_placa:valor("retPlaca"),
    transportadora:valor("retVeiculo"),
    data_saida_cd:new Date().toISOString(),
    usuario_saida_cd:usuarioAtual()?.nome||"Usuário"
  };

  const obs = `Retirado por ${valor("retMotorista")} • ${valor("retPlaca")}`;

  if(!(await bdrExpOnlineReal())){
    await salvarOffline("acao_pedido", "pedidos_retirada", {
      id,
      payload,
      historico:{
        pedido_id:id,
        status_anterior:"AGUARDANDO_RETIRADA",
        status_novo:"EM_TRANSITO",
        usuario:usuarioAtual()?.nome || "Sistema",
        observacao:obs
      }
    });
    fecharModalRetirada();
    alert("📦 Retirada salva offline.");
    return;
  }

  await db().from("pedidos_retirada").update(payload).eq("id",id);
  await hist(id,"AGUARDANDO_RETIRADA","EM_TRANSITO",obs);
  fecharModalRetirada();
  await carregarTudo();
}

/* =========================================================
   ATLAS 3.1.12 - SELETOR DE QUANTIDADE ANTES DO CARRINHO
========================================================= */
function normalizarQtdEscolhidaAtlas(item, valor){
  const max = atlasQtdMaximaItem(item);
  let qtd = Number(String(valor ?? 1).replace(",", "."));

  if(!Number.isFinite(qtd) || qtd < 1) qtd = 1;
  if(qtd > max) qtd = max;

  return qtd;
}

function ajustarQtdDetalheAtlas(delta){
  const input = document.getElementById("atlasQtdDetalhe");
  if(!input) return;

  const origem = input.dataset.origem;
  const id = Number(input.dataset.id);
  const item = buscarItem(origem, id);
  if(!item) return;

  const atual = Number(input.value || 1);
  input.value = normalizarQtdEscolhidaAtlas(item, atual + Number(delta || 0));
}

function adicionarDetalheAoCarrinhoAtlas(origem,id){
  const item = buscarItem(origem,id);
  if(!item) return;

  if(itemEstaNoCarrinho(item)){
    fecharModalDetalhe();
    abrirModalCarrinho();
    return;
  }

  if(atlasMesmaObraOrigemDestino(item)){
    atlasToast("ℹ Este item já pertence à sua obra/setor.");
    return;
  }

  const disponivel = atlasQtdMaximaItem(item);
  if(disponivel <= 0 || normalStatus(item.status) === "INDISPONIVEL"){
    atlasToast("🔒 Indisponível<br><small>Não há quantidade disponível para solicitar.</small>");
    return;
  }

  let qtd = 1;
  if(item.origem_tabela === "estoque_produtos" && !item.patrimonio_id){
    const input = document.getElementById("atlasQtdDetalhe");
    qtd = normalizarQtdEscolhidaAtlas(item, input?.value || 1);
  }

  carrinho.push({
    ...item,
    tipo_solicitacao:"RETIRADA",
    quantidade_solicitada:qtd
  });

  sincronizarCarrinhoExpedicao();
  renderizarCarrinho();
  renderizarCatalogo();
  animarBotaoItem(item.origem_tabela,item.id);
  animarCarrinhoTopo();
  fecharModalDetalhe();

  atlasToast(
    "✔ Adicionado ao carrinho<br><small>" +
    esc(item.nome || item.descricao || "Item") +
    " • Qtd: " + qtd + "</small>"
  );
}

window.normalizarQtdEscolhidaAtlas = normalizarQtdEscolhidaAtlas;
window.ajustarQtdDetalheAtlas = ajustarQtdDetalheAtlas;
window.adicionarDetalheAoCarrinhoAtlas = adicionarDetalheAoCarrinhoAtlas;

function abrirDetalhe(origem,id){
  const i = buscarItem(origem,id);
  if(!i) return;

  const ehPatrimonio = !!i.patrimonio_id || i.origem_tabela === "patrimonio";
  const total = ehPatrimonio ? 1 : Number(i.qtd_total ?? i.quantidade ?? i.qtd ?? 0);
  const reservado = ehPatrimonio ? Number(i.qtd_reservada || 0) : Number(i.qtd_reservada || 0);
  const disponivel = ehPatrimonio
    ? Number(i.qtd_disponivel ?? (normalStatus(i.status) === "ESTOQUE" ? 1 : 0))
    : Number(i.qtd_disponivel ?? i.qtd ?? 0);

  const semDisponibilidade = disponivel <= 0 || normalStatus(i.status) === "INDISPONIVEL";
  const jaNoCarrinho = itemEstaNoCarrinho(i);

  const seletorQtd = (!ehPatrimonio && !semDisponibilidade)
    ? `
      <div style="margin-top:14px;padding:13px;border:1px solid #dbeafe;background:#eff6ff;border-radius:14px">
        <div style="font-size:12px;font-weight:950;color:#1e3a8a;margin-bottom:8px">
          Escolha a quantidade
        </div>

        <div style="display:flex;align-items:center;gap:9px">
          <button
            type="button"
            onclick="ajustarQtdDetalheAtlas(-1)"
            style="width:40px;height:40px;border:1px solid #bfdbfe;border-radius:11px;background:#fff;color:#1d4ed8;font-size:21px;font-weight:950;cursor:pointer"
          >−</button>

          <input
            id="atlasQtdDetalhe"
            data-origem="${esc(i.origem_tabela)}"
            data-id="${Number(i.id)}"
            type="number"
            min="1"
            max="${disponivel}"
            step="1"
            value="1"
            oninput="this.value=normalizarQtdEscolhidaAtlas(buscarItem(this.dataset.origem,Number(this.dataset.id)),this.value)"
            style="width:90px;height:42px;border:1px solid #93c5fd;border-radius:11px;padding:0 10px;text-align:center;font-size:18px;font-weight:950;color:#0f172a"
          >

          <button
            type="button"
            onclick="ajustarQtdDetalheAtlas(1)"
            style="width:40px;height:40px;border:1px solid #bfdbfe;border-radius:11px;background:#fff;color:#1d4ed8;font-size:21px;font-weight:950;cursor:pointer"
          >+</button>

          <span style="font-size:11px;font-weight:900;color:#475569">
            de ${disponivel} disponíveis
          </span>
        </div>
      </div>`
    : "";

  const resumoSaldo = ehPatrimonio
    ? `<div class="det-line"><b>Disponibilidade:</b> ${disponivel > 0 ? "1 disponível" : "Indisponível"}</div>`
    : `
      <div class="det-line"><b>Quantidade total:</b> ${total}</div>
      <div class="det-line"><b>Reservado:</b> ${reservado}</div>
      <div class="det-line"><b>Disponível:</b> ${disponivel}</div>`;

  let acaoHtml = "";
  if(jaNoCarrinho){
    acaoHtml = `<button class="btn-ok" onclick="fecharModalDetalhe();abrirModalCarrinho()">Ver no carrinho</button>`;
  }else if(semDisponibilidade){
    acaoHtml = `<button class="btn-ok" style="background:#94a3b8;cursor:not-allowed" disabled>Indisponível</button>`;
  }else if(normalStatus(i.status) === "ESTOQUE"){
    acaoHtml = `<button class="btn-ok" onclick="adicionarDetalheAoCarrinhoAtlas('${i.origem_tabela}',${i.id})">Adicionar ao carrinho</button>`;
  }else if(normalStatus(i.status) === "EM_USO"){
    acaoHtml = `<button class="btn-ok" onclick="acaoItem('${i.origem_tabela}',${i.id});fecharModalDetalhe()">Registrar interesse</button>`;
  }

  document.getElementById("modalTitulo").innerText = i.nome;
  document.getElementById("modalConteudo").innerHTML = `
    <div class="modal-grid">
      <div class="modal-img">
        ${fotoItem(i)
          ? `<img src="${esc(fotoItem(i))}">`
          : `<div style="font-size:70px">${placeholderIcon(i)}</div>`
        }
      </div>

      <div>
        <div class="det-line"><b>Código:</b> ${esc(i.codigo||"-")}</div>
        <div class="det-line"><b>Obra atual:</b> ${esc(nomeObra(i.obra_id))}</div>
        <div class="det-line"><b>Status:</b> <span class="badge-status ${statusClass(normalStatus(i.status))}">${rotStatus(i.status)}</span></div>
        ${resumoSaldo}
        <div class="det-line"><b>Localização:</b> ${esc(i.localizacao||"-")}</div>
        <div class="det-line"><b>Marca/Modelo:</b> ${esc(i.marca||"-")} / ${esc(i.modelo||"-")}</div>
        <div class="det-line"><b>Estado:</b> ${esc(i.estado||"-")}</div>

        ${window.AtlasExpedicaoImagens?.gerenciadorHtml?.(i) || ""}

        ${seletorQtd}

        <br>
        ${acaoHtml}
      </div>
    </div>`;

  document.getElementById("modalDetalhe").classList.add("ativo");
  window.AtlasGaleria?.montarExpedicao(document.querySelector("#modalConteudo .modal-img"),i,fotoItem(i));
}
function fecharModalDetalhe(){ document.getElementById("modalDetalhe").classList.remove("ativo"); }


window.carregarTudo = carregarTudo;
window.BDRExpedicao = {
  carregarTudo,
  get itensCatalogo(){ return itensCatalogo; },
  get pedidos(){ return pedidos; },
  get obras(){ return obras; },
  get carrinho(){ return carrinho; }
};

/* =========================================================
   ATUALIZAÇÃO EM TEMPO REAL DA EXPEDIÇÃO
   - pedidos_retirada é a fonte de verdade para mudança de etapa
   - um único canal por sessão
   - recarrega somente enquanto o módulo Expedição estiver aberto
   - debounce evita várias cargas durante a mesma transação
========================================================= */
let atlasExpedicaoRealtimeTimer = null;
let atlasExpUltimaAtualizacao=0,atlasExpAtualizacaoPendente=false,atlasExpAtualizacaoEmCurso=false;
let atlasExpPedidosAlterados=new Set(),atlasExpReconciliarPedidos=false;

function atlasExpedicaoModuloAtivo(){
  try{
    if(!document.querySelector("#tab-catalogo, #tab-solicitacoes, #tab-transito, #tab-receber, #tab-historico"))return false;
    if(window.parent!==window){
      const frame=window.frameElement;
      return frame?.dataset?.modulo==="expedicao" && frame.classList.contains("atlas-active");
    }
    const paramsHash=new URLSearchParams(String(window.location.hash||"").replace(/^#/,""));
    const paramsSearch=new URLSearchParams(window.location.search||"");
    const modulo=paramsHash.get("m")||paramsSearch.get("m");
    return modulo==="expedicao"||(!modulo&&String(window.location.pathname||"").toLowerCase().endsWith("/expedicao.html"));
  }catch(_){return false;}
}

function atlasExpedicaoErroAcesso(e){
  return ["42501","PGRST301","PGRST302"].includes(String(e?.code))||[401,403].includes(Number(e?.status));
}
function atlasExpedicaoPodeAtualizar(){
  return atlasExpedicaoModuloAtivo()&&!document.hidden&&navigator.onLine!==false&&
    atlasCatalogoOnline&&atlasCatalogoPronto&&!atlasCatalogoCarregando&&!atlasCargaGeral&&
    !atlasExpAtualizacaoEmCurso&&atlasExpedicaoInterfaceLivre();
}
function atlasExpedicaoInterfaceLivre(){
  return !document.querySelector('.modal-bg.ativo,.modal.ativo,[aria-modal="true"]:not([hidden])')&&
    !document.activeElement?.matches?.('input,textarea,select,[contenteditable="true"]');
}
async function atlasExpedicaoAtualizarSilencioso(){
  if(!atlasExpAtualizacaoPendente || !atlasExpedicaoModuloAtivo() || document.hidden)return;
  if(!atlasExpedicaoPodeAtualizar())return;
  atlasExpAtualizacaoEmCurso=true;
  atlasExpAtualizacaoPendente=false;
  const alterados=atlasExpReconciliarPedidos?null:[...atlasExpPedidosAlterados];
  atlasExpReconciliarPedidos=false;atlasExpPedidosAlterados.clear();
  const uid=atlasUsuarioCacheExp();
  const marca=localStorage.getItem('bdr_login_cache_em'),revisao=atlasCargaRevisao;
  const valida=()=>uid===atlasUsuarioCacheExp()&&marca===localStorage.getItem('bdr_login_cache_em')&&
    revisao===atlasCargaRevisao&&atlasExpedicaoModuloAtivo()&&!document.hidden&&!atlasCargaGeral&&atlasExpedicaoInterfaceLivre();
  try{
    if(await window.AtlasSessao?.validar({exigirAuth:true})!=="valida")return;
    if(!valida()){atlasExpAtualizacaoPendente=true;return;}
    // Atualiza apenas pedidos e a página atual do catálogo. Não recarrega
    // obra operacional, imagens de referência nem carrinho persistido.
    await carregarPedidos({silenciosa:true,valida,alterados});
    if(!valida()){atlasExpAtualizacaoPendente=true;return;}
    atualizarKPIs();renderizarPedidos();
    await renderizarCatalogo(true,true,true);
    if(valida())atlasExpUltimaAtualizacao=Date.now();
    else atlasExpAtualizacaoPendente=true;
  }catch(e){
    if(uid!==atlasUsuarioCacheExp()||marca!==localStorage.getItem('bdr_login_cache_em')||revisao!==atlasCargaRevisao)return;
    if(atlasExpedicaoErroAcesso(e)){
      atlasCatalogoPronto=false;atlasCatalogoOnline=false;itensCatalogo=[];pedidos=[];
      window.itensCatalogo=itensCatalogo;window.pedidos=pedidos;
      document.getElementById('catalogoGrid')?.replaceChildren();
      renderizarPedidos();atlasExpedicaoExibirErroCarga(e);
    }else atlasExpAtualizacaoPendente=true;
  }
  finally{
    atlasExpAtualizacaoEmCurso=false;
    if(atlasExpAtualizacaoPendente)atlasExpReconciliarPedidos=true;
  }
}
function atlasExpedicaoAgendarAtualizacaoRealtime(payload){
  atlasExpMotorCentral()?.invalidarLeituras?.();
  const id=Number(payload?.new?.id);
  if(["INSERT","UPDATE"].includes(payload?.eventType)&&Number.isSafeInteger(id)&&id>0){
    atlasExpPedidosAlterados.add(id);
    if(atlasExpPedidosAlterados.size>10){atlasExpReconciliarPedidos=true;atlasExpPedidosAlterados.clear();}
  }else atlasExpReconciliarPedidos=true;
  atlasExpAtualizacaoPendente=true;
  if(!atlasExpedicaoModuloAtivo()||document.hidden)return;
  clearTimeout(atlasExpedicaoRealtimeTimer);
  atlasExpedicaoRealtimeTimer=setTimeout(()=>void atlasExpedicaoAtualizarSilencioso(),350);
}
function atlasExpedicaoAoAtivar(){
  if(!atlasExpedicaoModuloAtivo()||document.hidden)return;
  if(Date.now()-atlasExpUltimaAtualizacao>15000){
    atlasExpAtualizacaoPendente=true;atlasExpReconciliarPedidos=true;
  }
  void atlasExpedicaoAtualizarSilencioso();
}
window.addEventListener("atlas:ativar",atlasExpedicaoAoAtivar);
window.addEventListener("atlas:desativar",()=>clearTimeout(atlasExpedicaoRealtimeTimer));

let atlasRPSyncEmCurso=false,atlasRPSyncTimer=null,atlasRPSyncPendente=false;
function atlasRPFilaAssinatura(){
  return JSON.stringify([atlasRemessasPatrimoniais,[...atlasRPReceberIds].sort(),[...atlasFiscalRemessasIds].sort(),atlasRemessasErro]);
}
async function atlasSincronizarFilaRP(){
  if(!atlasExpedicaoModuloAtivo()||document.hidden||navigator.onLine===false)return;
  if(atlasRPSyncEmCurso){atlasRPSyncPendente=true;return;}
  atlasRPSyncEmCurso=true;
  try{
    if(atlasCargaGeral)await atlasCargaGeral;
    if(!atlasExpedicaoModuloAtivo()||document.hidden||navigator.onLine===false)return;
    const antes=atlasRPFilaAssinatura();
    await atlasCarregarRemessasPatrimoniais();
    if(atlasExpedicaoModuloAtivo()&&!document.hidden&&antes!==atlasRPFilaAssinatura())renderizarPedidos();
  }catch(e){console.warn("Atlas RP: falha na atualização automática",e?.message||e);}
  finally{
    atlasRPSyncEmCurso=false;
    if(atlasRPSyncPendente){
      atlasRPSyncPendente=false;
      if(atlasExpedicaoModuloAtivo()&&!document.hidden)setTimeout(atlasSincronizarFilaRP,150);
    }
  }
}
function atlasIniciarSyncRP(){
  if(atlasRPSyncTimer!==null)return;
  atlasRPSyncTimer=setInterval(()=>{
    void atlasSincronizarFilaRP();
    if(atlasExpAtualizacaoPendente)void atlasExpedicaoAtualizarSilencioso();
  },8000);
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)void atlasSincronizarFilaRP();});
  window.addEventListener("focus",()=>void atlasSincronizarFilaRP());
  window.addEventListener("atlas:ativar",()=>void atlasSincronizarFilaRP());
  window.addEventListener("atlas:rp-notificacao",()=>void atlasSincronizarFilaRP());
}
function atlasExpedicaoIniciarRealtime(){
  atlasIniciarSyncRP();
  const banco = db();
  if(!banco?.channel) return;

  // O shell mantém scripts carregados ao trocar de módulo. Reaproveita um
  // único canal global e nunca acumula subscriptions ao voltar à Expedição.
  if(window.__atlasExpedicaoRealtimeChannel) return;

  const canal = banco
    .channel("atlas-expedicao-pedidos")
    .on(
      "postgres_changes",
      { event:"*", schema:"public", table:"pedidos_retirada" },
      atlasExpedicaoAgendarAtualizacaoRealtime
    )
    .subscribe(status => {
      window.__atlasExpedicaoRealtimeStatus = status;
    });

  window.__atlasExpedicaoRealtimeChannel = canal;
}

function bdrExpedicaoIniciarSeguro(){
  setTimeout(() => {
    carregarTudo()
      .then(() => atlasExpedicaoIniciarRealtime())
      .catch(e => console.warn("BDR Expedição: falha ao carregar:", e?.message || e));
  }, 100);
}

if(document.readyState === "loading"){
  document.addEventListener("DOMContentLoaded", bdrExpedicaoIniciarSeguro);
}else{
  bdrExpedicaoIniciarSeguro();
}

window.addEventListener("online", async () => {
  try{ window.bdrResetOnlineReal?.(); }catch(e){}
  try{await carregarTudo();}catch(e){console.warn("BDR Expedição: falha ao reconectar:",e?.message||e);}
});



/* =========================================================
   BDR ESC GLOBAL
   ESC fecha modal, usuário e notificações.
========================================================= */
document.addEventListener("keydown", function(e){
  if(e.key !== "Escape") return;

  document.querySelectorAll(
    ".modal-bg.ativo, .modal.ativo, .dropdown-user.ativo, .notif-dropdown.ativo"
  ).forEach(function(el){
    el.classList.remove("ativo");
  });
});



/* =========================================================
   ATLAS 3.1.10.1 - QUANTIDADE GLOBAL ENTRE MÓDULOS
   Corrige badgeQuantidadeAtlas indisponível no modal Separação.
========================================================= */
function quantidadeItemAtlasGlobal(i){
  const qtd = Number(i?.quantidade || i?.quantidade_solicitada || 1);
  return Number.isFinite(qtd) && qtd > 0 ? qtd : 1;
}

function badgeQuantidadeAtlasGlobal(i){
  return `<span style="
    display:inline-flex;
    align-items:center;
    gap:5px;
    margin-top:6px;
    padding:5px 9px;
    border-radius:999px;
    background:#dbeafe;
    color:#1d4ed8;
    font-size:11px;
    font-weight:950;
    white-space:nowrap;
  ">📦 Qtd solicitada: ${quantidadeItemAtlasGlobal(i)}</span>`;
}

window.quantidadeItemAtlasGlobal = quantidadeItemAtlasGlobal;
window.badgeQuantidadeAtlasGlobal = badgeQuantidadeAtlasGlobal;

window.badgeQuantidadeAtlas = window.badgeQuantidadeAtlas || badgeQuantidadeAtlasGlobal;
window.quantidadeItemAtlas = window.quantidadeItemAtlas || quantidadeItemAtlasGlobal;


/* =========================================================
   ATLAS SPRINT 2.3 - APROVAÇÃO PARCIAL POR ITEM
   - Recusar todos
   - Autorizar parcial
   - Autorizar todos
   - Notificação oficial via AtlasWorkflow
========================================================= */
(function(){
  "use strict";

  function isSolicitado(p){
    return ["SOLICITADO","AGUARDANDO_AUTORIZACAO"].includes(String(p?.status || "").toUpperCase());
  }

  function pedidoLocal(id){
    return (window.pedidos || pedidos || []).find(p => Number(p.id) === Number(id));
  }

  function itensDoPedidoLocal(p){
    return Array.isArray(p?.itens_retirada) ? p.itens_retirada : [];
  }

  function quantidadeItemAtlas(i){
    const qtd = Number(i?.quantidade || i?.quantidade_solicitada || 1);
    return Number.isFinite(qtd) && qtd > 0 ? qtd : 1;
  }

  function badgeQuantidadeAtlas(i){
    return `<span style="
      display:inline-flex;
      align-items:center;
      gap:5px;
      margin-top:6px;
      padding:5px 9px;
      border-radius:999px;
      background:#dbeafe;
      color:#1d4ed8;
      font-size:11px;
      font-weight:950;
      white-space:nowrap;
    ">📦 Qtd solicitada: ${quantidadeItemAtlas(i)}</span>`;
  }

  function itemTituloAtlas(i){
    return esc(
      i.patrimonio_codigo ||
      i.codigo ||
      i.produto_codigo ||
      (i.produto_id ? "EST-" + i.produto_id : "") ||
      ("ITEM-" + i.id)
    );
  }


  function atlasBtnProcessando(pedidoId, texto="Processando..."){
    document.querySelectorAll(`button[onclick*="${pedidoId}"]`).forEach(btn => {
      btn.dataset.txtOriginal = btn.dataset.txtOriginal || btn.innerText;
      btn.innerText = texto;
      btn.disabled = true;
      btn.style.opacity = "0.65";
      btn.style.cursor = "not-allowed";
    });
  }

  function atlasBtnRestaurar(pedidoId){
    document.querySelectorAll(`button[onclick*="${pedidoId}"]`).forEach(btn => {
      btn.innerText = btn.dataset.txtOriginal || btn.innerText;
      btn.disabled = false;
      btn.style.opacity = "";
      btn.style.cursor = "";
    });
  }

  function atlasAtualizarPedidoLocal(pedidoId, status){
    const p = pedidoLocal(pedidoId);
    if(p){ p.status = status; }
    try{ renderizarPedidos(); atualizarKPIs?.(); }catch(e){}
  }

  window.autorizarTodosAtlas = async function(pedidoId){
    if(!window.AtlasWorkflow?.aprovarTodosItensPedido){ alert("AtlasWorkflow Sprint 2.3 não carregado."); return; }
    atlasBtnProcessando(pedidoId, "Processando...");
    atlasAtualizarPedidoLocal(pedidoId, "EM_SEPARACAO");
    try{
      const r = await AtlasWorkflow.aprovarTodosItensPedido(pedidoId);
      atlasAtualizarPedidoLocal(pedidoId, r?.statusPedido || "EM_SEPARACAO");
      fecharModalDetalhe?.();
      await carregarTudo();
      if(typeof window.bdrCarregarNotificacoes === "function") await window.bdrCarregarNotificacoes();
    }catch(e){
      atlasBtnRestaurar(pedidoId);
      alert("Erro ao autorizar: " + (e?.message || e));
    }
  };

  window.recusarTodosAtlas = async function(pedidoId){
    if(!window.AtlasWorkflow?.recusarTodosItensPedido){ alert("AtlasWorkflow Sprint 2.3 não carregado."); return; }
    const motivo = window.AtlasModal?.solicitarTexto
      ? await window.AtlasModal.solicitarTexto({
          titulo:"Recusar solicitação",
          subtitulo:"PED-" + pedidoId,
          mensagem:"Informe o motivo da recusa. O solicitante receberá essa informação.",
          placeholder:"Motivo da recusa...",
          textoConfirmar:"Recusar pedido"
        })
      : (prompt("Motivo para recusar todos os itens:") || null);
    if(!motivo) return;
    try{
      await AtlasWorkflow.recusarTodosItensPedido(pedidoId, motivo);
      atlasToast("✅ Pedido recusado. O solicitante foi avisado.");
      await carregarTudo();
      if(typeof window.bdrCarregarNotificacoes === "function") await window.bdrCarregarNotificacoes();
    }catch(e){
      alert("Erro ao recusar: " + (e?.message || e));
    }
  };


  window.atlasAlternarMotivoRecusa = function(selectEl, itemId){
    const campo = document.getElementById("motivoItem_" + itemId);
    if(!campo) return;

    const recusando = String(selectEl?.value || "").toUpperCase() === "RECUSAR";
    campo.style.display = recusando ? "block" : "none";
    campo.required = recusando;
    if(recusando){
      setTimeout(() => campo.focus(), 30);
    }else{
      campo.value = "";
    }
  };

  window.abrirAprovacaoParcialAtlas = function(pedidoId){
    const p = pedidoLocal(pedidoId);
    if(!p){ alert("Pedido não encontrado na tela. Atualize a página."); return; }
    const itens = itensDoPedidoLocal(p);
    if(!itens.length){ alert("Pedido sem itens carregados."); return; }

    document.getElementById("modalTitulo").innerText = "Autorizar parcial - PED-" + p.id;
    document.getElementById("modalConteudo").innerHTML = `
      <div class="info-box" style="margin-top:0">Escolha item por item. O Atlas vai definir o status geral automaticamente: APROVADO, RECUSADO ou APROVADO_PARCIAL.</div>
      <div style="display:grid;gap:10px;margin-top:12px">
        ${itens.map(i => `
          <div style="
            display:grid;
            grid-template-columns:1fr;
            gap:10px;
            padding:13px;
            border:1px solid #e2e8f0;
            border-radius:14px;
            background:#fff;
          ">
            <div style="min-width:0">
              <div style="
                color:#0f172a;
                font-size:14px;
                font-weight:950;
                line-height:1.35;
                white-space:normal;
                overflow-wrap:anywhere;
              ">${esc(i.patrimonio_nome || i.produto_nome || i.descricao || itemTituloAtlas(i))}</div>

              <div style="
                margin-top:5px;
                color:#64748b;
                font-size:11px;
                font-weight:850;
                line-height:1.35;
                overflow-wrap:anywhere;
              ">Código: ${itemTituloAtlas(i)}</div>

              ${badgeQuantidadeAtlasGlobal(i)}
            </div>

            <select
              id="decisaoItem_${i.id}"
              onchange="atlasAlternarMotivoRecusa(this,${i.id})"
              style="
                width:100%;
                height:42px;
                border:1px solid #cbd5e1;
                border-radius:11px;
                padding:0 10px;
                background:#fff;
                color:#0f172a;
                font-weight:950;
                font-size:14px;
              ">
              <option value="APROVAR">✅ Autorizar item</option>
              <option value="RECUSAR">❌ Recusar item</option>
            </select>

            <input
              id="motivoItem_${i.id}"
              placeholder="Informe o motivo da recusa"
              style="
                display:none;
                width:100%;
                min-height:42px;
                border:1px solid #fca5a5;
                border-radius:11px;
                padding:0 10px;
                background:#fff7f7;
                color:#7f1d1d;
                font-size:14px;
                font-weight:750;
              ">
          </div>`).join('')}
      </div>
      <br>
      <button class="btn-ok" onclick="confirmarAprovacaoParcialAtlas(${p.id})">Confirmar seleção</button>
    `;
    document.getElementById("modalDetalhe").classList.add("ativo");
  };

  window.confirmarAprovacaoParcialAtlas = async function(pedidoId){
    const p = pedidoLocal(pedidoId);
    const itens = itensDoPedidoLocal(p);
    const decisoes = itens.map(i => ({
      item_id: i.id,
      acao: document.getElementById("decisaoItem_" + i.id)?.value || "APROVAR",
      motivo: document.getElementById("motivoItem_" + i.id)?.value || ""
    }));

    const recusaSemMotivo = decisoes.find(d =>
      String(d.acao).toUpperCase() === "RECUSAR" &&
      !String(d.motivo || "").trim()
    );

    if(recusaSemMotivo){
      atlasToast("⚠ Informe o motivo do item recusado.");
      document.getElementById("motivoItem_" + recusaSemMotivo.item_id)?.focus();
      return;
    }

    if(!window.AtlasWorkflow?.aprovarItensPedido){ alert("AtlasWorkflow Sprint 2.3 não carregado."); return; }

    try{
      atlasBtnProcessando(pedidoId, "Processando...");
      const r = await AtlasWorkflow.aprovarItensPedido(pedidoId, decisoes);
      atlasAtualizarPedidoLocal(pedidoId, r?.statusPedido || "EM_SEPARACAO");
      fecharModalDetalhe();
      await carregarTudo();
      if(typeof window.bdrCarregarNotificacoes === "function") await window.bdrCarregarNotificacoes();
    }catch(e){
      alert("Erro ao salvar aprovação parcial: " + (e?.message || e));
    }
  };


  // Compatibilidade com botões antigos, caso algum HTML cacheado ainda chame autorizar/negar.
  window.autorizar = window.autorizarTodosAtlas;
  window.negar = window.recusarTodosAtlas;

})();


/* =========================================================
   ATLAS SPRINT 2.7 - SOLICITAÇÕES COMPACTAS
   - Lista estilo caixa de entrada
   - Pedido visual PED-ID
   - Modal/Drawer de detalhes com itens completos
   - Mantém aprovação total/parcial/recusa pelo Workflow
========================================================= */
(function(){
  "use strict";

  function atlasEnsureSolicitacoesCss(){
    if(document.getElementById("atlasSolicitacoesCompactasCss")) return;
    const css = document.createElement("style");
    css.id = "atlasSolicitacoesCompactasCss";
    css.textContent = `
      .atlas-pedido-compacto{
        padding:0!important;
        overflow:hidden;
      }
      .atlas-pedido-row{
        display:grid;
        grid-template-columns:110px minmax(0,1fr) 130px 96px;
        gap:12px;
        align-items:center;
        padding:12px 14px;
      }
      .atlas-pedido-numero{
        font-size:16px;
        font-weight:950;
        color:var(--bdr-red,#b91c1c);
        line-height:1.1;
      }
      .atlas-pedido-codigo{
        display:block;
        font-size:10px;
        color:#94a3b8;
        font-weight:800;
        margin-top:4px;
        word-break:break-word;
      }
      [data-remessa-patrimonial]{cursor:pointer}[data-remessa-patrimonial]:hover{background:#f8fafc}[data-remessa-patrimonial] .atlas-pedido-row{grid-template-columns:72px minmax(0,1fr) 130px 96px;gap:10px;padding:7px 12px}[data-remessa-patrimonial] .atlas-pedido-meta{margin-top:2px}[data-remessa-patrimonial] .atlas-btn-abrir{padding:7px 10px!important}[data-remessa-patrimonial] .atlas-pedido-destino span{color:#64748b;margin:0 4px}@media(max-width:760px){[data-remessa-patrimonial] .atlas-pedido-row{grid-template-columns:55px minmax(0,1fr) auto;gap:5px;padding:7px}[data-remessa-patrimonial] .atlas-pedido-main{grid-column:2/4}[data-remessa-patrimonial] .atlas-pedido-status{grid-column:2;text-align:left}[data-remessa-patrimonial] .atlas-pedido-actions{grid-column:3}[data-remessa-patrimonial] .atlas-pedido-destino{white-space:normal;overflow-wrap:anywhere}}
      .atlas-pedido-main{min-width:0;}
      .atlas-pedido-destino{
        font-size:13px;
        font-weight:950;
        color:#0f172a;
        white-space:nowrap;
        overflow:hidden;
        text-overflow:ellipsis;
      }
      .atlas-pedido-meta,
      .atlas-pedido-itens-resumo{
        font-size:11px;
        color:#64748b;
        font-weight:800;
        margin-top:4px;
        white-space:nowrap;
        overflow:hidden;
        text-overflow:ellipsis;
      }
      .atlas-pedido-itens-resumo{color:#334155;}
      .atlas-pedido-status{text-align:right;}
      .atlas-pedido-status .pedido-small{margin-top:4px;}
      .atlas-pedido-actions{display:flex;justify-content:flex-end;}
      .atlas-btn-abrir{
        background:#2563eb!important;
        color:#fff!important;
        border:0!important;
        border-radius:10px!important;
        padding:9px 13px!important;
        font-size:12px!important;
        font-weight:950!important;
        cursor:pointer;
      }
      .atlas-modal-pedido-head{
        display:grid;
        grid-template-columns:1fr auto;
        gap:12px;
        align-items:start;
        margin-bottom:12px;
      }
      .atlas-modal-pedido-num{
        font-size:22px;
        font-weight:950;
        color:#0f172a;
      }
      .atlas-modal-pedido-codigo{
        font-size:11px;
        color:#64748b;
        font-weight:800;
        margin-top:2px;
      }
      .atlas-modal-grid-info{
        display:grid;
        grid-template-columns:repeat(2,minmax(0,1fr));
        gap:8px;
        margin:12px 0;
      }
      .atlas-info-mini{
        background:#f8fafc;
        border:1px solid #e5e7eb;
        border-radius:12px;
        padding:9px 10px;
      }
      .atlas-info-mini small{
        display:block;
        color:#64748b;
        font-size:10px;
        font-weight:950;
        text-transform:uppercase;
        margin-bottom:3px;
      }
      .atlas-info-mini b{
        color:#0f172a;
        font-size:12px;
        line-height:1.25;
      }
      .atlas-itens-lista{
        display:grid;
        gap:8px;
        max-height:340px;
        overflow:auto;
        padding-right:4px;
      }
      .atlas-item-pedido{
        display:grid;
        grid-template-columns:36px 1fr auto;
        gap:10px;
        align-items:center;
        border:1px solid #e5e7eb;
        border-radius:13px;
        padding:10px;
        background:#fff;
      }
      .atlas-item-ordem{
        width:30px;
        height:30px;
        border-radius:10px;
        background:#eff6ff;
        color:#2563eb;
        display:flex;
        align-items:center;
        justify-content:center;
        font-weight:950;
        font-size:12px;
      }
      .atlas-item-codigo{
        font-size:12px;
        font-weight:950;
        color:#0f172a;
      }
      .atlas-item-nome{
        font-size:11px;
        color:#64748b;
        font-weight:800;
        margin-top:3px;
      }
      .atlas-modal-acoes{
        display:flex;
        gap:8px;
        flex-wrap:wrap;
        margin-top:14px;
        padding-top:12px;
        border-top:1px solid #e5e7eb;
      }
      .atlas-modal-acoes button{
        border:0;
        border-radius:10px;
        padding:10px 12px;
        font-size:12px;
        font-weight:950;
        cursor:pointer;
      }
      @media(max-width:760px){
        .atlas-pedido-row{grid-template-columns:1fr;gap:8px;}
        .atlas-pedido-status{text-align:left;}
        .atlas-pedido-actions{justify-content:flex-start;}
        .atlas-modal-grid-info{grid-template-columns:1fr;}
        .atlas-item-pedido{grid-template-columns:30px 1fr;}
        .atlas-item-pedido .badge-status{grid-column:2;justify-self:start;}
      }
    `;
    document.head.appendChild(css);
  }

  function pedidoCurtoAtlas(p){
    return "PED-" + (p?.id || "-");
  }

  function obraLabelCurtaAtlas(id, fallback){
    const txt = fallback || nomeObra(id) || "-";
    return String(txt).replace(/^\d+\s*-\s*/, "").replace(/^999\s*-\s*/, "");
  }

  function codigoItemAtlas(i){
    const cod = i?.patrimonio_codigo || i?.codigo || i?.codigo_bem;
    if(cod) return String(cod);
    if(i?.patrimonio_id) return "PAT-" + String(i.patrimonio_id).padStart(6,"0");
    if(i?.produto_id) return "EST-" + String(i.produto_id).padStart(6,"0");
    return "ITEM-" + String(i?.id || "-").padStart(6,"0");
  }

  function nomeItemAtlas(i){
    return i?.patrimonio_nome || i?.produto_nome || i?.descricao || i?.nome || "Item solicitado";
  }

  function resumoItensAtlas(itens){
    if(!itens || !itens.length) return "Sem itens carregados";
    const primeiros = itens.slice(0,2).map(i => codigoItemAtlas(i) + " — " + nomeItemAtlas(i));
    const resto = itens.length > 2 ? ` +${itens.length - 2} item(ns)` : "";
    return primeiros.join(" • ") + resto;
  }

  function statusPedidoAtlas(p){
    return String(p?.status || "-").toUpperCase();
  }


  pedidoHTML = function(p){
    atlasEnsureSolicitacoesCss();
    const itens = Array.isArray(p?.itens_retirada) ? p.itens_retirada : [];
    const destino = obraLabelCurtaAtlas(p?.obra_destino_id || p?.obra_id, p?.obra_nome);
    const origem = obraLabelCurtaAtlas(p?.obra_origem_id);
    const st = statusPedidoAtlas(p);
    return `<div class="pedido-card atlas-pedido-compacto">
      <div class="atlas-pedido-row">
        <div>
          <div class="atlas-pedido-numero">${esc(pedidoCurtoAtlas(p))}</div>
        </div>
        <div class="atlas-pedido-main">
          <div class="atlas-pedido-destino">${esc(destino)}</div>
          <div class="atlas-pedido-meta">${esc(p.solicitante || "-")} • ${esc(origem)} → ${esc(destino)}</div>
          <div class="atlas-pedido-itens-resumo">${esc(resumoItensAtlas(itens))}</div>
        </div>
        <div class="atlas-pedido-status">
          <span class="badge-status ${statusClass(st)}">${esc(st)}</span>
          <div class="pedido-small">${itens.length} item(ns)</div>
        </div>
        <div class="atlas-pedido-actions">
          <button class="atlas-btn-abrir" onclick="abrirDetalhePedidoAtlas(${Number(p.id)})">Abrir</button>
        </div>
      </div>
    </div>`;
  };

  window.abrirDetalhePedidoAtlas = function(pedidoId){
    atlasEnsureSolicitacoesCss();
    const p = (window.pedidos || pedidos || []).find(x => Number(x.id) === Number(pedidoId));
    if(!p){ alert("Pedido não encontrado na tela. Atualize a página."); return; }
    const itens = Array.isArray(p.itens_retirada) ? p.itens_retirada : [];
    const st = statusPedidoAtlas(p);
    const destino = obraLabelCurtaAtlas(p.obra_destino_id || p.obra_id, p.obra_nome);
    const origem = obraLabelCurtaAtlas(p.obra_origem_id);
    const podeDecidir = ["SOLICITADO","AGUARDANDO_AUTORIZACAO"].includes(st) && (
      window.AtlasExpedicaoPermissoes?.podeAutorizar?.(p) ?? podeAlmoxarife()
    );
    const podeConcluirSeparacao = st === "EM_SEPARACAO" && (
      window.AtlasExpedicaoPermissoes?.podeSeparar?.(p) ?? podeAlmoxarife()
    );
    const podeRetirar = st === "AGUARDANDO_RETIRADA" && (
      window.AtlasExpedicaoPermissoes?.podeRetirada?.(p) ?? podeAlmoxarife()
    );

    let botoes = `<button style="background:#2563eb;color:#fff" onclick="fecharModalDetalhe()">Fechar</button>`;
    if(podeDecidir){
      botoes = `
        <button style="background:#16a34a;color:#fff" onclick="autorizarTodosAtlas(${Number(p.id)})">Autorizar todos</button>
        <button style="background:#2563eb;color:#fff" onclick="abrirAprovacaoParcialAtlas(${Number(p.id)})">Autorizar parcial</button>
        <button style="background:#b91c1c;color:#fff" onclick="recusarTodosAtlas(${Number(p.id)})">Recusar todos</button>
        <button style="background:#e5e7eb;color:#0f172a" onclick="fecharModalDetalhe()">Fechar</button>`;
    }else if(podeConcluirSeparacao){
      botoes = `
        <button style="background:#2563eb;color:#fff" onclick="abrirSeparacaoGuiadaAtlas(${Number(p.id)})">📷 Iniciar separação guiada</button>
        <button style="background:#e5e7eb;color:#0f172a" onclick="fecharModalDetalhe()">Fechar</button>`;
    }else if(podeRetirar){
      botoes = `
        <button style="background:#16a34a;color:#fff" onclick="abrirRetirada(${Number(p.id)});fecharModalDetalhe()">Confirmar retirada</button>
        <button style="background:#e5e7eb;color:#0f172a" onclick="fecharModalDetalhe()">Fechar</button>`;
    }

    document.getElementById("modalTitulo").innerText = "Detalhes do pedido";
    document.getElementById("modalConteudo").innerHTML = `
      <div class="atlas-modal-pedido-head">
        <div>
          <div class="atlas-modal-pedido-num">${esc(pedidoCurtoAtlas(p))}</div>
        </div>
        <span class="badge-status ${statusClass(st)}">${esc(st)}</span>
      </div>

      <div class="atlas-modal-grid-info">
        <div class="atlas-info-mini"><small>Solicitante</small><b>${esc(p.solicitante || "-")}</b></div>
        <div class="atlas-info-mini"><small>Fluxo</small><b>${esc(origem)} → ${esc(destino)}</b></div>
        <div class="atlas-info-mini"><small>Origem</small><b>${esc(nomeObra(p.obra_origem_id))}</b></div>
        <div class="atlas-info-mini"><small>Destino</small><b>${esc(nomeObra(p.obra_destino_id || p.obra_id))}</b></div>
      </div>

      <h3 style="margin:12px 0 8px;color:#0f172a">Itens do pedido (${itens.length})</h3>
      <div class="atlas-itens-lista">
        ${itens.length ? itens.map((i,idx) => `
          <div class="atlas-item-pedido">
            <div class="atlas-item-ordem">${idx+1}</div>
            <div>
              <div class="atlas-item-codigo">${esc(codigoItemAtlas(i))}</div>
              <div class="atlas-item-nome">${esc(nomeItemAtlas(i))}${i.motivo_recusa ? " • Motivo: " + esc(i.motivo_recusa) : ""}</div>
              ${badgeQuantidadeAtlasGlobal(i)}
            </div>
            <span class="badge-status ${statusClass(i.status || 'PENDENTE')}">${esc(i.status || 'PENDENTE')}</span>
          </div>`).join("") : `<div class="cart-empty">Nenhum item carregado.</div>`}
      </div>
      <div class="atlas-modal-acoes">${botoes}</div>
    `;
    document.getElementById("modalDetalhe").classList.add("ativo");
  };

})();

/* =========================================================
   ATLAS SPRINT 2.9 - LOGÍSTICA ORIGEM → DESTINO
   - Separação finalizada via AtlasLogistica
   - Saída com motorista / veículo / placa
   - Recebimento pelo destino
   - Patrimônio só muda para destino no recebimento OK
========================================================= */
(function(){
  "use strict";

  function usuarioAtualAtlasLog(){
    try{return JSON.parse(localStorage.getItem("usuario_logado") || localStorage.getItem("usuarioLogado") || "null");}
    catch(e){return null;}
  }

  function pedidoLocalLogistica(id){
    return (window.pedidos || pedidos || []).find(p => Number(p.id) === Number(id));
  }

  function stLog(p){ return String(p?.status || "").toUpperCase(); }
  function escLog(v){ return typeof esc === "function" ? esc(v) : String(v ?? "").replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c])); }
  function nomeObraLog(id){ return typeof nomeObra === "function" ? nomeObra(id) : String(id || "-"); }
  function dataHoraBRLog(v){
    if(!v) return "-";

    try{
      let textoData = String(v).trim();

      /*
       * A coluna data_saida_cd é timestamp sem timezone.
       * Como o Atlas grava usando new Date().toISOString(), o banco pode
       * devolver UTC sem o "Z". Nesse caso adicionamos o sufixo para impedir
       * que o navegador interprete 03:37 como horário local.
       */
      const possuiFuso = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(textoData);

      if(!possuiFuso){
        textoData = textoData.replace(" ", "T") + "Z";
      }

      const data = new Date(textoData);

      if(Number.isNaN(data.getTime())){
        return String(v);
      }

      return data.toLocaleString("pt-BR", {
        timeZone:"America/Cuiaba",
        dateStyle:"short",
        timeStyle:"short"
      });
    }catch(e){
      return String(v);
    }
  }
  function pedidoCurtoLog(p){ return "PED-" + (p?.id || "-"); }

  function avisoAtlasLog(titulo, mensagem){
    if(window.AtlasModal?.sucesso){
      window.AtlasModal.sucesso(titulo || "Atlas", mensagem || "Operação concluída.");
      return;
    }
    if(typeof window.atlasToast === "function"){
      window.atlasToast("✔ " + escLog(mensagem || titulo || "Operação concluída."));
    }
  }

  function erroAtlasLog(mensagem){
    const texto = String(mensagem || "Não foi possível concluir a operação.");
    if(window.AtlasModal?.erro){
      window.AtlasModal.erro(texto);
      return;
    }
    if(typeof window.atlasToast === "function"){
      window.atlasToast("⚠ " + escLog(texto));
    }
  }

  window.reservar = async function(id){
    if(window.AtlasSeparacaoQR?.abrir){
      window.AtlasSeparacaoQR.abrir(id);
      return;
    }
    try{
      document.querySelectorAll(`button[onclick*="${id}"]`).forEach(btn => { btn.disabled = true; btn.innerText = "Concluindo..."; });
      if(window.AtlasLogistica?.finalizarSeparacao){
        await window.AtlasLogistica.finalizarSeparacao(id);
      }else if(window.AtlasWorkflow?.finalizarSeparacao){
        await window.AtlasWorkflow.finalizarSeparacao(id);
      }else{
        throw new Error("AtlasLogistica/AtlasWorkflow não carregado.");
      }

      fecharModalDetalhe?.();
      await carregarTudo();
      if(typeof window.bdrCarregarNotificacoes === "function") await window.bdrCarregarNotificacoes();
    }catch(e){
      erroAtlasLog("Erro ao finalizar separação: " + (e?.message || e));
      console.error(e);
    }
  };

  window.confirmarRetiradaModal = async function(){
    const id = window.pedidoRetiradaAtual || pedidoRetiradaAtual;
    if(!id) return;

    if(!valor("retMotorista")){
      erroAtlasLog("Informe o motorista/responsável.");
      return;
    }

    const dados = {
      motorista_nome: valor("retMotorista"),
      transportadora: valor("retVeiculo"),
      veiculo_placa: valor("retPlaca"),
      observacao_transporte: valor("retObs")
    };

    try{
      if(window.AtlasLogistica?.enviarPedido){
        await window.AtlasLogistica.enviarPedido(id, dados);
      }else if(window.AtlasWorkflow?.enviarPedido){
        await window.AtlasWorkflow.enviarPedido(id, dados);
      }else{
        throw new Error("AtlasLogistica/AtlasWorkflow não carregado.");
      }

      // Mantém o snapshot do Romaneio coerente com uma troca de última hora
      // de motorista/placa/veículo feita no momento da saída.
      try{
        await db().from("romaneios").update({
          motorista: dados.motorista_nome || null,
          placa: dados.veiculo_placa || null,
          transportadora: dados.transportadora || null,
          status: "EM_TRANSITO",
          updated_at: new Date().toISOString()
        }).eq("pedido_id", id);
      }catch(_){ /* não duplica o fluxo de erro do envio */ }

      fecharModalRetirada();
      await carregarTudo();
      if(typeof window.bdrCarregarNotificacoes === "function") await window.bdrCarregarNotificacoes();
    }catch(e){
      erroAtlasLog("Erro ao enviar pedido: " + (e?.message || e));
      console.error(e);
    }
  };

  window.confirmarRecebimentoAtlas = async function(pedidoId){
    try{
      const p = pedidoLocalLogistica(pedidoId) || pedidoLocal(pedidoId) || { id:pedidoId };
      let dadosRecebimento = null;

      if(window.AtlasModal && typeof window.AtlasModal.recebimento === "function"){
        dadosRecebimento = await window.AtlasModal.recebimento(p);
        if(!dadosRecebimento) return;
      }else{
        erroAtlasLog("O componente AtlasModal não foi carregado. Atualize a página e tente novamente.");
        return;
      }

      if(!window.AtlasLogistica?.receberPedido){
        throw new Error("AtlasLogistica.receberPedido não carregado.");
      }

      await window.AtlasLogistica.receberPedido(pedidoId, dadosRecebimento);

      // O Romaneio é o documento histórico da movimentação. Ao concluir o
      // recebimento, apenas o estado documental é encerrado; os dados do
      // snapshot continuam preservados para consulta e reimpressão futura.
      if(!dadosRecebimento.divergencia){
        try{
          await db().from("romaneios").update({
            status:"RECEBIDO",
            updated_at:new Date().toISOString()
          }).eq("pedido_id", Number(pedidoId));
        }catch(_){ /* o recebimento não falha por indisponibilidade documental */ }
      }

      fecharModalDetalhe?.();
      await carregarTudo();
      if(typeof window.bdrCarregarNotificacoes === "function") await window.bdrCarregarNotificacoes();

      // Uma única confirmação no padrão visual do Atlas, sem segundo modal/OK.
      if(typeof window.atlasToast === "function"){
        window.atlasToast(dadosRecebimento.divergencia
          ? "⚠ Divergência registrada. A origem foi notificada."
          : "✓ Recebimento confirmado. Remessa enviada para o Histórico.");
      }
    }catch(e){
      erroAtlasLog("Erro ao confirmar recebimento: " + (e?.message || e));
      console.error(e);
    }
  };

  const abrirDetalheAnterior = window.abrirDetalhePedidoAtlas;

  function garantirCssRecebimentoAtlas(){
    if(document.getElementById("atlasRecebimentoDetalheCss")) return;
    const css=document.createElement("style");
    css.id="atlasRecebimentoDetalheCss";
    css.textContent=`
      #modalDetalhe.atlas-recebimento .modal{width:min(1160px,calc(100vw - 32px));max-height:calc(100dvh - 28px);overflow:hidden}
      #modalDetalhe.atlas-recebimento .modal-head{padding:12px 16px}
      #modalDetalhe.atlas-recebimento .modal-body{padding:0;overflow:hidden;display:flex;flex-direction:column;min-height:0}
      .atlas-rec-scroll{padding:16px 18px 12px;overflow-y:auto;overflow-x:hidden;min-height:0;box-sizing:border-box}
      .atlas-rec-top{display:grid;grid-template-columns:minmax(200px,.85fr) minmax(0,1.55fr);gap:18px;align-items:center;padding-bottom:14px;border-bottom:1px solid #e5e7eb}
      .atlas-rec-pedido{display:flex;align-items:center;gap:8px;min-width:0}.atlas-rec-pedido-num{font-size:24px;line-height:1;font-weight:950;color:#0f172a;white-space:nowrap}.atlas-rec-codigo{font-size:10px;line-height:1.15;color:#64748b;font-weight:800;margin-top:5px;white-space:nowrap;letter-spacing:-.15px}
      .atlas-rec-etapas{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:2px;position:relative;min-width:0;padding:0 4px}.atlas-rec-etapas:before{content:"";position:absolute;top:13px;left:10%;right:10%;height:2px;background:#dbe4ef;z-index:0}.atlas-rec-etapa{position:relative;z-index:1;text-align:center;font-size:9px;line-height:1.15;min-width:0;white-space:normal;color:#64748b;font-weight:800}.atlas-rec-etapa i{width:27px;height:27px;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 5px;background:#e2e8f0;color:#64748b;font-style:normal}.atlas-rec-etapa.ok i{background:#16a34a;color:#fff}.atlas-rec-etapa.atual i{background:#2563eb;color:#fff}.atlas-rec-etapa.atual{color:#0f172a}
      .atlas-rec-resumo{display:grid;grid-template-columns:1.05fr 1.15fr 1.15fr 1.15fr;gap:8px;margin:12px 0}.atlas-rec-card{border:1px solid #e2e8f0;background:#f8fafc;border-radius:12px;padding:9px 11px;min-width:0}.atlas-rec-card small{display:block;font-size:9px;color:#64748b;font-weight:900;text-transform:uppercase;margin-bottom:3px}.atlas-rec-card b{display:block;font-size:12px;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.atlas-rec-card span{display:block;font-size:10px;color:#64748b;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .atlas-rec-transporte{display:grid;grid-template-columns:auto 1fr 1fr 1fr;gap:12px;align-items:center;background:#eff6ff;border:1px solid #dbeafe;border-radius:12px;padding:10px 12px;margin-bottom:12px}.atlas-rec-transporte strong{font-size:12px;color:#0f172a}.atlas-rec-transporte small{display:block;color:#64748b;font-size:9px;font-weight:900;text-transform:uppercase}.atlas-rec-transporte b{font-size:11px;color:#0f172a}.atlas-rec-link{border:1px solid #bfdbfe;background:#fff;color:#1d4ed8;border-radius:9px;padding:7px 10px;font-size:10px;font-weight:900;cursor:pointer}
      .atlas-rec-secao{border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;margin-bottom:10px}.atlas-rec-secao-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;background:#fff;font-size:12px;font-weight:950;color:#0f172a}.atlas-rec-busca{width:min(250px,42vw);border:1px solid #dbe2ea;border-radius:9px;padding:7px 10px;font-size:10px}.atlas-rec-itens{max-height:180px;overflow-y:auto;overflow-x:hidden}.atlas-rec-item{display:grid;grid-template-columns:30px minmax(145px,1.35fr) minmax(110px,1.15fr) 68px 42px;gap:8px;align-items:center;padding:9px 12px;border-top:1px solid #eef2f7;font-size:11px}.atlas-rec-item-num{width:26px;height:26px;border-radius:9px;background:#eff6ff;color:#2563eb;display:flex;align-items:center;justify-content:center;font-weight:950}.atlas-rec-item-cod{font-weight:950;color:#0f172a}.atlas-rec-item-desc{color:#334155}.atlas-rec-qtd{font-weight:900;text-align:center}
      .atlas-rec-obs{padding:9px 12px;border-radius:12px;background:#fff7ed;border:1px solid #fed7aa;color:#7c2d12;font-size:11px;margin-bottom:10px}.atlas-rec-compactos{display:grid;grid-template-columns:1fr 1fr;gap:8px}.atlas-rec-dobra{border:1px solid #e2e8f0;border-radius:11px;background:#fff}.atlas-rec-dobra-titulo{padding:9px 12px;font-size:11px;font-weight:900;color:#0f172a}.atlas-rec-dobra-conteudo{padding:0 12px 10px;font-size:10px;color:#475569;line-height:1.55}.atlas-rec-doc-btn{border:0;background:#eff6ff;color:#1d4ed8;border-radius:8px;padding:7px 9px;font-size:10px;font-weight:900;cursor:pointer;margin:2px 5px 2px 0}.atlas-rec-doc-btn.print{background:#f1f5f9;color:#0f172a}
      .atlas-rec-footer{flex:0 0 auto;display:flex;justify-content:flex-end;align-items:center;gap:10px;padding:11px 18px;border-top:1px solid #e5e7eb;background:#fff;box-shadow:0 -5px 18px rgba(15,23,42,.05)}.atlas-rec-footer button{border:0;border-radius:10px;padding:10px 15px;font-size:12px;font-weight:950;cursor:pointer}.atlas-rec-confirmar{background:#15803d;color:#fff;margin-left:auto}.atlas-rec-historico-ok{background:#eff6ff;color:#1d4ed8}
      @media(max-width:800px){#modalDetalhe.atlas-recebimento .modal{width:100%;max-height:calc(100dvh - 12px)}.atlas-rec-top{grid-template-columns:1fr}.atlas-rec-resumo{grid-template-columns:1fr 1fr}.atlas-rec-transporte{grid-template-columns:1fr 1fr}.atlas-rec-transporte strong,.atlas-rec-transporte .atlas-rec-link{grid-column:1/-1}.atlas-rec-item{grid-template-columns:30px 1fr 70px}.atlas-rec-item-desc{grid-column:2}.atlas-rec-item-un{display:none}.atlas-rec-compactos{grid-template-columns:1fr}}
    `;
    document.head.appendChild(css);
  }

  function codigoItemRecebimentoAtlas(i){
    const cod = i?.patrimonio_codigo || i?.codigo || i?.codigo_bem;
    if(cod) return String(cod);
    if(i?.patrimonio_id) return "PAT-" + String(i.patrimonio_id).padStart(6,"0");
    if(i?.produto_id) return "EST-" + String(i.produto_id).padStart(6,"0");
    return "ITEM-" + String(i?.id || "-").padStart(6,"0");
  }

  function nomeItemRecebimentoAtlas(i){
    return i?.patrimonio_nome || i?.produto_nome || i?.descricao || i?.nome || "Item solicitado";
  }

  function recebidoFinalAtlas(st){
    return ["RECEBIDO","RECEBIDO_PARCIAL","ENTREGUE","RECEBIDO_COM_DIVERGENCIA"].includes(String(st||"").toUpperCase());
  }

  function etapasRemessaAtlas(st, contextoRecebimento){
    if(recebidoFinalAtlas(st)){
      return `<div class="atlas-rec-etapa ok"><i>✓</i>Separação</div><div class="atlas-rec-etapa ok"><i>✓</i>Retirada</div><div class="atlas-rec-etapa ok"><i>✓</i>Em trânsito</div><div class="atlas-rec-etapa ok"><i>✓</i>A receber</div><div class="atlas-rec-etapa ok"><i>✓</i>Recebido</div>`;
    }
    if(contextoRecebimento){
      return `<div class="atlas-rec-etapa ok"><i>✓</i>Separação</div><div class="atlas-rec-etapa ok"><i>✓</i>Retirada</div><div class="atlas-rec-etapa ok"><i>✓</i>Em trânsito</div><div class="atlas-rec-etapa atual"><i>4</i>A receber</div><div class="atlas-rec-etapa"><i>5</i>Recebido</div>`;
    }
    return `<div class="atlas-rec-etapa ok"><i>✓</i>Separação</div><div class="atlas-rec-etapa ok"><i>✓</i>Retirada</div><div class="atlas-rec-etapa atual"><i>3</i>Em trânsito</div><div class="atlas-rec-etapa"><i>4</i>A receber</div><div class="atlas-rec-etapa"><i>5</i>Recebido</div>`;
  }

  window.filtrarItensRecebimentoAtlas=function(valor){
    const q=String(valor||"").trim().toLowerCase();
    document.querySelectorAll("#atlasRecItens .atlas-rec-item").forEach(el=>{el.style.display=!q||String(el.dataset.busca||"").includes(q)?"grid":"none";});
  };

  window.abrirRomaneioRecebimentoAtlas=async function(pedidoId){
    try{
      if(!window.AtlasExpedicaoLoader?.modulo) throw new Error("Carregador fiscal não disponível.");
      await window.AtlasExpedicaoLoader.modulo("fiscal");
      if(!window.AtlasRomaneio?.abrir) throw new Error("Romaneio não disponível.");
      fecharModalDetalhe?.();
      await window.AtlasRomaneio.abrir(Number(pedidoId));
    }catch(e){ erroAtlasLog(e?.message||e); }
  };

  window.imprimirRomaneioRecebimentoAtlas=async function(pedidoId){
    try{
      if(!window.AtlasExpedicaoLoader?.modulo) throw new Error("Carregador fiscal não disponível.");
      await window.AtlasExpedicaoLoader.modulo("fiscal");
      if(!window.AtlasRomaneio?.abrir || !window.AtlasRomaneio?.imprimir) throw new Error("Romaneio não disponível.");
      fecharModalDetalhe?.();
      await window.AtlasRomaneio.abrir(Number(pedidoId));
      window.AtlasRomaneio.imprimir();
    }catch(e){ erroAtlasLog(e?.message||e); }
  };

  window.abrirDetalhePedidoAtlas = function(pedidoId){
    const p = pedidoLocalLogistica(pedidoId);
    const st = stLog(p);
    const emTransito = st === "EM_TRANSITO";
    const finalizado = recebidoFinalAtlas(st);
    const podeReceber = p && emTransito && !!window.AtlasExpedicaoPermissoes?.podeReceber?.(p);

    // O mesmo modal acompanha a remessa durante o transporte, no recebimento
    // e depois no Histórico. Outros estados continuam usando o detalhe normal.
    if(!p || (!emTransito && !finalizado)){
      document.getElementById("modalDetalhe")?.classList.remove("atlas-recebimento");
      if(typeof abrirDetalheAnterior === "function") abrirDetalheAnterior(pedidoId);
      return;
    }

    garantirCssRecebimentoAtlas();
    const itens=Array.isArray(p.itens_retirada)?p.itens_retirada:[];
    const origem=nomeObraLog(p.obra_origem_id);
    const destino=nomeObraLog(p.obra_destino_id||p.obra_id);
    const dataSaida=dataHoraBRLog(p.data_saida_cd);
    const dataRecebimento=dataHoraBRLog(p.data_recebimento_obra||p.data_recebimento);
    const contextoRecebimento=emTransito && podeReceber;
    const statusVisual=finalizado?"RECEBIDO":(contextoRecebimento?"A RECEBER":"EM TRÂNSITO");
    const modal=document.getElementById("modalDetalhe");
    const titulo=document.getElementById("modalTitulo");
    const box=document.getElementById("modalConteudo");
    if(!modal||!box) return;
    modal.classList.add("atlas-recebimento");
    if(titulo) titulo.innerText=finalizado?"📦 Histórico da remessa":"🚚 Detalhes da remessa";

    const historicoTexto = finalizado
      ? `<b>✓ Remessa recebida</b><br>Saída: ${escLog(dataSaida)}<br>Recebimento: ${escLog(dataRecebimento)}${p.usuario_recebimento_obra||p.usuario_recebimento?` • Por: ${escLog(p.usuario_recebimento_obra||p.usuario_recebimento)}`:""}<br>Motorista: ${escLog(p.motorista_nome||"-")} • Placa: ${escLog(p.veiculo_placa||"-")} • Transportadora: ${escLog(p.transportadora||"-")}<br>${escLog(origem)} → ${escLog(destino)}`
      : `<b>${contextoRecebimento?"Aguardando conferência no destino":"Em trânsito"}</b><br>Saída: ${escLog(dataSaida)}<br>Motorista: ${escLog(p.motorista_nome||"-")} • Placa: ${escLog(p.veiculo_placa||"-")} • Transportadora: ${escLog(p.transportadora||"-")}<br>${escLog(origem)} → ${escLog(destino)}`;

    const docs = `<button class="atlas-rec-doc-btn" type="button" onclick="abrirRomaneioRecebimentoAtlas(${Number(p.id)})">📄 Ver Romaneio PED-${Number(p.id)}</button><button class="atlas-rec-doc-btn print" type="button" onclick="imprimirRomaneioRecebimentoAtlas(${Number(p.id)})">🖨 Imprimir novamente</button>${p.numero_nfe?`<div style="margin-top:6px"><b>NF-e:</b> ${escLog(p.numero_nfe)}${p.serie_nfe?` • Série ${escLog(p.serie_nfe)}`:""}${p.chave_nfe?`<br><b>Chave:</b> ${escLog(p.chave_nfe)}`:""}</div>`:""}`;

    box.innerHTML=`
      <div class="atlas-rec-scroll">
        <div class="atlas-rec-top">
          <div class="atlas-rec-pedido"><div><div class="atlas-rec-pedido-num">${escLog(pedidoCurtoLog(p))}</div></div><span class="badge-status ${statusClass(st)}">${statusVisual}</span></div>
          <div class="atlas-rec-etapas" aria-label="Etapas da remessa">${etapasRemessaAtlas(st,contextoRecebimento)}</div>
        </div>
        <div class="atlas-rec-resumo">
          <div class="atlas-rec-card"><small>Solicitante</small><b>${escLog(p.solicitante||"-")}</b></div>
          <div class="atlas-rec-card"><small>Origem</small><b>${escLog(origem)}</b></div>
          <div class="atlas-rec-card"><small>Destino</small><b>${escLog(destino)}</b></div>
          <div class="atlas-rec-card"><small>${finalizado?"Recebido em":"Data de saída"}</small><b>${escLog(finalizado?dataRecebimento:dataSaida)}</b>${finalizado&&p.usuario_recebimento_obra?`<span>${escLog(p.usuario_recebimento_obra)}</span>`:""}</div>
        </div>
        <div class="atlas-rec-transporte"><strong>🚚 Transporte</strong><div><small>Motorista</small><b>${escLog(p.motorista_nome||"-")}</b></div><div><small>Placa</small><b>${escLog(p.veiculo_placa||"-")}</b></div><div><small>Transportadora</small><b>${escLog(p.transportadora||"-")}</b></div></div>
        <div class="atlas-rec-secao"><div class="atlas-rec-secao-head"><span>📦 ${finalizado?"Itens da remessa":"Itens para conferência"} (${itens.length})</span>${itens.length>4?'<input class="atlas-rec-busca" placeholder="Buscar na lista..." oninput="filtrarItensRecebimentoAtlas(this.value)">':''}</div><div class="atlas-rec-itens" id="atlasRecItens">
          ${itens.length?itens.map((i,idx)=>{const cod=codigoItemRecebimentoAtlas(i),nome=nomeItemRecebimentoAtlas(i),qtd=Number(i.quantidade_separada||i.quantidade||1);return `<div class="atlas-rec-item" data-busca="${escLog((cod+' '+nome).toLowerCase())}"><div class="atlas-rec-item-num">${idx+1}</div><div class="atlas-rec-item-cod">${escLog(cod)}</div><div class="atlas-rec-item-desc">${escLog(nome)}</div><div class="atlas-rec-qtd">Qtd. ${escLog(qtd)}</div><div class="atlas-rec-item-un">${escLog(i.unidade||"UN")}</div></div>`}).join(""):'<div class="cart-empty">Nenhum item carregado.</div>'}
        </div></div>
        ${p.observacao?`<div class="atlas-rec-obs"><b>📝 Observação do solicitante</b><br>${escLog(p.observacao)}</div>`:""}
        <div class="atlas-rec-compactos">
          <section class="atlas-rec-dobra" id="atlasRecHistorico"><div class="atlas-rec-dobra-titulo">📄 Histórico da remessa</div><div class="atlas-rec-dobra-conteudo">${historicoTexto}</div></section>
          <section class="atlas-rec-dobra"><div class="atlas-rec-dobra-titulo">🧾 Documentos relacionados</div><div class="atlas-rec-dobra-conteudo">${docs}</div></section>
        </div>
      </div>
      ${contextoRecebimento?`<div class="atlas-rec-footer"><button class="atlas-rec-confirmar" type="button" onclick="confirmarRecebimentoAtlas(${Number(p.id)})">✓ Confirmar recebimento</button></div>`:finalizado?`<div class="atlas-rec-footer"><button class="atlas-rec-historico-ok" type="button" onclick="imprimirRomaneioRecebimentoAtlas(${Number(p.id)})">🖨 Imprimir Romaneio</button></div>`:""}`;
    modal.classList.add("ativo");
  };

})();


/* =========================================================
   ATLAS EXPEDIÇÃO SPRINT 3.3.0
   • Pergunta se o pedido exige NF-e após a aprovação
   • Registra NF-e emitida no portal externo
   • Exibe AGUARDANDO_NFE junto ao fluxo operacional
========================================================= */
(function(){
  "use strict";

  /*
   * Modal simples e interno do Atlas.
   * Retorna:
   * true  = exige NF-e
   * false = não exige
   * null  = usuário cancelou
   */
  function perguntarExigeNfeAtlas(){
    return new Promise(resolve=>{
      const fundo = document.createElement("div");
      fundo.className = "modal-bg ativo";
      fundo.style.zIndex = "10000001";

      fundo.innerHTML = `
        <div class="modal" style="max-width:520px">
          <div class="modal-head">
            <span>📄 Controle fiscal do pedido</span>
            <button class="fechar-modal" id="atlasNfeCancelarX">X</button>
          </div>
          <div class="modal-body">
            <div class="info-box" style="margin-top:0">
              O almoxarifado pode iniciar a separação enquanto o administrativo prepara a nota.
            </div>

            <h3 style="margin:16px 0 8px;color:#0f172a">
              Este pedido precisa de NF-e?
            </h3>

            <div style="display:grid;gap:10px">
              <button class="btn-ok" id="atlasNfeSim" style="height:48px">
                Sim, precisa de NF-e
              </button>

              <button class="btn-blue" id="atlasNfeNao" style="height:48px">
                Não precisa de NF-e
              </button>

              <button class="btn-gray" id="atlasNfeCancelar">
                Cancelar aprovação
              </button>
            </div>
          </div>
        </div>`;

      document.body.appendChild(fundo);

      function fechar(valor){
        fundo.remove();
        resolve(valor);
      }

      fundo.querySelector("#atlasNfeSim").onclick = ()=>fechar(true);
      fundo.querySelector("#atlasNfeNao").onclick = ()=>fechar(false);
      fundo.querySelector("#atlasNfeCancelar").onclick = ()=>fechar(null);
      fundo.querySelector("#atlasNfeCancelarX").onclick = ()=>fechar(null);
    });
  }

  /*
   * CONFIRMAÇÃO LOCAL SEGURA
   * Estas funções ficam no mesmo escopo da aprovação fiscal.
   * Nunca deixam uma falha visual transformar uma operação concluída
   * em mensagem de erro.
   */
  function mostrarSucessoAprovacaoAtlas(titulo, mensagem){
    try{
      if(window.AtlasModal?.sucesso){
        window.AtlasModal.sucesso(
          titulo || "✅ Operação concluída",
          mensagem || "A operação foi realizada com sucesso."
        );
        return true;
      }

      if(typeof window.atlasToast === "function"){
        window.atlasToast(
          "✅ " + (mensagem || titulo || "Operação concluída.")
        );
        return true;
      }
    }catch(e){
      console.warn(
        "Atlas Expedição: aprovação concluída, mas a confirmação visual falhou:",
        e?.message || e
      );
    }

    return false;
  }

  function mostrarErroAprovacaoAtlas(mensagem){
    const texto = String(
      mensagem || "Não foi possível concluir a autorização."
    );

    try{
      if(window.AtlasModal?.erro){
        window.AtlasModal.erro(texto);
        return true;
      }

      if(typeof window.atlasToast === "function"){
        window.atlasToast("⚠ " + texto);
        return true;
      }
    }catch(e){
      console.error("Atlas Expedição:", texto, e);
    }

    return false;
  }

  async function salvarEscolhaNfeAtlas(pedidoId, exigeNfe){
    if(!window.AtlasFiscal?.definirExigenciaNfe){
      throw new Error("AtlasFiscal não carregado.");
    }

    let motivo = "";
    if(exigeNfe === false){
      motivo = "NF-e não exigida conforme decisão do responsável pela aprovação.";
    }

    const resultado = await window.AtlasFiscal.definirExigenciaNfe(
      pedidoId,
      exigeNfe,
      motivo
    );

    // A etapa fiscal pode trabalhar em paralelo com a separação.
    // Assim que a NF-e é definida como obrigatória, o Fiscal/Romaneio
    // recebe a tarefa sem precisar esperar a separação física terminar.
    if(exigeNfe === true){
      if(window.AtlasExpedicaoLoader?.modulo){
        await window.AtlasExpedicaoLoader.modulo("fiscal");
      }
      if(!window.AtlasRomaneio?.notificarFiscal){
        throw new Error("Módulo de Romaneio não carregado para notificar o Fiscal.");
      }
      const avisoFiscal = await window.AtlasRomaneio.notificarFiscal(pedidoId);
      if(!avisoFiscal?.ok){
        throw new Error("NF-e marcada como obrigatória, mas nenhum responsável Fiscal/Romaneio recebeu a tarefa.");
      }
    }

    return resultado;
  }

  /*
   * Envolve a aprovação total já existente.
   * Primeiro pergunta, depois aprova e registra a decisão fiscal.
   */
  const autorizarTodosAnterior330 = window.autorizarTodosAtlas;
  if(typeof autorizarTodosAnterior330 === "function"){
    window.autorizarTodosAtlas = async function(pedidoId){
      const exigeNfe = await perguntarExigeNfeAtlas();
      if(exigeNfe === null) return false;

      try{
        await autorizarTodosAnterior330(pedidoId);
        await salvarEscolhaNfeAtlas(pedidoId, exigeNfe);
        await window.carregarTudo?.();

        mostrarSucessoAprovacaoAtlas(
          "✅ Pedido aprovado",
          "A autorização foi realizada com sucesso. O pedido foi encaminhado para separação."
        );

        return true;
      }catch(e){
        mostrarErroAprovacaoAtlas(
          "Não foi possível concluir a autorização: " +
          (e?.message || e)
        );
        return false;
      }
    };
  }

  /*
   * Envolve a confirmação da aprovação parcial.
   */
  const confirmarParcialAnterior330 = window.confirmarAprovacaoParcialAtlas;
  if(typeof confirmarParcialAnterior330 === "function"){
    window.confirmarAprovacaoParcialAtlas = async function(pedidoId){
      const exigeNfe = await perguntarExigeNfeAtlas();
      if(exigeNfe === null) return false;

      try{
        await confirmarParcialAnterior330(pedidoId);
        await salvarEscolhaNfeAtlas(pedidoId, exigeNfe);
        await window.carregarTudo?.();

        mostrarSucessoAprovacaoAtlas(
          "✅ Aprovação parcial concluída",
          "A decisão dos itens foi registrada e o pedido foi encaminhado para a próxima etapa."
        );

        return true;
      }catch(e){
        mostrarErroAprovacaoAtlas(
          "Não foi possível concluir a aprovação parcial: " +
          (e?.message || e)
        );
        return false;
      }
    };
  }

  /*
   * Abre o formulário para registrar a nota feita no portal externo.
   */
  window.abrirRegistroNfeAtlas = function(pedidoId){
    const p = (window.pedidos || []).find(x=>Number(x.id)===Number(pedidoId));
    if(!p) return;

    document.getElementById("modalTitulo").innerText =
      "Registrar NF-e - PED-" + p.id;

    document.getElementById("modalConteudo").innerHTML = `
      <div class="info-box" style="margin-top:0">
        Emita a NF-e no portal utilizado pela empresa e registre os dados abaixo.
      </div>

      <div style="display:grid;gap:10px;margin-top:14px">
        <label style="font-weight:900">
          Número da NF-e
          <input id="atlasNumeroNfe" value="${esc(p.numero_nfe || "")}" placeholder="Ex.: 12345">
        </label>

        <label style="font-weight:900">
          Série
          <input id="atlasSerieNfe" value="${esc(p.serie_nfe || "")}" placeholder="Ex.: 1">
        </label>

        <label style="font-weight:900">
          Chave de acesso
          <input id="atlasChaveNfe" value="${esc(p.chave_nfe || "")}" inputmode="numeric" maxlength="44" placeholder="44 números">
        </label>

        <button class="btn-ok" onclick="salvarRegistroNfeAtlas(${Number(p.id)})">
          Salvar NF-e e liberar quando separado
        </button>
      </div>`;

    document.getElementById("modalDetalhe").classList.add("ativo");
  };

  window.salvarRegistroNfeAtlas = async function(pedidoId){
    try{
      await window.AtlasFiscal.registrarNfe(pedidoId,{
        numero_nfe:document.getElementById("atlasNumeroNfe")?.value,
        serie_nfe:document.getElementById("atlasSerieNfe")?.value,
        chave_nfe:document.getElementById("atlasChaveNfe")?.value
      });

      fecharModalDetalhe?.();
      atlasToast("✅ NF-e registrada com sucesso.");
      await window.carregarTudo?.();
    }catch(e){
      if(window.AtlasModal?.erro){
        window.AtlasModal.erro(e?.message || String(e));
      }else{
        alert(e?.message || e);
      }
    }
  };


  // Abre o documento de PED diretamente, sem passar pelo modal de detalhes.
  // A autorização por obra continua sendo validada pela própria RPC do romaneio.
  window.atlasAbrirRomaneioPedidoDireto = async function(pedidoId){
    try{
      const id=Number(pedidoId);
      if(!Number.isSafeInteger(id)||id<1) throw new Error('Pedido inválido.');
      if(!window.AtlasExpedicaoLoader?.modulo) throw new Error('Módulo fiscal indisponível.');
      await window.AtlasExpedicaoLoader.modulo('fiscal');
      if(!window.AtlasRomaneio?.abrirDocumentoPedido) throw new Error('Romaneio não carregado.');
      await window.AtlasRomaneio.abrirDocumentoPedido(id);
    }catch(erro){
      console.error('Atlas PED: falha ao abrir romaneio',erro);
      window.AtlasModal?.erro?.('Não foi possível abrir o romaneio: '+(erro?.message||erro));
    }
  };

  /* Ação única do card: NF-e pendente abre o registro; demais status abrem o pedido. */
  window.acoesPedido = function(p){
    const st = String(p?.status || "").toUpperCase();
    if(st === "AGUARDANDO_NFE"){
      return `
        <button class="atlas-btn-abrir" type="button" onclick="abrirDetalhePedidoAtlas(${Number(p.id)})">Abrir</button>
        <button class="btn-mini btn-blue" onclick="abrirRegistroNfeAtlas(${Number(p.id)})">
          📄 Registrar NF-e
        </button>`;
    }
    // O romaneio está em Abrir → Documentos relacionados, não nas ações do cartão.
    return `<button class="atlas-btn-abrir" type="button" onclick="abrirDetalhePedidoAtlas(${Number(p.id)})">Abrir</button>`;
  };

})();


/* =========================================================
   ATLAS EXPEDIÇÃO 3.5.0 — ESCOPO POR OBRA + PERFIL

   REGRA CENTRAL:
   - OWNER id=1: visão e operação global.
   - Demais usuários: veem apenas pedidos relacionados à sua obra
     ou solicitações criadas por eles.
   - MASTER/ADMIN da obra de origem: autoriza, recusa e acompanha
     as etapas operacionais.
   - ALMOXARIFE da obra de origem: atua da separação em diante.
   - Usuário comum: solicita, acompanha e recebe no destino.

   IMPORTANTE:
   - O filtro visual NÃO é a única proteção.
   - As funções de ação também são bloqueadas por obra e perfil.
========================================================= */
(function(){
  "use strict";

  if(window.__ATLAS_EXP_ESCOPO_PERFIL_350__) return;
  window.__ATLAS_EXP_ESCOPO_PERFIL_350__ = true;

  function atlasNorm(v){
    return String(v ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim()
      .toUpperCase();
  }

  function atlasUsuario(){
    try{
      if(typeof window.usuarioAtual === "function") return window.usuarioAtual() || {};
    }catch(e){}
    try{
      return JSON.parse(
        localStorage.getItem("usuario_logado") ||
        localStorage.getItem("usuarioLogado") ||
        "{}"
      );
    }catch(e){ return {}; }
  }

  function atlasPerfil(){ return atlasNorm(atlasUsuario()?.perfil); }
  function atlasObraUsuario(){ return Number(atlasObraOperacionalId || 0); }
  function atlasObrasUsuario(){
    const u = atlasUsuario() || {};
    const ids = new Set();
    const principal = Number(u.obra_id || 0);
    if(principal) ids.add(principal);

    let liberadas = u.obras_liberadas;
    if(typeof liberadas === "string"){
      try{ liberadas = JSON.parse(liberadas); }catch(_){ liberadas = liberadas.split(/[;,|]/); }
    }
    if(!Array.isArray(liberadas)) liberadas = liberadas == null ? [] : [liberadas];
    liberadas.forEach(v => {
      const id = Number(v?.id ?? v?.obra_id ?? v);
      if(id) ids.add(id);
    });
    return [...ids];
  }
  function atlasOwnerGlobal(){ return Number(atlasUsuario()?.id) === 1; }
  function atlasPermissoes(){
    return atlasNorm(atlasUsuario()?.permissoes).split(/[;,|]/).map(x => x.trim()).filter(Boolean);
  }
  function atlasTemPermissao(...permissoes){
    const atuais = atlasPermissoes();
    return permissoes.some(p => atuais.includes(atlasNorm(p)));
  }
  function atlasEhGestor(){ return ["MASTER","ADMIN"].includes(atlasPerfil()); }
  function atlasEhAlmoxarife(){ return ["ALMOXARIFE","ALMOXARIFADO"].includes(atlasPerfil()); }
  function atlasEquipeOperacional(){
    return atlasEhGestor() || atlasEhAlmoxarife() || atlasTemPermissao("EXPEDICAO_SEPARAR","SEPARAR_PEDIDO");
  }
  function atlasEhResponsavelTransporte(){
    return atlasOwnerGlobal() || atlasTemPermissao("EXPEDICAO_TRANSPORTE","EXPEDICAO_ENTREGAR","ENTREGAR_MATERIAL");
  }

  function atlasPedidoPorId(id){
    const lista = window.pedidos || (typeof pedidos !== "undefined" ? pedidos : []) || [];
    return lista.find(p => Number(p?.id) === Number(id));
  }

  function atlasObraOrigem(p){ return Number(p?.obra_origem_id || 0); }
  function atlasObraDestino(p){ return Number(p?.obra_destino_id || p?.obra_id || 0); }
  function atlasMesmaObraOrigem(p){
    return atlasOwnerGlobal() || atlasObrasUsuario().includes(atlasObraOrigem(p));
  }
  function atlasMesmaObraDestino(p){
    return atlasOwnerGlobal() || atlasObrasUsuario().includes(atlasObraDestino(p));
  }

  function atlasPedidoDoUsuario(p){
    if(atlasOwnerGlobal()) return true;
    const u = atlasUsuario() || {};
    const uid = Number(u.id || u.usuario_id || 0);
    const ids = [
      p?.solicitante_id,
      p?.solicitado_por,
      p?.usuario_criacao_id,
      p?.criado_por_id,
      p?.usuario_id
    ].map(Number).filter(Boolean);
    if(uid && ids.includes(uid)) return true;

    const nome = atlasNorm(u.nome || u.usuario || u.email);
    if(!nome) return false;
    return [p?.solicitante, p?.usuario_criacao, p?.solicitado_por_nome]
      .some(v => atlasNorm(v) === nome);
  }

  function atlasPodeAutorizar(p){
    // Autorizar é uma decisão da ORIGEM; acesso à obra não basta para assumir esse papel.
    return atlasOwnerGlobal() || (atlasEhGestor() && atlasNaObraOrigemOperacional(p));
  }

  function atlasPodeSeparar(p){
    // Separar exige capacidade + posição operacional na ORIGEM.
    // obras_liberadas concede acesso/consulta, mas nunca transforma o usuário
    // em operador da origem. OWNER mantém o poder global administrativo.
    return atlasOwnerGlobal() || (atlasEquipeOperacional() && atlasNaObraOrigemOperacional(p));
  }

  function atlasPodeRetirada(p){
    // Saída/transporte também pertence ao lado remetente (ORIGEM).
    return atlasOwnerGlobal() || (atlasEhResponsavelTransporte() && atlasNaObraOrigemOperacional(p));
  }
  function atlasPodeNfe(p){ return atlasPodeAutorizar(p); }

  /*
   * Contexto operacional da Expedição:
   * obras_liberadas definem o que o usuário pode consultar/acompanhar, mas não
   * transformam todas essas obras na posição operacional atual do usuário.
   * Para decidir quem está do lado remetente e quem está do lado destinatário,
   * usamos a obra operacional principal definida em atlas_usuario_obras. Isso
   * impede que um MASTER com acesso às duas obras assuma os dois lados da remessa.
   */
  function atlasNaObraOrigemOperacional(p){
    if(atlasOwnerGlobal()) return true;
    if(p?._atlas_contexto) return atlasNorm(p._atlas_contexto.papel_no_pedido) === "ORIGEM";
    return !!atlasObraUsuario() && atlasObraUsuario() === atlasObraOrigem(p);
  }
  function atlasNaObraDestinoOperacional(p){
    if(atlasOwnerGlobal()) return true;
    if(p?._atlas_contexto) return atlasNorm(p._atlas_contexto.papel_no_pedido) === "DESTINO";
    return !!atlasObraUsuario() && atlasObraUsuario() === atlasObraDestino(p);
  }
  function atlasPodeReceber(p){
    if(atlasOwnerGlobal()) return true;
    if(p?._atlas_contexto) return p._atlas_contexto.pode_receber === true;
    return atlasNaObraDestinoOperacional(p);
  }

  // As obras extras configuradas em Permissões > Empresas / obras visíveis
  // servem somente à CONSULTA na Expedição. Nunca concedem operação na origem,
  // recebimento no destino ou acesso administrativo ao patrimônio.
  function atlasObrasVisiveisExpedicao(){
    const ids = new Set(atlasObrasUsuario());
    for(const permissao of atlasPermissoes()){
      const match = /^EXPEDICAO_OBRA_([1-9]\d*)$/.exec(permissao);
      if(match) ids.add(Number(match[1]));
    }
    return ids;
  }

  function atlasPodeAcompanhar(p){
    if(atlasOwnerGlobal()) return true;
    const visiveis = atlasObrasVisiveisExpedicao();
    return atlasPedidoDoUsuario(p)
      || visiveis.has(atlasObraOrigem(p))
      || visiveis.has(atlasObraDestino(p));
  }

  window.AtlasExpedicaoPermissoes = Object.freeze({
    ownerGlobal: atlasOwnerGlobal,
    podeAutorizar: atlasPodeAutorizar,
    podeSeparar: atlasPodeSeparar,
    podeRetirada: atlasPodeRetirada,
    podeReceber: atlasPodeReceber,
    podeAcompanhar: atlasPodeAcompanhar,
    pedidoDoUsuario: atlasPedidoDoUsuario,
    mesmaObraOrigem: atlasMesmaObraOrigem,
    mesmaObraDestino: atlasMesmaObraDestino
  });

  function atlasStatus(p){ return atlasNorm(p?.status).replaceAll(" ", "_"); }

  function atlasAjustarAbaRetirada(){
    const podeVerRetirada = atlasEhResponsavelTransporte();
    const botao = [...document.querySelectorAll(".tab-btn")].find(btn => {
      const onclick = btn.getAttribute("onclick") || "";
      return onclick.includes("'retirada'") || onclick.includes('"retirada"');
    });
    const secao = document.getElementById("tab-retirada");
    if(botao){ botao.style.display = podeVerRetirada ? "" : "none"; botao.setAttribute("aria-hidden", podeVerRetirada ? "false" : "true"); }
    if(secao){ secao.style.display = podeVerRetirada ? "" : "none"; secao.setAttribute("aria-hidden", podeVerRetirada ? "false" : "true"); }
  }

  function atlasAjustarAbaAprovacao(){
    const podeVerAprovacao = atlasOwnerGlobal() || atlasEhGestor();

    const botao = [...document.querySelectorAll(".tab-btn")]
      .find(btn => {
        const onclick = btn.getAttribute("onclick") || "";
        return onclick.includes("'solicitacoes'") ||
               onclick.includes('"solicitacoes"');
      });

    const secao = document.getElementById("tab-solicitacoes");

    if(botao){
      botao.style.display = podeVerAprovacao ? "" : "none";
      botao.setAttribute("aria-hidden", podeVerAprovacao ? "false" : "true");
    }

    if(secao){
      secao.style.display = podeVerAprovacao ? "" : "none";
      secao.setAttribute("aria-hidden", podeVerAprovacao ? "false" : "true");
    }

    /*
     * Se um usuário sem permissão entrou por URL ou ficou com a aba
     * ativa no navegador, volta automaticamente ao Catálogo.
     */
    if(!podeVerAprovacao && secao?.classList.contains("active")){
      const botaoCatalogo = [...document.querySelectorAll(".tab-btn")]
        .find(btn => {
          const onclick = btn.getAttribute("onclick") || "";
          return onclick.includes("'catalogo'") ||
                 onclick.includes('"catalogo"');
        });

      if(typeof window.abrirAba === "function"){
        window.abrirAba("catalogo", botaoCatalogo || null);
      }
    }
  }

  // PED e RP têm sequências de IDs independentes. Ordenar pela data do evento,
  // usando UTC para timestamps legados sem fuso, gravados em ISO pelo Atlas.
  function atlasTempoFila(...datas){
    for(const valor of datas){
      if(!valor)continue;
      let texto=String(valor).trim().replace(" ","T");
      if(/^\d{4}-\d{2}-\d{2}T/.test(texto)&&!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(texto))texto+="Z";
      const tempo=Date.parse(texto);
      if(Number.isFinite(tempo))return tempo;
    }
    return 0;
  }
  function atlasTempoPedidoFila(p,id){
    const criado=[p.data_criacao,p.criado_em];
    if(id==="listaHistorico")return atlasTempoFila(p.data_recebimento_obra,p.data_recebimento,p.updated_at,...criado);
    if(id==="listaTransito"||id==="listaReceber")return atlasTempoFila(p.data_saida_cd,...criado);
    return atlasTempoFila(...criado);
  }
  function atlasOrdenarFila(el){
    if(!el)return;
    const cards=[...el.children].filter(c=>c.classList.contains('pedido-card'));
    cards.sort((a,b)=>Number(b.dataset.atlasOrdemFila||0)-Number(a.dataset.atlasOrdemFila||0)||Number(b.dataset.atlasIdFila||0)-Number(a.dataset.atlasIdFila||0));
    for(const card of cards)el.appendChild(card);
  }
  function atlasListaEscopo(id, arr, vazio){
    const el = document.getElementById(id);
    if(!el) return;
    if(!arr.length){
      el.innerHTML = `<div class="cart-empty">${typeof esc === "function" ? esc(vazio) : vazio}</div>`;
      return;
    }
    el.innerHTML = arr.map(p => {
      const html=typeof pedidoHTML === "function" ? pedidoHTML(p) : "";
      const tempo=atlasTempoPedidoFila(p,id);
      return html.replace('class="pedido-card',`data-atlas-ordem-fila="${tempo}" data-atlas-id-fila="${Number(p.id)||0}" class="pedido-card`);
    }).join("");
    atlasOrdenarFila(el);
  }

  /* Mantém exatamente as classes e a grade compacta dos pedidos do Atlas.
     Os IDs das remessas não são tratados como IDs de pedidos de retirada. */
  function atlasCardRemessaPatrimonial(r,painel){
    const origem = r.obra_origem_nome || nomeObra(r.obra_origem_id);
    const destino = r.obra_destino_nome || nomeObra(r.obra_destino_id);
    const rawStatus = String(r.status || "").toUpperCase();
    const status = ({"ESTOQUE":"ESTOQUE","EM_USO":"EM USO","ANALISE_FISCAL":"ANÁLISE FISCAL","AGUARDANDO_NFE":"AGUARDANDO NF-E","AGUARDANDO_EXPEDICAO":"LIBERADO","EM_TRANSITO":"EM TRÂNSITO","MANUTENCAO":"MANUTENÇÃO","BAIXADO":"BAIXADO","RESERVADO":"RESERVADO"})[rawStatus] || rawStatus.replaceAll("_"," ");
    const pendenteFiscal=["ANALISE_FISCAL","AGUARDANDO_NFE","AGUARDANDO_EXPEDICAO"].includes(rawStatus);
    const quantidade = Number(r.total_itens || 0);
    return `<div class="pedido-card atlas-pedido-compacto" data-atlas-ordem-fila="${painel==='listaHistorico'?atlasTempoFila(r.recebido_em,r.enviado_em):atlasTempoFila(r.enviado_em)}" data-atlas-id-fila="${Number(r.id)||0}" data-remessa-patrimonial="${Number(r.id)}" onclick="if(!event.target.closest('button,a,input,select,textarea')) ${pendenteFiscal?'atlasAbrirRomaneioPatrimonial':'atlasAbrirRemessaPatrimonial'}(${Number(r.id)})">
      <div class="atlas-pedido-row">
        <div>
          <div class="atlas-pedido-numero">RP-${Number(r.id)}</div>
        </div>
        <div class="atlas-pedido-main">
          <div class="atlas-pedido-destino" title="${esc(origem)} → ${esc(destino)}">${esc(origem)} <span aria-hidden="true">→</span> ${esc(destino)}</div>
          <div class="atlas-pedido-meta">${esc(r.enviado_por_nome || "-")} • Transferência patrimonial</div>
        </div>
        <div class="atlas-pedido-status">
          <span class="badge-status ${statusClass(r.status)}">${esc(status)}</span>
          <div class="pedido-small">${quantidade} item(ns)</div>
        </div>
        <div class="atlas-pedido-actions"><button class="atlas-btn-abrir" type="button" onclick="${pendenteFiscal?'atlasAbrirRomaneioPatrimonial':'atlasAbrirRemessaPatrimonial'}(${Number(r.id)})">${pendenteFiscal?'Romaneio':'Abrir'}</button></div>
      </div>
    </div>`;
  }

  /* RP utiliza a apresentação oficial do modal, mas nunca o identificador
     nem as operações de um PED. Não altera a proteção de pedidos existente. */
  // RP: o banco valida vínculo de atuação e permissão de própria remessa.
  const atlasRPRecebimentosEmAndamento = new Set();
  function atlasPodeReceberRemessaPatrimonial(remessa){
    return atlasNorm(remessa?.status).replaceAll(" ","_")==="EM_TRANSITO" && atlasRPReceberIds.has(Number(remessa?.id));
  }

  window.atlasConfirmarRecebimentoRemessaPatrimonial=async function(id){
    const remessaId=Number(id);
    if(!Number.isSafeInteger(remessaId) || remessaId < 1 || atlasRPRecebimentosEmAndamento.has(remessaId)) return;
    const remessa=atlasRemessasPatrimoniais.find(r=>Number(r.id)===remessaId);
    if(!remessa || !atlasPodeReceberRemessaPatrimonial(remessa)){
      return atlasToast("⚠ Recebimento não autorizado. Confira o acesso à obra de destino e a permissão para receber a própria remessa.");
    }
    atlasRPRecebimentosEmAndamento.add(remessaId);
    const botao=document.getElementById("atlasRPBtnReceber");
    if(botao) botao.disabled=true;
    try{
      if(typeof window.AtlasModal?.recebimento !== "function") throw new Error("Modal de recebimento não carregado.");
      const decisao=await window.AtlasModal.recebimento({
        id:remessaId,
        _atlas_codigo_curto:`RP-${remessaId}`,
        obra_origem_id:remessa.obra_origem_id,
        obra_destino_id:remessa.obra_destino_id,
        solicitante:remessa.enviado_por_nome || "-",
        motorista_nome:remessa.motorista || remessa.motorista_nome || "-",
        transportadora:remessa.veiculo || remessa.transportadora || "-",
        veiculo_placa:remessa.placa || remessa.veiculo_placa || "-"
      });
      if(!decisao) return;

      // Não confiar no estado de uma tela que pode estar aberta há minutos.
      // A RPC é a autoridade final sobre a transação, mas revalidamos também aqui.
      await atlasAtualizarRecebimentosRP();
      const {data:atual,error:erroLeitura}=await db().from("atlas_patrimonio_remessas")
        .select("*").eq("id",remessaId).maybeSingle();
      if(erroLeitura) throw erroLeitura;
      if(!atual || atlasNorm(atual.status).replaceAll(" ","_") !== "EM_TRANSITO"){
        throw new Error("A remessa mudou de situação. Atualize a Expedição antes de tentar novamente.");
      }
      if(!atlasPodeReceberRemessaPatrimonial(atual)){
        throw new Error("Recebimento não autorizado para este funcionário.");
      }
      const usuario=atlasUsuario();
      const localizacao=String(document.getElementById("atlasRPLocalRecebimento")?.value || "").trim();
      const {data,error}=await db().rpc("atlas_receber_transferencia_patrimonial",{
        p_remessa_id:remessaId,
        p_recebido_por_id:Number(usuario?.id || usuario?.usuario_id || 0) || null,
        p_recebido_por_nome:usuario?.nome || usuario?.usuario || "Usuário não identificado",
        p_condicao:decisao.divergencia?"DIVERGENCIA":"BOA",
        p_observacao_recebimento:decisao.observacao || null,
        p_localizacao_destino:localizacao || null,
        p_status_destino:decisao.status_final || null
      });
      if(error) throw error;
      fecharModalDetalhe();
      const quantidadeRP=Number(data || 0);
      const confirmacaoRP=decisao.divergencia
        ?'Divergência registrada. Patrimônio não transferido até regularização.'
        :`Remessa recebida com sucesso. ${quantidadeRP} ${quantidadeRP === 1 ? 'patrimônio processado' : 'patrimônios processados'}.`;
      if(typeof window.bdrAvisoAtlas === "function")window.bdrAvisoAtlas(confirmacaoRP,'Recebimento patrimonial',decisao.divergencia?'warning':'success',7500);
      else atlasToast((decisao.divergencia?'⚠ ':'✓ ')+confirmacaoRP);
      try{ await carregarTudo(); }
      catch(erroAtualizacao){ console.warn("Atlas RP: recebimento concluído; atualize a lista:",erroAtualizacao); }
      // Aviso ao remetente gravado pela RPC na mesma transação.

    }catch(erro){
      console.error("Atlas RP: falha ao receber remessa",erro);
      window.AtlasModal?.erro?.("Não foi possível concluir o recebimento patrimonial: " + (erro?.message || erro));
    }finally{
      atlasRPRecebimentosEmAndamento.delete(remessaId);
      if(botao?.isConnected) botao.disabled=false;
    }
  };

  window.atlasAbrirRomaneioPatrimonial=async function(remessaId){
    try{
      const id=Number(remessaId);
      if(!Number.isSafeInteger(id)||id<1)throw new Error('Código de remessa inválido.');
      if(!window.AtlasExpedicaoLoader?.modulo)throw new Error('Módulo fiscal da Expedição indisponível.');
      await window.AtlasExpedicaoLoader.modulo('fiscal');
      if(!window.AtlasRomaneio?.abrirRemessa)throw new Error('O romaneio patrimonial ainda não foi carregado.');
      await window.AtlasRomaneio.abrirRemessa(id);
    }catch(erro){
      console.error('Atlas RP: falha ao abrir romaneio',erro);
      window.AtlasModal?.erro?.('Não foi possível abrir o romaneio patrimonial: '+(erro?.message||erro));
    }
  };

  // Botões documentais exclusivos da RP. PED mantém o fluxo existente.
  function atlasRPDocumentos(remessaId,fiscal,indisponivel=false){
    const id=Number(remessaId);
    if(!Number.isSafeInteger(id)||id<1)return '';
    const btn=(icone,rotulo,acao)=>'<button type="button" class="atlas-rp-doc-icon" title="'+rotulo+'" aria-label="'+rotulo+'" onclick="'+acao+'"><i class="fa-solid '+icone+'" aria-hidden="true"></i></button>';
    const linha=(icone,titulo,sub,acoes)=>'<div class="atlas-rp-doc-linha"><i class="fa-solid '+icone+' atlas-rp-doc-tipo" aria-hidden="true"></i><div class="atlas-rp-doc-nome"><b>'+titulo+'</b><small>'+sub+'</small></div><div class="atlas-rp-doc-acoes">'+acoes+'</div></div>';
    let html=linha('fa-file-lines','Romaneio patrimonial','RP-'+id+' · PDF',
      btn('fa-eye','Visualizar romaneio','atlasAbrirRomaneioPatrimonial('+id+')')+
      btn('fa-download','Salvar romaneio em PDF (impressão)','atlasSalvarRomaneioRP('+id+',this)'));
    if(['NFE_EMITIDA','PDF_TESTE'].includes(fiscal?.decisao)&&fiscal.tem_pdf===true){
      const teste=fiscal.decisao==='PDF_TESTE';
      html+=linha('fa-file-pdf',teste?'PDF de teste':'Nota fiscal — DANFE',teste?'Sem validade fiscal · PDF':(fiscal.numero_nfe?'NF-e '+esc(String(fiscal.numero_nfe))+' · PDF':'Documento fiscal · PDF'),
        btn('fa-eye',teste?'Visualizar PDF de teste':'Visualizar DANFE','atlasVisualizarDocumentoRP('+id+',this)')+
        btn('fa-download',teste?'Baixar PDF de teste':'Baixar DANFE','atlasBaixarDocumentoRP('+id+',\'PDF\',this)'));
    }
    if(fiscal?.decisao==='NFE_EMITIDA'&&fiscal.tem_xml===true)html+=linha('fa-file-code','XML da NF-e','Arquivo fiscal',btn('fa-download','Baixar XML','atlasBaixarDocumentoRP('+id+',\'XML\',this)'));
    if(fiscal?.decisao==='DISPENSADA')html+='<small>NF-e dispensada pelo Fiscal.</small>';
    else if(fiscal?.decisao==='EXIGE_NFE')html+='<small>Aguardando NF-e.</small>';
    else if(fiscal?.decisao==='PDF_TESTE'&&fiscal.tem_pdf!==true)html+='<small>PDF de teste indisponível. Sem validade fiscal.</small>';
    else if(fiscal?.decisao==='NFE_EMITIDA'&&fiscal.tem_pdf!==true)html+='<small>DANFE indisponível.</small>';
    else if(!fiscal?.decisao||fiscal.decisao==='PENDENTE')html+='<small>'+(indisponivel?'Documentação fiscal indisponível. Consulte o romaneio.':'Sem NF-e vinculada.')+'</small>';
    return html+'<div class="atlas-rp-doc-legenda"><span><i class="fa-solid fa-eye" aria-hidden="true"></i> Visualizar</span><span><i class="fa-solid fa-download" aria-hidden="true"></i> Salvar / baixar PDF</span></div>';
  }
  async function atlasAcaoDocumentoRP(botao,acao){
    if(botao?.disabled)return false;
    if(botao)botao.disabled=true;
    try{
      if(!window.AtlasExpedicaoLoader?.modulo)throw new Error('Módulo fiscal indisponível.');
      await window.AtlasExpedicaoLoader.modulo('fiscal');
      await acao(window.AtlasRomaneio);
      return true;
    }catch(e){if(window.AtlasModal?.erro)window.AtlasModal.erro('Não foi possível acessar o documento: '+(e.message||e));else atlasToast('⚠ '+(e.message||e));return false;}
    finally{if(botao?.isConnected)botao.disabled=false;}
  }
  window.atlasBaixarDocumentoRP=async function(id,tipo,botao){
    await atlasAcaoDocumentoRP(botao,r=>r.baixarDocumentoRemessa(id,tipo));
  };
  window.atlasVisualizarDocumentoRP=async function(id,botao){
    if(botao?.disabled)return;
    const aba=window.open('about:blank','_blank');
    if(!aba)return atlasToast('⚠ Permita a abertura de uma nova aba para visualizar o PDF.');
    try{aba.opener=null;}catch(_){}
    const ok=await atlasAcaoDocumentoRP(botao,r=>r.visualizarDocumentoRemessa(id,aba));
    // location.replace inicia navegação assíncrona: não inspecionar href aqui.
    if(!ok){try{aba.close();}catch(_){}}
  };
  window.atlasSalvarRomaneioRP=async function(id,botao){
    await atlasAcaoDocumentoRP(botao,async r=>{
      if(!r?.abrirRemessa||!r?.imprimir)throw new Error('Romaneio indisponível.');
      await r.abrirRemessa(Number(id));
      r.imprimir();
    });
  };

  window.atlasAbrirRemessaPatrimonial = async function(id){
    const remessa = atlasRemessasPatrimoniais.find(r=>Number(r.id)===Number(id));
    if(!remessa) return atlasToast("⚠ Transferência não encontrada. Atualize a tela.");
    const u = atlasUsuario();
    const escopo = atlasObrasVisiveisExpedicao();
    const nome = atlasNorm(u.nome || "");
    if(Number(u.id || u.usuario_id) !== 1 &&
       !escopo.has(Number(remessa.obra_origem_id)) &&
       !escopo.has(Number(remessa.obra_destino_id)) &&
       !(nome && nome === atlasNorm(remessa.enviado_por_nome))){
      return atlasToast("⚠ Você não possui acesso a esta transferência.");
    }
    try{
      // Permissões podem ter sido salvas com a tela aberta.
      const atual=await db().from("atlas_patrimonio_remessas").select("*").eq("id",Number(id)).maybeSingle();
      if(atual.error)throw atual.error;
      if(!atual.data)throw new Error("Remessa indisponível.");
      Object.assign(remessa,atual.data);
      if(atlasNorm(remessa.status).replaceAll(" ","_")==="EM_TRANSITO")await atlasAtualizarRecebimentosRP();
      // A RPC já devolve os itens e os metadados fiscais sem baixar PDF/XML.
      let fiscal=null,fiscalIndisponivel=false;
      try{
        const res=await db().rpc('atlas_rp_piloto_ler',{p_id:Number(id)});
        if(res.error)throw res.error;
        fiscal=res.data||null;
      }catch(e){fiscalIndisponivel=true;console.warn('Atlas RP: documentação fiscal indisponível',e.message||e);}
      let itens=fiscal?.itens_remessa;
      if(!Array.isArray(itens)){
        const {data,error}=await db().from("atlas_patrimonio_remessa_itens").select("*").eq("remessa_id",Number(id)).order("id",{ascending:true});
        if(error)throw error;
        itens=data||[];
      }
      const modal = document.getElementById("modalDetalhe");
      const titulo = document.getElementById("modalTitulo");
      const box = document.getElementById("modalConteudo");
      if(!modal || !box) throw new Error("Modal oficial da Expedição indisponível.");
      // Estilo exclusivo da RP: não interfere no modal de pedidos PED.
      if(!document.getElementById("atlasRecebimentoRPDetalheCss")){
        const css=document.createElement("style");
        css.id="atlasRecebimentoRPDetalheCss";
        css.textContent=`
          #modalDetalhe:has(.atlas-rp-layout){background:rgba(15,23,42,.53)}
          #modalDetalhe.atlas-recebimento:has(.atlas-rp-layout) .modal{width:min(680px,calc(100vw - 24px))!important;max-width:680px!important;max-height:calc(100dvh - 24px);padding:0!important;border-radius:13px;overflow:hidden}
          #modalDetalhe:has(.atlas-rp-layout) .modal-head{padding:10px 14px;background:#fff;color:#991b1b;border-bottom:1px solid #e5e7eb;font-size:13px;font-weight:750}
          #modalDetalhe:has(.atlas-rp-layout) .fechar-modal{display:grid;place-items:center;min-width:28px;width:28px;height:28px;padding:0!important;border:1px solid #e2e8f0;border-radius:7px;background:#fff;color:#475569;font-size:13px;line-height:1;box-shadow:none}
          #modalDetalhe:has(.atlas-rp-layout) .fechar-modal:hover{background:#fff1f2;color:#991b1b;border-color:#fecdd3}
          #modalDetalhe:has(.atlas-rp-layout) .modal-body{padding:0!important;overflow:hidden;display:flex;flex-direction:column;min-height:0}
          .atlas-rp-layout{display:flex;flex-direction:column;min-height:0;color:#17233a;font-size:12px}
          .atlas-rp-layout .atlas-rp-scroll{min-height:0;overflow:auto;padding:12px 14px;display:grid;gap:10px;overscroll-behavior:contain}
          .atlas-rp-layout .atlas-rp-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
          .atlas-rp-layout .atlas-rp-num{font-size:20px;line-height:1.15;font-weight:850;display:flex;gap:8px;align-items:center}
          .atlas-rp-layout .atlas-rp-etapas{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2px;position:relative;flex:0 1 350px;min-width:290px;max-width:100%}
          .atlas-rp-layout .atlas-rp-etapas:before{content:"";position:absolute;top:13px;left:12.5%;right:12.5%;height:2px;background:#dbe4ef}
          .atlas-rp-layout .atlas-rp-etapa{position:relative;text-align:center;font-size:9px;color:#64748b;font-weight:800;line-height:1.3}
          .atlas-rp-layout .atlas-rp-etapa i{width:27px;height:27px;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 5px;background:#e2e8f0;color:#64748b;font-size:10px;font-style:normal}
          .atlas-rp-layout .atlas-rp-etapa.ok i{background:#16a34a;color:#fff}
          .atlas-rp-layout .atlas-rp-etapa.atual i{background:#2563eb;color:#fff}
          @media(max-width:560px){.atlas-rp-layout .atlas-rp-etapas{flex:1 1 100%;min-width:0;width:100%}}
          .atlas-rp-layout .atlas-rp-rota{display:grid;grid-template-columns:minmax(0,1fr) 18px minmax(0,1fr);align-items:center;gap:9px;padding:9px 10px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc}
          .atlas-rp-layout .atlas-rp-rota>i{text-align:center;color:#94a3b8;font-size:12px}
          .atlas-rp-layout small{display:block;color:#64748b;font-size:10px;line-height:1.4;font-weight:550}
          .atlas-rp-layout .atlas-rp-rota b{display:block;overflow-wrap:anywhere;font-size:12px;line-height:1.3}
          .atlas-rp-layout .atlas-rp-meta{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;padding:0 2px}
          .atlas-rp-layout .atlas-rp-meta b,.atlas-rp-layout .atlas-rp-transporte b{font-size:11px;font-weight:650;overflow-wrap:anywhere}
          .atlas-rp-layout .atlas-rp-transporte{display:grid;grid-template-columns:minmax(0,1fr) minmax(65px,.6fr) minmax(0,1fr);gap:8px;padding:8px 10px;border-top:1px solid #eef2f7;border-bottom:1px solid #eef2f7}
          .atlas-rp-layout .atlas-rp-itens{border:1px solid #e2e8f0;border-radius:8px;overflow:hidden}
          .atlas-rp-layout .atlas-rp-secao-titulo{padding:7px 10px;font-size:11px;font-weight:750;background:#f8fafc;color:#334155}
          .atlas-rp-layout .atlas-rp-itens-lista{max-height:168px;overflow:auto}
          .atlas-rp-layout .atlas-rp-item{display:grid;grid-template-columns:minmax(100px,.8fr) minmax(0,1.5fr) auto;gap:8px;align-items:center;padding:8px 10px;border-top:1px solid #eef2f7;font-size:11px}
          .atlas-rp-layout .atlas-rp-item b,.atlas-rp-layout .atlas-rp-item span{overflow-wrap:anywhere}
          .atlas-rp-layout .atlas-rp-item .atlas-rp-qtd{white-space:nowrap;color:#475569;font-weight:650}
          .atlas-rp-layout .atlas-rp-baixo{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:start}
          .atlas-rp-layout .atlas-rp-historico,.atlas-rp-layout .atlas-rp-docs{border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;min-width:0}
          .atlas-rp-layout .atlas-rp-historico summary{cursor:pointer;font-size:11px;font-weight:700;color:#334155}
          .atlas-rp-layout .atlas-rp-historico p{margin:7px 0 0;font-size:10px;line-height:1.5;color:#475569;overflow-wrap:anywhere}
          .atlas-rp-layout .atlas-rp-docs{display:grid;gap:5px}
          .atlas-rp-layout .atlas-rp-docs>strong{font-size:11px;color:#334155;font-weight:700}
          .atlas-rp-layout .atlas-rp-doc-btn{display:flex;align-items:center;gap:7px;justify-content:flex-start;text-align:left;width:100%;padding:6px 8px;min-height:28px;border:1px solid #dbe4ef;border-radius:6px;background:#fff;color:#174986;font-size:11px;font-weight:700;cursor:pointer;box-shadow:none}
          .atlas-rp-layout .atlas-rp-doc-btn:hover{background:#f1f5f9}.atlas-rp-layout .atlas-rp-doc-btn:disabled{opacity:.55;cursor:wait}
          .atlas-rp-layout .atlas-rp-doc-linha{display:flex;align-items:center;gap:7px;min-width:0;border-top:1px solid #eef2f7;padding:7px 0}
          .atlas-rp-layout .atlas-rp-doc-tipo{width:24px;height:26px;display:grid;place-items:center;flex-shrink:0;border-radius:5px;background:#eff6ff;color:#174986;font-size:12px}
          .atlas-rp-layout .atlas-rp-doc-nome{min-width:0;flex:1}
          .atlas-rp-layout .atlas-rp-doc-nome b{display:block;font-size:11px;line-height:1.3;overflow-wrap:anywhere}
          .atlas-rp-layout .atlas-rp-doc-acoes{display:flex;gap:4px;flex-shrink:0}
          .atlas-rp-layout .atlas-rp-doc-icon{width:28px;height:28px;display:grid;place-items:center;border:1px solid #dbe4ef;border-radius:6px;background:#fff;color:#174986;padding:0!important;cursor:pointer;box-shadow:none;font-size:12px}
          .atlas-rp-layout .atlas-rp-doc-icon:hover{background:#eff6ff;border-color:#bfdbfe}
          .atlas-rp-layout .atlas-rp-doc-icon:disabled{opacity:.5;cursor:wait}
          .atlas-rp-layout .atlas-rp-doc-legenda{display:flex;flex-wrap:wrap;gap:5px 9px;color:#64748b;font-size:9px;padding-top:3px}
          .atlas-rp-layout .atlas-rp-doc-legenda i{margin-right:2px}
          .atlas-rp-layout .atlas-rp-footer{display:flex;align-items:flex-end;gap:8px;padding:10px 14px;border-top:1px solid #e2e8f0;background:#f8fafc;flex-shrink:0}
          .atlas-rp-layout .atlas-rp-local{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0;color:#475569;font-size:10px;font-weight:650}
          .atlas-rp-layout .atlas-rp-local input{width:100%;box-sizing:border-box;padding:8px 9px;border:1px solid #cbd5e1;border-radius:7px;font:inherit;font-size:13px;min-height:35px;background:#fff;color:#0f172a}
          .atlas-rp-layout .atlas-rp-confirmar{background:#15803d;border:0;border-radius:7px;color:#fff;font-size:11px;font-weight:750;padding:9px 12px;min-height:35px;cursor:pointer;white-space:nowrap}
          .atlas-rp-layout .atlas-rp-confirmar:disabled{opacity:.55;cursor:wait}
          .atlas-rp-layout .atlas-rp-aviso{padding:9px 14px;margin:0;color:#92400e;background:#fffbeb;font-size:11px;border-top:1px solid #fde68a}
          @media(max-width:560px){
            #modalDetalhe.atlas-recebimento:has(.atlas-rp-layout) .modal{width:100%!important;max-height:calc(100dvh - 12px)}
            .atlas-rp-layout .atlas-rp-scroll{padding:10px;gap:8px}
            .atlas-rp-layout .atlas-rp-rota{gap:5px;padding:7px}
            .atlas-rp-layout .atlas-rp-meta,.atlas-rp-layout .atlas-rp-transporte{gap:6px}
            .atlas-rp-layout .atlas-rp-item{grid-template-columns:minmax(88px,.9fr) minmax(0,1.15fr) auto;gap:5px;padding:7px}
            .atlas-rp-layout .atlas-rp-baixo{grid-template-columns:1fr}
            .atlas-rp-layout .atlas-rp-footer{flex-direction:column;align-items:stretch;padding:9px 10px;padding-bottom:max(9px,env(safe-area-inset-bottom))}
            .atlas-rp-layout .atlas-rp-local input{font-size:16px}
          }
        `;
        document.head.appendChild(css);
      }
      const e = v=>esc(v ?? "-");
      const origem=remessa.obra_origem_nome || nomeObra(remessa.obra_origem_id);
      const destino=remessa.obra_destino_nome || nomeObra(remessa.obra_destino_id);
      const finalizado=["RECEBIDA","RECEBIDO","RECEBIDA_DIVERGENCIA","RECEBIDO_COM_DIVERGENCIA"].includes(String(remessa.status).toUpperCase());
      const aReceber=atlasNorm(remessa.status).replaceAll(" ","_")==="EM_TRANSITO";
      const podeReceber=atlasPodeReceberRemessaPatrimonial(remessa);
      const uReceb=atlasUsuario(), propria=Number(remessa.enviado_por_id)===Number(uReceb?.id||uReceb?.usuario_id);
      const avisoRecebimento=propria
        ? "Confira em Usuários a permissão Receber a própria remessa (o OWNER tem acesso global às obras da empresa)."
        : "Recebimento reservado a funcionários autorizados a movimentar patrimônios na obra de destino.";
      const comDivergencia=["RECEBIDA_DIVERGENCIA","RECEBIDO_COM_DIVERGENCIA"].includes(atlasNorm(remessa.status));
      const etapas = [
        ["Transferido",true],["Em trânsito",aReceber || finalizado],["A receber",finalizado && !comDivergencia],["Recebido",finalizado && !comDivergencia]
      ].map(([label,ok],idx)=>{
        const emDestaque=!finalizado && ((aReceber && idx===(podeReceber?2:1)) || (!aReceber && idx===0));
        return `<div class="atlas-rp-etapa ${ok?"ok":emDestaque?"atual":""}"${emDestaque&&!ok?' aria-current="step"':""}><i aria-hidden="true">${ok?"✓":idx+1}</i>${label}</div>`;
      }).join("");
      modal.classList.add("atlas-recebimento");
      titulo.textContent="Detalhes da remessa";
      box.innerHTML=`
        <div class="atlas-rp-layout">
          <div class="atlas-rp-scroll">
            <div class="atlas-rp-top"><div class="atlas-rp-num">RP-${Number(remessa.id)} <span class="badge-status ${statusClass(remessa.status)}">${e(String(remessa.status).replaceAll("_"," "))}</span></div><div class="atlas-rp-etapas">${etapas}</div></div>
            <div class="atlas-rp-rota"><div><small>Origem</small><b>${e(origem)}</b></div><i class="fa-solid fa-arrow-right" aria-hidden="true"></i><div><small>Destino</small><b>${e(destino)}</b></div></div>
            <div class="atlas-rp-meta"><div><small>Responsável pelo envio</small><b>${e(remessa.enviado_por_nome)}</b></div><div><small>Data da saída</small><b>${e(dataBR(remessa.enviado_em))}</b></div></div>
            <div class="atlas-rp-transporte"><div><small>Motorista</small><b>${e(remessa.motorista || remessa.motorista_nome || "—")}</b></div><div><small>Placa</small><b>${e(remessa.placa || remessa.veiculo_placa || "—")}</b></div><div><small>Veículo / transportadora</small><b>${e(remessa.veiculo || remessa.transportadora || "—")}</b></div></div>
            <div class="atlas-rp-itens"><div class="atlas-rp-secao-titulo">Patrimônios (${itens.length})</div><div class="atlas-rp-itens-lista">${itens.map(i=>`<div class="atlas-rp-item"><b>${e(i.codigo_qr)}</b><span>${e(i.nome_bem)}</span><span class="atlas-rp-qtd">1 UN</span></div>`).join("") || '<div class="cart-empty">Nenhum patrimônio encontrado.</div>'}</div></div>
            <div class="atlas-rp-baixo">
              <details class="atlas-rp-historico" id="atlasRecHistorico"><summary>Histórico da remessa</summary><p>Saída: ${e(dataBR(remessa.enviado_em))}<br>${e(origem)} → ${e(destino)}<br>Enviado por: ${e(remessa.enviado_por_nome)}${remessa.recebido_em?`<br>Recebimento: ${e(dataBR(remessa.recebido_em))}<br>Recebido por: ${e(remessa.recebido_por_nome)}`:""}${remessa.observacao_recebimento?`<br>Observação: ${e(remessa.observacao_recebimento)}`:""}</p></details>
              <section class="atlas-rp-docs"><strong>Documentos da remessa</strong>${atlasRPDocumentos(remessa.id,fiscal,fiscalIndisponivel)}</section>
            </div>
          </div>
          ${podeReceber?`<div class="atlas-rp-footer"><label class="atlas-rp-local">Localização final (opcional)<input id="atlasRPLocalRecebimento" maxlength="180" placeholder="Ex.: Almoxarifado / Sala 2"></label><button id="atlasRPBtnReceber" class="atlas-rp-confirmar" type="button" onclick="atlasConfirmarRecebimentoRemessaPatrimonial(${Number(remessa.id)})">✓ Confirmar recebimento</button></div>`:aReceber?`<div class="atlas-rp-aviso">⚠ ${e(avisoRecebimento)}</div>`:!finalizado?`<div class="atlas-rp-aviso">⚠ Remessa em ${e(String(remessa.status).replaceAll("_"," "))}. Conclua a expedição antes do recebimento.</div>`:""}
        </div>`;
      modal.classList.add("ativo");
    }catch(erro){
      console.error("Atlas: não foi possível abrir remessa patrimonial",erro);
      atlasToast("⚠ Falha ao carregar os detalhes da transferência.");
    }
  };

  function atlasRenderizarRemessasPatrimoniais(){
    const u = atlasUsuario();
    const uid = Number(u.id || u.usuario_id || 0);
    const operacional = Number(atlasObraOperacionalId || 0);
    const escopo = atlasObrasVisiveisExpedicao();
    const normalizar = v => atlasNorm(v);
    const nomeAtual = normalizar(u.nome || "");
    const visiveis = atlasRemessasPatrimoniais.filter(r =>
      atlasRPReceberIds.has(Number(r.id)) || atlasFiscalRemessasIds.has(Number(r.id)) || uid === 1 ||
      escopo.has(Number(r.obra_origem_id)) ||
      escopo.has(Number(r.obra_destino_id)) ||
      (nomeAtual && normalizar(r.enviado_por_nome) === nomeAtual)
    );

    const emTransito = r => normalizar(r.status).replaceAll(" ", "_") === "EM_TRANSITO";
    const destino = visiveis.filter(r => atlasPodeReceberRemessaPatrimonial(r));
    const transito = visiveis.filter(r => emTransito(r) && !atlasPodeReceberRemessaPatrimonial(r) &&
      (uid === 1 || Number(r.enviado_por_id)===uid ||
       (operacional && Number(r.obra_origem_id) === operacional) ||
       (nomeAtual && normalizar(r.enviado_por_nome) === nomeAtual)));
    const fiscal = visiveis.filter(r => ["ANALISE_FISCAL","AGUARDANDO_NFE","AGUARDANDO_EXPEDICAO"].includes(normalizar(r.status).replaceAll(" ","_"))
      && (atlasFiscalRemessasIds.has(Number(r.id)) || uid===1 || escopo.has(Number(r.obra_origem_id)) || Number(r.enviado_por_id)===uid));
    const historico = visiveis.filter(r =>
      ["RECEBIDA", "RECEBIDO", "RECEBIDA_DIVERGENCIA",
       "RECEBIDO_COM_DIVERGENCIA", "CANCELADA"].includes(
        normalizar(r.status).replaceAll(" ", "_")));

    for(const [id, remessas] of [
      ["listaRetirada", fiscal],
      ["listaTransito", transito],
      ["listaReceber", destino],
      ["listaHistorico", historico]
    ]){
      const el = document.getElementById(id);
      if(!el) continue;
      if(remessas.length){
        el.querySelector(".cart-empty")?.remove();
        el.insertAdjacentHTML("beforeend", remessas.map(r=>atlasCardRemessaPatrimonial(r,id)).join(""));
      }
    }

    // Mescla a ordem cronológica de PED e RP nas três filas compartilhadas.
    for(const id of ["listaRetirada","listaTransito","listaReceber","listaHistorico"]){
      atlasOrdenarFila(document.getElementById(id));
    }

    if(atlasRemessasErro){
      const el = document.getElementById("listaTransito");
      if(el){
        el.insertAdjacentHTML("beforeend",
          `<div class="cart-empty">Não foi possível consultar as transferências patrimoniais. Confira o console do navegador.</div>`);
      }
    }
  }

  /* Cada aba recebe somente os pedidos que cabem ao usuário atual. */
  window.renderizarPedidos = renderizarPedidos = function(){
    atlasAjustarAbaAprovacao();
    atlasAjustarAbaRetirada();

    const todos = (window.pedidos || (typeof pedidos !== "undefined" ? pedidos : []) || [])
      .filter(atlasPodeAcompanhar);

    const solicitacoes = todos.filter(p => {
      const st = atlasStatus(p);

      if(!["SOLICITADO","AGUARDANDO_AUTORIZACAO"].includes(st)){
        return false;
      }

      /*
       * REGRA OFICIAL ATLAS:
       * o solicitante não entra na fila de aprovação do próprio pedido.
       * A aba Solicitações é exclusiva de quem realmente pode decidir:
       * OWNER global ou MASTER/ADMIN da obra de origem.
       */
      return atlasPodeAutorizar(p);
    });

    const separacao = todos.filter(p =>
      atlasStatus(p) === "EM_SEPARACAO" && atlasPodeSeparar(p)
    );

    const retirada = todos.filter(p =>
      atlasStatus(p) === "AGUARDANDO_RETIRADA" && atlasPodeRetirada(p)
    );

    const receber = todos.filter(p =>
      atlasStatus(p) === "EM_TRANSITO" && atlasPodeReceber(p)
    );

    const transito = todos.filter(p => {
      if(atlasStatus(p) !== "EM_TRANSITO") return false;
      if(atlasOwnerGlobal()) return true;
      // Quem pertence ao destino trabalha pela fila A receber, não pela fila Em trânsito.
      if(atlasNaObraDestinoOperacional(p)) return false;
      return atlasNaObraOrigemOperacional(p) || atlasPedidoDoUsuario(p);
    });

    const historico = todos.filter(p => [
      "RECEBIDO","RECEBIDO_PARCIAL","RECUSADO","CANCELADO","ENTREGUE",
      "NEGADO","RECEBIDO_COM_DIVERGENCIA"
    ].includes(atlasStatus(p)));

    atlasListaEscopo(
      "listaSolicitacoes",
      solicitacoes,
      "Nenhuma solicitação da sua obra aguardando autorização."
    );
    atlasListaEscopo("listaSeparacao", separacao,
      "Nenhum pedido da sua obra aguardando separação.");
    atlasListaEscopo("listaRetirada", retirada,
      "Nenhum pedido da sua obra aguardando retirada.");
    atlasListaEscopo("listaTransito", transito,
      "Nenhum pedido relacionado à sua obra está em trânsito.");
    atlasListaEscopo("listaReceber", receber,
      "Nenhuma remessa destinada às suas obras está aguardando recebimento.");
    atlasListaEscopo("listaHistorico", historico,
      "Nenhum histórico relacionado à sua obra ou às suas solicitações.");
    atlasRenderizarRemessasPatrimoniais();
  };

  function atlasNegarAcao(msg){
    const texto = msg || "Esta etapa pertence à equipe da obra de origem do pedido.";

    if(window.AtlasModal?.erro){
      window.AtlasModal.erro(texto);
    }else if(typeof window.atlasToast === "function"){
      window.atlasToast("🔒 " + texto);
    }else{
      console.warn("Atlas Expedição:", texto);
    }

    return false;
  }

  function atlasProtegerFuncao(nome, regra, mensagem){
    const original = window[nome];
    if(typeof original !== "function" || original.__atlasProtegida350) return;
    const protegida = async function(pedidoId, ...args){
      const p = atlasPedidoPorId(pedidoId);
      if(!p || !regra(p)) return atlasNegarAcao(mensagem);
      return await original.call(this, pedidoId, ...args);
    };
    protegida.__atlasProtegida350 = true;
    window[nome] = protegida;
    try{ eval(`${nome}=window[nome]`); }catch(e){}
  }

  function atlasInstalarProtecoes(){
    atlasProtegerFuncao("autorizar", atlasPodeAutorizar, "Somente MASTER/ADMIN da obra de origem pode autorizar.");
    atlasProtegerFuncao("negar", atlasPodeAutorizar, "Somente MASTER/ADMIN da obra de origem pode recusar.");
    atlasProtegerFuncao("autorizarTodosAtlas", atlasPodeAutorizar, "Somente MASTER/ADMIN da obra de origem pode autorizar.");
    atlasProtegerFuncao("recusarTodosAtlas", atlasPodeAutorizar, "Somente MASTER/ADMIN da obra de origem pode recusar.");
    atlasProtegerFuncao("abrirAprovacaoParcialAtlas", atlasPodeAutorizar, "Somente MASTER/ADMIN da obra de origem pode decidir os itens.");
    atlasProtegerFuncao("confirmarAprovacaoParcialAtlas", atlasPodeAutorizar, "Somente MASTER/ADMIN da obra de origem pode decidir os itens.");
    atlasProtegerFuncao("iniciarSeparacaoAtlas", atlasPodeSeparar, "Somente a equipe da obra de origem pode iniciar a separação.");
    atlasProtegerFuncao("abrirSeparacaoGuiadaAtlas", atlasPodeSeparar, "Somente a equipe da obra de origem pode iniciar a separação.");
    atlasProtegerFuncao("reservar", atlasPodeSeparar, "Somente a equipe da obra de origem pode concluir a separação.");
    atlasProtegerFuncao("abrirRetirada", atlasPodeRetirada, "Somente o responsável por retirada e transporte da obra de origem pode executar esta etapa.");
    atlasProtegerFuncao("abrirRegistroNfeAtlas", atlasPodeNfe, "Somente MASTER/ADMIN da obra de origem pode registrar a NF-e.");
    atlasProtegerFuncao("confirmarRecebimentoAtlas", atlasPodeReceber, "Somente a obra de destino pode confirmar o recebimento.");

    if(window.AtlasSeparacaoQR && typeof window.AtlasSeparacaoQR.abrir === "function" && !window.AtlasSeparacaoQR.abrir.__atlasProtegida350){
      const abrirQr = window.AtlasSeparacaoQR.abrir;
      window.AtlasSeparacaoQR.abrir = function(pedidoId, ...args){
        const p = atlasPedidoPorId(pedidoId);
        if(!p || !atlasPodeSeparar(p)) return atlasNegarAcao("Somente a equipe da obra de origem pode iniciar a separação.");
        return abrirQr.call(this, pedidoId, ...args);
      };
      window.AtlasSeparacaoQR.abrir.__atlasProtegida350 = true;
    }
  }

  function atlasClassificarBotao(btn){
    const txt = atlasNorm((btn.innerText || "") + " " + (btn.getAttribute("onclick") || ""));
    if(txt.includes("AUTORIZ") || txt.includes("APROVACAO") || txt.includes("RECUSAR") || txt.includes("NEGAR")) return "AUTORIZAR";
    if(txt.includes("SEPAR") || txt.includes("RESERV")) return "SEPARAR";
    if(txt.includes("RETIRADA") || txt.includes("TRANSITO") || txt.includes("ENVIAR")) return "RETIRADA";
    if(txt.includes("NF-E") || txt.includes("NFE")) return "NFE";
    if(txt.includes("RECEBIMENTO") || txt.includes("RECEBER")) return "RECEBER";
    return "OUTRO";
  }

  function atlasLimparBotoesModal(pedidoId){
    const p = atlasPedidoPorId(pedidoId);
    if(!p) return;
    const raiz = document.getElementById("modalDetalhe") || document;
    raiz.querySelectorAll("button").forEach(btn => {
      const tipo = atlasClassificarBotao(btn);
      let pode = true;
      if(tipo === "AUTORIZAR") pode = atlasPodeAutorizar(p);
      if(tipo === "SEPARAR") pode = atlasPodeSeparar(p);
      if(tipo === "RETIRADA") pode = atlasPodeRetirada(p);
      if(tipo === "NFE") pode = atlasPodeNfe(p);
      if(tipo === "RECEBER") pode = atlasPodeReceber(p);
      if(!pode) btn.remove();
    });
  }

  function atlasProtegerModal(){
    const original = window.abrirDetalhePedidoAtlas;
    if(typeof original !== "function" || original.__atlasEscopo350) return;
    const nova = function(pedidoId, ...args){
      const p = atlasPedidoPorId(pedidoId);
      if(!p || !atlasPodeAcompanhar(p)) return atlasNegarAcao("Este pedido não pertence à sua obra nem foi solicitado por você.");
      const r = original.call(this, pedidoId, ...args);
      [0,70,180,350].forEach(t => setTimeout(() => atlasLimparBotoesModal(pedidoId), t));
      return r;
    };
    nova.__atlasEscopo350 = true;
    window.abrirDetalhePedidoAtlas = nova;
    try{ abrirDetalhePedidoAtlas = nova; }catch(e){}
  }

  function atlasAplicarTudo(){
    atlasInstalarProtecoes();
    atlasProtegerModal();
    try{ window.renderizarPedidos(); }catch(e){ console.warn("Atlas escopo: renderização pendente.", e); }
  }

  if(document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", () => {
      setTimeout(atlasAplicarTudo, 50);
      setTimeout(atlasAplicarTudo, 500);
      setTimeout(atlasAplicarTudo, 1400);
    });
  }else{
    setTimeout(atlasAplicarTudo, 0);
    setTimeout(atlasAplicarTudo, 500);
  }

  window.addEventListener("load", () => setTimeout(atlasAplicarTudo, 300));
  window.addEventListener("atlas:owner-mode-changed", () => setTimeout(atlasAplicarTudo, 80));

})();



/* =========================================================
   ATLAS EXPEDIÇÃO 3.6
   CATÁLOGO COM FILTROS HORIZONTAIS E PAGINAÇÃO
   Observação: nesta primeira versão, a paginação é visual.
   Os dados já carregados em itensCatalogo são filtrados e
   exibidos em blocos de 30, 50 ou 100 registros.
========================================================= */
(function(){
  const estado = window.AtlasCatalogoPaginado = window.AtlasCatalogoPaginado || {
    pagina: 1,
    porPagina: 30,
    totalPaginas: 1
  };

  function textoSeguro(v){
    return String(v ?? "").trim();
  }

  function valorElemento(id, padrao){
    const el = document.getElementById(id);
    return el ? el.value : padrao;
  }

  function obraDoItem(item){
    return textoSeguro(
      item.obra_id ??
      item.localizacao_obra_id ??
      item.obra_origem_id ??
      item.empresa_obra_id ??
      item.obra_nome ??
      item.obra ??
      item.localizacao
    );
  }

  function obraNomeDoItem(item){
    return textoSeguro(
      item.obra_nome ??
      item.nome_obra ??
      item.obra ??
      item.localizacao ??
      item.setor ??
      obraDoItem(item)
    );
  }

  function categoriaDoItem(item){
    return textoSeguro(
      item.tipo_item ??
      item.categoria ??
      item.tipo ??
      item.grupo ??
      item.classificacao ??
      "OUTRO"
    ).toUpperCase();
  }

  function dataDoItem(item){
    const bruto = item.created_at ?? item.data_cadastro ?? item.updated_at ?? item.id ?? 0;
    const data = new Date(bruto);
    return Number.isNaN(data.getTime()) ? Number(item.id || 0) : data.getTime();
  }

  function compararTexto(a,b){
    return textoSeguro(a).localeCompare(textoSeguro(b), "pt-BR", {numeric:true, sensitivity:"base"});
  }

  function preencherSelect(id, valores, textoTodos){
    const select = document.getElementById(id);
    if(!select) return;
    const atual = select.value;
    const opcoes = [`<option value="TODAS">${textoTodos}</option>`]
      .concat(valores.map(v => `<option value="${esc(v.valor)}">${esc(v.rotulo)}</option>`));
    select.innerHTML = opcoes.join("");
    if(Array.from(select.options).some(o => o.value === atual)) select.value = atual;
  }

  function atlasAtualizarOpcoesFiltros(){
    const lista = atlasCatalogoOnline && atlasCatalogoFiltros
      ? (atlasCatalogoFiltros.obras||[]).map(id=>({obra_id:id}))
      : (Array.isArray(window.itensCatalogo) ? window.itensCatalogo : []);

    const mapaObras = new Map();
    lista.forEach(item => {
      const valor = obraDoItem(item);
      const cadastro = (window.obras || []).find(o => String(o.id) === valor);
      const rotulo = cadastro
        ? `${cadastro.codigo_obra || "-"} - ${cadastro.nome || "-"}`
        : `Obra ${valor} (cadastro não encontrado)`;
      if(valor && !mapaObras.has(valor)) mapaObras.set(valor, rotulo);
    });
    const obrasOrdenadas = Array.from(mapaObras.entries())
      .map(([valor,rotulo]) => ({valor,rotulo}))
      .sort((a,b)=>compararTexto(a.rotulo,b.rotulo));
    preencherSelect("filtroObraCatalogo", obrasOrdenadas, "Todas as obras");

    const categorias = Array.from(new Set(atlasCatalogoOnline && atlasCatalogoFiltros
      ? (atlasCatalogoFiltros.categorias||[]) : lista.map(categoriaDoItem).filter(Boolean)))
      .sort(compararTexto)
      .map(valor => ({
        valor,
        rotulo: valor.replaceAll("_"," ").toLowerCase().replace(/\b\w/g, l=>l.toUpperCase())
      }));
    preencherSelect("filtroCategoriaCatalogo", categorias, "Todas");
  }

  function obterListaFiltrada(){
    const buscaEl = document.getElementById("buscaCatalogo");
    const busca = textoSeguro(buscaEl?.value).toLowerCase();
    const obra = valorElemento("filtroObraCatalogo","TODAS");
    const categoria = valorElemento("filtroCategoriaCatalogo","TODAS");
    const ordenacao = valorElemento("ordenacaoCatalogo","RECENTES");

    let lista = (Array.isArray(window.itensCatalogo) ? window.itensCatalogo : []).filter(item => {
      const texto = [
        item.codigo, item.codigo_bem, item.etiqueta, item.codigo_qr,
        item.nome, item.nome_bem, item.descricao, item.marca, item.modelo,
        obraNomeDoItem(item), item.localizacao, item.numero_serie
      ].map(textoSeguro).join(" ").toLowerCase();

      const status = typeof normalStatus === "function"
        ? normalStatus(item.status)
        : textoSeguro(item.status).toUpperCase();

      const passaBusca = !busca || texto.includes(busca);
      const passaStatus = window.filtroAtual === "TODOS" || status === window.filtroAtual;
      const passaObra = obra === "TODAS" || obraDoItem(item) === obra;
      const passaCategoria = categoria === "TODAS" || categoriaDoItem(item) === categoria;

      return passaBusca && passaStatus && passaObra && passaCategoria;
    });

    lista.sort((a,b)=>{
      if(ordenacao === "NOME_ASC") return compararTexto(a.nome ?? a.nome_bem, b.nome ?? b.nome_bem);
      if(ordenacao === "CODIGO_ASC") return compararTexto(a.codigo ?? a.codigo_bem ?? a.etiqueta, b.codigo ?? b.codigo_bem ?? b.etiqueta);
      if(ordenacao === "OBRA_ASC") return compararTexto(obraNomeDoItem(a), obraNomeDoItem(b));
      if(ordenacao === "STATUS_ASC") return compararTexto(a.status, b.status);
      return dataDoItem(b) - dataDoItem(a);
    });

    return lista;
  }

  function atualizarResumo(total, inicio, fim){
    const resumo = document.getElementById("atlasResumoCatalogo");
    if(resumo){
      resumo.textContent = total
        ? `Mostrando ${inicio + 1}–${fim} de ${total} itens`
        : "Nenhum item encontrado";
    }

    const ativos = [];
    const obra = valorElemento("filtroObraCatalogo","TODAS");
    const categoria = valorElemento("filtroCategoriaCatalogo","TODAS");
    const obraEl = document.getElementById("filtroObraCatalogo");
    if(obra !== "TODAS") ativos.push(`Obra: ${obraEl?.selectedOptions?.[0]?.text || obra}`);
    if(categoria !== "TODAS") ativos.push(`Categoria: ${categoria.replaceAll("_"," ")}`);
    if(window.filtroAtual && window.filtroAtual !== "TODOS") ativos.push(`Status: ${window.filtroAtual.replaceAll("_"," ")}`);

    const filtros = document.getElementById("atlasFiltrosAtivosCatalogo");
    if(filtros) filtros.textContent = ativos.length ? `Filtros ativos — ${ativos.join(" • ")}` : "";
  }

  function atualizarPaginacao(){
    const totalPaginas = Math.max(1, estado.totalPaginas);
    const pagina = Math.min(Math.max(1, estado.pagina), totalPaginas);
    estado.pagina = pagina;

    const label = document.getElementById("atlasPaginaAtual");
    if(label) label.textContent = `Página ${pagina} de ${totalPaginas}`;

    const primeira = pagina <= 1;
    const ultima = pagina >= totalPaginas;
    ["atlasPrimeiraPagina","atlasPaginaAnterior"].forEach(id=>{
      const el=document.getElementById(id); if(el) el.disabled=primeira;
    });
    ["atlasProximaPagina","atlasUltimaPagina"].forEach(id=>{
      const el=document.getElementById(id); if(el) el.disabled=ultima;
    });

    const paginacao = document.getElementById("atlasPaginacaoCatalogo");
    if(paginacao) paginacao.style.display = estado.totalPaginas <= 1 ? "none" : "flex";
  }

  let ultimaConsulta=null,ultimaChaveFiltro=null,ultimoUsuario=null,consultaAbort=null;
  function parametrosPagina(){
    return {p_pagina:estado.pagina,p_limite:estado.porPagina,
      p_busca:textoSeguro(document.getElementById('buscaCatalogo')?.value).slice(0,500),
      p_obra:valorElemento('filtroObraCatalogo','TODAS'),
      p_categoria:valorElemento('filtroCategoriaCatalogo','TODAS'),
      p_status:window.filtroAtual||'TODOS',p_ordem:valorElemento('ordenacaoCatalogo','RECENTES')};
  }
  async function inserirPagina(grid,pagina,forcarCapas){
    const html=()=>!pagina.length
      ? '<div class="cart-empty" style="grid-column:1/-1">Nenhum item encontrado com os filtros selecionados.</div>'
      : pagina.map(item=>cardItem(item)).join('');
    if(window.AtlasGaleria?.renderizarCatalogoExpedicao)
      return window.AtlasGaleria.renderizarCatalogoExpedicao(grid,pagina,html,fotoItem,atlasCatalogoOnline,forcarCapas===true);
    grid.innerHTML=html();
  }
  window.renderizarCatalogo = async function(forcarCapas=false,propagarErro=false,silenciosa=false){
    const grid=document.getElementById('catalogoGrid');
    if(!grid||!atlasCatalogoPronto)return;
    estado.porPagina=Number(valorElemento('itensPorPaginaCatalogo',30))||30;
    if(![30,50,100].includes(estado.porPagina))estado.porPagina=30;
    if(!atlasCatalogoOnline){
      ++atlasCatalogoVersao;consultaAbort?.abort();consultaAbort=null;ultimaConsulta=null;ultimaChaveFiltro=null;
      atlasAtualizarOpcoesFiltros();
      const lista=obterListaFiltrada();
      estado.totalPaginas=Math.max(1,Math.ceil(lista.length/estado.porPagina));
      estado.pagina=Math.min(estado.pagina,estado.totalPaginas);
      const inicio=(estado.pagina-1)*estado.porPagina,fim=Math.min(inicio+estado.porPagina,lista.length);
      atualizarResumo(lista.length,inicio,fim);atualizarPaginacao();
      await inserirPagina(grid,lista.slice(inicio,fim),false);
      atlasCatalogoCarregando=false;grid.inert=false;grid.removeAttribute('aria-busy');return;
    }
    const uid=atlasUsuarioCacheExp();
    if(!uid)return;
    if(ultimoUsuario!==uid){ultimaConsulta=null;ultimaChaveFiltro=null;ultimoUsuario=uid;estado.pagina=1;}
    const params=parametrosPagina(),{p_pagina,...filtros}=params;
    const chaveFiltro=JSON.stringify(filtros);
    if(ultimaChaveFiltro!==null&&ultimaChaveFiltro!==chaveFiltro){estado.pagina=1;params.p_pagina=1;}
    ultimaChaveFiltro=chaveFiltro;
    const chave=JSON.stringify(params),versao=++atlasCatalogoVersao;
    const loginMarca=localStorage.getItem('bdr_login_cache_em');
    const valido=()=>versao===atlasCatalogoVersao&&atlasCatalogoOnline&&atlasCatalogoPronto&&uid===atlasUsuarioCacheExp()&&
      loginMarca===localStorage.getItem('bdr_login_cache_em')&&grid.isConnected;
    consultaAbort?.abort();
    const controlador=typeof AbortController==='function'?new AbortController():null;consultaAbort=controlador;
    atlasCatalogoCarregando=true;
    if(!silenciosa){grid.inert=true;grid.setAttribute('aria-busy','true');}
    try{
      let resultado;
      // Redesenho do carrinho na página atual: não consulta novamente a base.
      // Filtros, troca de página, atualização e retorno ao módulo consultam o servidor.
      if(!forcarCapas&&ultimaConsulta?.chave===chave&&Date.now()-ultimaConsulta.em<5000){resultado=ultimaConsulta.resultado;}
      else{
        const motor=atlasExpMotorCatalogo;
        atlasExpMotorCatalogo=null;
        resultado=await motor?.consumirPaginaExpedicao?.(params);
        if(!valido())return;
        if(resultado===null || resultado===undefined){
          let pedido=db().rpc('atlas_expedicao_catalogo_pagina',params);
          if(controlador&&typeof pedido?.abortSignal==='function')pedido=pedido.abortSignal(controlador.signal);
          const {data,error}=await pedido;
          if(error)throw error;
          resultado=data;
        }
      }
      if(!valido())return;
      if(!resultado||String(resultado.usuario_id)!==uid||!Array.isArray(resultado.itens)||resultado.itens.length>estado.porPagina||
         !Number.isSafeInteger(Number(resultado.total_filtrado))||Number(resultado.total_filtrado)<0||
         !Number.isSafeInteger(Number(resultado.pagina))||Number(resultado.pagina)<1||!resultado.totais||!resultado.filtros)
        throw new Error('Resposta inválida da paginação da Expedição.');
      if(silenciosa&&(!atlasExpedicaoModuloAtivo()||document.hidden||!atlasExpedicaoInterfaceLivre())){
        atlasExpAtualizacaoPendente=true;return;
      }
      if(silenciosa&&ultimaConsulta?.chave===chave&&JSON.stringify(ultimaConsulta.resultado)===JSON.stringify(resultado)){
        ultimaConsulta.em=Date.now();return;
      }
      estado.pagina=Number(resultado.pagina);
      const total=Number(resultado.total_filtrado);
      estado.totalPaginas=Math.max(1,Math.ceil(total/estado.porPagina));
      atlasCatalogoTotais=resultado.totais;atlasCatalogoFiltros=resultado.filtros;
      let pagina=resultado.itens;
      if(window.AtlasExpedicaoImagens)pagina=window.AtlasExpedicaoImagens.aplicar(pagina);
      itensCatalogo=pagina;window.itensCatalogo=pagina;
      ultimaConsulta={chave:JSON.stringify({...params,p_pagina:estado.pagina}),resultado,em:Date.now()};
      atlasAtualizarOpcoesFiltros();atualizarKPIs();
      const inicio=(estado.pagina-1)*estado.porPagina;
      atualizarResumo(total,inicio,Math.min(inicio+estado.porPagina,total));atualizarPaginacao();
      await inserirPagina(grid,pagina,forcarCapas&&!silenciosa);
      if(valido())document.getElementById('atlasExpedicaoErroCarga')?.remove();
    }catch(e){
      if(!valido())return;
      if(silenciosa&&!atlasExpedicaoErroAcesso(e)){
        if(propagarErro)throw e;
        return;
      }
      ultimaConsulta=null;itensCatalogo=[];window.itensCatalogo=itensCatalogo;
      grid.replaceChildren();atlasExpedicaoExibirErroCarga(e);
      if(propagarErro)throw e;
    }finally{
      if(consultaAbort===controlador)consultaAbort=null;
      if(valido()){atlasCatalogoCarregando=false;grid.inert=false;grid.removeAttribute('aria-busy');}
    }
  };

  window.atlasAlterarFiltroCatalogo = function(){
    estado.pagina = 1;
    window.renderizarCatalogo();
  };

  window.atlasAlterarItensPorPagina = function(){
    estado.porPagina = Number(valorElemento("itensPorPaginaCatalogo",30)) || 30;
    estado.pagina = 1;
    window.renderizarCatalogo();
  };

  window.atlasMudarPaginaCatalogo = function(delta){
    estado.pagina = Math.min(Math.max(1, estado.pagina + Number(delta || 0)), estado.totalPaginas);
    window.renderizarCatalogo();
    document.getElementById("catalogoGrid")?.scrollIntoView({behavior:"smooth",block:"start"});
  };

  window.atlasIrPaginaCatalogo = function(pagina){
    estado.pagina = Math.min(Math.max(1, Number(pagina || 1)), estado.totalPaginas);
    window.renderizarCatalogo();
    document.getElementById("catalogoGrid")?.scrollIntoView({behavior:"smooth",block:"start"});
  };

  window.atlasIrUltimaPaginaCatalogo = function(){
    window.atlasIrPaginaCatalogo(estado.totalPaginas);
  };

  window.atlasLimparFiltrosCatalogo = function(){
    const ids = {
      filtroObraCatalogo:"TODAS",
      filtroCategoriaCatalogo:"TODAS",
      ordenacaoCatalogo:"RECENTES",
      itensPorPaginaCatalogo:"30",
      buscaCatalogo:""
    };
    Object.entries(ids).forEach(([id,valor])=>{
      const el=document.getElementById(id);
      if(el) el.value=valor;
    });
    window.filtroAtual = "TODOS";
    document.querySelectorAll(".chip-exp").forEach(btn=>{
      btn.classList.toggle("active", btn.dataset.filtro === "TODOS");
    });
    estado.pagina = 1;
    estado.porPagina = 30;
    window.renderizarCatalogo();
  };

  // Busca digitada sempre retorna à primeira página.
  function instalarEventosCatalogo(){
    const busca = document.getElementById("buscaCatalogo");
    if(busca){
      busca.removeAttribute("oninput");
      let timer;
      busca.addEventListener("input", ()=>{
        clearTimeout(timer);
        timer=setTimeout(()=>{
          estado.pagina=1;
          window.renderizarCatalogo();
        },180);
      });
    }

    // Mantém paginação correta quando os chips de status forem usados.
    document.querySelectorAll(".chip-exp").forEach(btn=>{
      btn.addEventListener("click", ()=>{ estado.pagina=1; });
    });

    // A primeira página é solicitada por carregarTudo após validar a sessão.
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",instalarEventosCatalogo,{once:true});
  else instalarEventosCatalogo();

  // Exporta para possíveis integrações futuras.
  window.atlasAtualizarOpcoesFiltrosCatalogo = atlasAtualizarOpcoesFiltros;
})();

