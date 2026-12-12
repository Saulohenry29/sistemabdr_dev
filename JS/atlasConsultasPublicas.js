/* Consultas públicas compartilhadas: BrasilAPI, sem credenciais e sem gravação no banco. */
(function(global){
  'use strict';
  if(global.AtlasConsultasPublicas) return;
  const base='https://brasilapi.com.br/api';
  const cnpjs=new Map(), pendentes=new Map();
  let tabela=null, tabelaHora=0, tabelaPendente=null;
  const DIA=86400000;
  function normalizarCnpj(v){return String(v||'').toUpperCase().replace(/[.\/\-\s]/g,'');}
  function cnpjValido(v){
    const c=normalizarCnpj(v);
    if(!/^[A-Z0-9]{12}[0-9]{2}$/.test(c)||/^(\d)\1{13}$/.test(c))return false;
    const dv=(s,p)=>{const r=p.reduce((n,k,i)=>n+(s.charCodeAt(i)-48)*k,0)%11;return r<2?0:11-r;};
    const d1=dv(c.slice(0,12),[5,4,3,2,9,8,7,6,5,4,3,2]);
    const d2=dv(c.slice(0,12)+d1,[6,5,4,3,2,9,8,7,6,5,4,3,2]);
    return c.slice(-2)===String(d1)+String(d2);
  }
  function formatarCnpj(v){
    const c=normalizarCnpj(v);
    return /^[A-Z0-9]{12}[0-9]{2}$/.test(c)?c.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/,'$1.$2.$3/$4-$5'):c;
  }
  function falha(msg,status){const e=new Error(msg);e.status=status;return e;}
  async function json(path,timeout=8000){
    const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),timeout);
    try{
      const r=await fetch(base+path,{signal:ctrl.signal,credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',headers:{Accept:'application/json'}});
      if(!r.ok)throw falha(r.status===404?'Não encontrado.':'Consulta indisponível.',r.status);
      return await r.json();
    }finally{clearTimeout(timer);}
  }
  async function consultarCnpj(v){
    const c=normalizarCnpj(v);
    if(!cnpjValido(c))throw falha('CNPJ inválido.',400);
    const anterior=cnpjs.get(c);
    if(anterior&&Date.now()-anterior.hora<DIA)return anterior.dados;
    if(pendentes.has(c))return pendentes.get(c);
    const tarefa=(async()=>{
      const d=await json('/cnpj/v1/'+encodeURIComponent(c));
      if(normalizarCnpj(d?.cnpj)!==c||!String(d?.razao_social||'').trim())throw falha('Resposta cadastral inválida.');
      // Não retenha QSA, CPF ou outros campos desnecessários.
      const t=k=>String(d[k]??'').trim();
      const dados=Object.freeze({cnpj:c,razao_social:t('razao_social'),nome_fantasia:t('nome_fantasia'),municipio:t('municipio'),uf:t('uf'),
        logradouro:[t('descricao_tipo_de_logradouro'),t('logradouro')].filter(Boolean).join(' '),numero:t('numero'),bairro:t('bairro'),complemento:t('complemento'),
        cep:t('cep').replace(/\D/g,'').replace(/^(\d{5})(\d{3})$/,'$1-$2'),telefone:t('ddd_telefone_1'),situacao:t('descricao_situacao_cadastral')});
      if(cnpjs.size>=100)cnpjs.delete(cnpjs.keys().next().value);
      cnpjs.set(c,{hora:Date.now(),dados});
      return dados;
    })();
    pendentes.set(c,tarefa);
    try{return await tarefa;}finally{pendentes.delete(c);}
  }
  const normalizar=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const comuns=new Set(['de','da','do','das','dos','com','sem','para','por','em','a','o','e','as','os','um','uma','tipo','marca','modelo','outros','outras']);
  const raiz=t=>t.length>=5?t.replace(/oes$/,'ao').replace(/ais$/,'al').replace(/res$/,'r').replace(/s$/,''):t;
  function palavras(v){return [...new Set(normalizar(v).split(' ').filter(t=>t.length>=3&&!comuns.has(t)&&!/^\d/.test(t)).map(raiz))];}
  function codigo(v){return String(v||'').replace(/\./g,'').trim();}
  function vigente(r,hoje){
    const ini=String(r.data_inicio||''),fim=String(r.data_fim||'');
    return (!/^\d{4}-\d{2}-\d{2}/.test(ini)||ini.slice(0,10)<=hoje)&&(!/^\d{4}-\d{2}-\d{2}/.test(fim)||fim.slice(0,10)>=hoje);
  }
  function prepararTabela(rows){
    if(!Array.isArray(rows))throw falha('Tabela NCM inválida.');
    const hoje=new Date().toISOString().slice(0,10),mapa=new Map();
    for(const r of rows){
      const c=codigo(r?.codigo),d=String(r?.descricao||'').trim();
      if(/^\d{2,8}$/.test(c)&&d&&vigente(r,hoje))mapa.set(c,d);
    }
    const itens=[];
    for(const [c,d] of mapa){
      if(c.length!==8)continue;
      const pais=[];
      for(let n=2;n<8;n++){const p=mapa.get(c.slice(0,n));if(p&&p!==d)pais.push(p);}
      const contexto=pais.slice(-3).join(' › ');
      itens.push({codigo:c,descricao:d,contexto,diretas:palavras(d),contextuais:palavras(contexto)});
    }
    if(!itens.length)throw falha('Nenhum NCM disponível.');
    return itens;
  }
  async function carregarNcm(){
    if(tabela&&Date.now()-tabelaHora<DIA)return tabela;
    if(tabelaPendente)return tabelaPendente;
    tabelaPendente=(async()=>{const dados=prepararTabela(await json('/ncm/v1',15000));tabela=dados;tabelaHora=Date.now();return dados;})();
    try{return await tabelaPendente;}finally{tabelaPendente=null;}
  }
  async function pesquisarNcm(termo,limite=8){
    const busca=String(termo||'').trim();
    if(busca.length<2)return [];
    const lista=await carregarNcm(),c=codigo(busca);
    if(/^\d{2,8}$/.test(c))return lista.filter(r=>r.codigo.startsWith(c)).slice(0,limite);
    // Termos comerciais frequentemente incluem marca/modelo; classifica por palavras fiscais
    // completas (sem substring arbitrária). Correspondências parciais são somente sugestões.
    const tokens=palavras(busca);
    if(!tokens.length)return [];
    return lista.map(r=>{
      const diretos=tokens.filter(t=>r.diretas.includes(t)), pais=tokens.filter(t=>!diretos.includes(t)&&r.contextuais.includes(t));
      const total=diretos.length+pais.length;
      if(!total)return null;
      const pontos=diretos.length*12+pais.length*4+(diretos.includes(tokens[0])?7:0)+(total===tokens.length?6:0)
        +(normalizar(r.descricao)===normalizar(busca)?24:0);
      return {codigo:r.codigo,descricao:r.descricao,contexto:r.contexto,pontos,parcial:total<tokens.length};
    }).filter(Boolean).sort((a,b)=>b.pontos-a.pontos||a.codigo.localeCompare(b.codigo)).slice(0,limite);
  }
  global.AtlasConsultasPublicas=Object.freeze({normalizarCnpj,formatarCnpj,cnpjValido,consultarCnpj,pesquisarNcm});
})(window);
