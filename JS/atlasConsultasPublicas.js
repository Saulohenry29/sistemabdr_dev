/* Consultas públicas compartilhadas: BrasilAPI, sem credenciais e sem gravação no banco. */
(function(global){
  'use strict';
  const versaoMotor=202612132040;
  // A tela de empresas pode ter carregado uma versão anterior no mesmo shell.
  if(Number(global.AtlasConsultasPublicas?.versaoMotor||0)>=versaoMotor) return;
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
  // A API pode incluir marcação tipográfica (<i>, </i>, etc.). Nunca renderizar HTML.
  const textoFiscal=v=>String(v||'').replace(/<\/?[a-z][^>]*>/gi,'').replace(/&(?:nbsp|#160);/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();
  const normalizar=v=>textoFiscal(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const comuns=new Set(['de','da','do','das','dos','com','sem','para','por','em','a','o','e','as','os','um','uma','tipo','marca','modelo','outros','outras']);
  const raiz=t=>t.length>=5?t.replace(/oes$/,'ao').replace(/ais$/,'al').replace(/res$/,'r').replace(/s$/,''):t;
  function palavras(v){return [...new Set(normalizar(v).split(' ').filter(t=>t.length>=3&&!comuns.has(t)&&!/^\d/.test(t)).map(raiz))];}
  function codigo(v){return String(v||'').replace(/\./g,'').trim();}
  function vigente(r,hoje){
    const data=v=>String(v||'').replace(/^(\d{2})\/(\d{2})\/(\d{4})$/,'$3-$2-$1');
    const ini=data(r.data_inicio),fim=data(r.data_fim);
    return (!/^\d{4}-\d{2}-\d{2}/.test(ini)||ini.slice(0,10)<=hoje)&&(!/^\d{4}-\d{2}-\d{2}/.test(fim)||fim.slice(0,10)>=hoje);
  }
  function prepararTabela(rows){
    if(!Array.isArray(rows))throw falha('Tabela NCM inválida.');
    const hoje=new Date().toISOString().slice(0,10),mapa=new Map();
    for(const r of rows){
      const c=codigo(r?.codigo),d=textoFiscal(r?.descricao);
      if(/^\d{2,8}$/.test(c)&&d&&vigente(r,hoje))mapa.set(c,d);
    }
    const itens=[];
    for(const [c,d] of mapa){
      if(c.length!==8)continue;
      const pais=[];
      for(let n=4;n<8;n++){const p=mapa.get(c.slice(0,n));if(p&&p!==d)pais.push(p);}
      // Não usar títulos amplos de capítulos como evidência de que o produto pertence ao subgrupo.
      const contexto=pais.at(-1)||'';
      itens.push({codigo:c,descricao:d,contexto,diretas:palavras(d),contextuais:palavras(pais.filter(p=>p!==mapa.get(c.slice(0,4))).join(' '))});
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
  // Dicionário e regras compartilháveis. Regras indicam famílias, nunca criam códigos.
  const rotulos={
    '85287200':'Televisores e Smart TVs a cores','85287300':'Televisores monocromáticos',
    '85171300':'Telefones inteligentes (smartphones)',
    '84672100':'Furadeiras elétricas','84671110':'Furadeiras pneumáticas',
    '84672200':'Serras elétricas de uso manual','84672992':'Parafusadeiras elétricas',
    '84672993':'Martelos elétricos','82052000':'Martelos e marretas manuais',
    '82054000':'Chaves de fenda manuais','82032010':'Alicates',
    '94031000':'Móveis metálicos para escritório','94032010':'Móveis metálicos para cozinha',
    '94032090':'Outros móveis de metal','94018000':'Outros assentos',
    '94017100':'Assentos estofados com armação de metal','94017900':'Outros assentos com armação de metal',
    '94016100':'Assentos estofados com armação de madeira','94016900':'Outros assentos com armação de madeira',
    '94013100':'Assentos giratórios reguláveis em altura, de madeira','94013900':'Outros assentos giratórios reguláveis em altura',
    '84713012':'Computadores portáteis — faixa específica de peso e tela',
    '85165000':'Fornos de micro-ondas','84181000':'Refrigeradores com congelador e portas separadas',
    '84182100':'Refrigeradores domésticos de compressão','84182900':'Outros refrigeradores domésticos',
    '84151011':'Ar-condicionado split (até 30.000 frigorias/h)',
    '84151019':'Outros aparelhos de ar-condicionado (até 30.000 frigorias/h)',
    '84151090':'Outros aparelhos de ar-condicionado','65061000':'Capacetes de segurança'
  };
  // Explicações por código, sem alterar a seleção ou a pontuação.
  const diferencas={
    '84145110':'De mesa, com motor elétrico incorporado de potência até 125 W.',
    '84145120':'De teto, com motor elétrico incorporado de potência até 125 W.',
    '84145190':'Outros tipos, como coluna, pedestal, parede ou piso, com motor elétrico incorporado de potência até 125 W.',
    '84145990':'Outros ventiladores; para modelos convencionais de mesa, coluna, piso, parede ou teto, considere este código quando o motor superar 125 W. Confira a potência do motor e se há classificação mais específica.',
    '84671110':'Acionamento pneumático (ar comprimido).',
    '84672100':'Ferramenta de uso manual com motor elétrico incorporado.',
    '94017100':'Armação metálica, com estofamento.',
    '94017900':'Armação metálica, sem estofamento, para cadeiras convencionais.',
    '94016100':'Armação de madeira, com estofamento.',
    '94016900':'Armação de madeira, sem estofamento, para cadeiras convencionais.',
    '94013100':'Giratória com regulagem de altura, de madeira.',
    '94013900':'Giratória com regulagem de altura, de outros materiais.',
    '94031000':'Móvel de metal do tipo utilizado em escritórios.',
    '94032010':'Móvel de metal do tipo utilizado em cozinhas.',
    '94032090':'Outros móveis de metal, não enquadrados nas categorias específicas.',
    '84181000':'Refrigerador combinado com congelador e portas exteriores separadas.',
    '84182100':'Refrigerador doméstico de compressão.',
    '84182900':'Outros refrigeradores domésticos, distintos dos de compressão.',
    '85171300':'Telefone inteligente (smartphone).',
    '85287200':'Aparelho receptor de televisão a cores.',
    '85287300':'Aparelho receptor de televisão monocromático.'
  };
  function explicar(item, contexto){
    if(diferencas[item.codigo])return diferencas[item.codigo];
    // Para famílias sem regra explicativa, preserve a descrição e a hierarquia fiscal.
    return [item.contexto,contexto].filter((v,i,a)=>v&&a.indexOf(v)===i).join(' — ');
  }
  const substituicoes=[
    [/\bsmart\s*tv\b/g,'televisor smart'],[/\btv\b/g,'televisor'],[/\btelevis(?:ao|oes|ores)\b/g,'televisor'],
    [/\bnote\s*book\b/g,'notebook'],[/\blaptop\b/g,'notebook'],
    [/\bar\s*cond(?:icionado|ic)?\b/g,'ar condicionado'],[/\barcondicionado\b/g,'ar condicionado'],
    [/\bma[qg]\s+de\s+solda\b/g,'maquina de solda'],
    [/\bmicro\s*ondas\b/g,'microondas'],[/\bgeladeira\b/g,'refrigerador'],
    [/\bfurad(?:eira|era|iera)\b/g,'furadeira'],[/\beletrca\b/g,'eletrica'],
    [/\beletric[oa]s?\b/g,'eletrica'],[/\bpneumatic[oa]s?\b/g,'pneumatica'],
    [/\b(?:aco inoxidavel|inox)\b/g,'aco inox'],
    [/\bch\s+de\s+fenda\b/g,'chave de fenda']
  ];
  const termosProduto=['furadeira','parafusadeira','televisor','notebook','microondas','refrigerador','armario','capacete','martelo','marreta','cadeira','impressora','ventilador','compressor','esmerilhadeira','serra'];
  function distancia(a,b){
    let prev=Array.from({length:b.length+1},(_,i)=>i);
    for(let i=1;i<=a.length;i++){const next=[i];for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=next;}return prev[b.length];
  }
  function interpretar(termo){
    const original=normalizar(termo);let s=original;
    for(const [re,t] of substituicoes)s=s.replace(re,t);
    const primeiro=s.split(' ')[0];let corrigido=false;
    if(primeiro.length>=6&&!termosProduto.includes(primeiro)){
      const candidatos=termosProduto.filter(t=>Math.abs(t.length-primeiro.length)<=1&&distancia(t,primeiro)===1);
      if(candidatos.length===1){s=candidatos[0]+s.slice(primeiro.length);corrigido=true;}
    }
    const tem=re=>re.test(s);
    // Não usar marca ou potência de campos que possam ter sobrado de outro cadastro.
    const eletrica=tem(/\b(?:eletrica|eletrico|bateria|recarregavel|sem fio)\b/)||/\b\d+(?:[.,]\d+)?\s*(?:w|kw|v|watts?|volts?)\b/i.test(termo);
    const pneumatica=tem(/\b(?:pneumatica|ar comprimido|psi|bar)\b/);
    const outra=tem(/\b(?:hidraulica|hidraulico|gasolina|diesel|combustao)\b/);
    const contradicao=Number(eletrica)+Number(pneumatica)+Number(outra)>1;
    const incerto=corrigido||/\b(?:e|ou) (?:furadeira|parafusadeira|televisor|notebook|impressora|microondas|martelo|serra)\b/.test(s)||tem(/\b(?:kit|conjunto|sortido|pecas?|acessorios?|sem motor|sem tela|sem bateria|para reposicao|incomplet[oa]|adaptador|sucata|desmontad[oa])\b/)||/\b(?:nao|sem)\s+(?:eletric\w*|pneumatic\w*|aco|plasti\w*)\b/.test(s);
    const cabeca=s.split(' ')[0];
    const telefone=/^(?:celular|smartphone|smart phone|iphone|telefone (?:celular|inteligente))\b/.test(s);
    const telefoneAcessorio=telefone&&tem(/\b(?:capa|capinha|pelicula|carregador|cabo|conector|bateria|tela|display|suporte|pecas?|acessorios?|adaptador|fone|auricular|case|sucata|reposicao)\b/);
    const smartphone=telefone&&tem(/\b(?:smartphone|smart phone|iphone|telefone inteligente)\b/);
    const regra=(prefixos,auto='',contexto='',preferido=auto)=>({prefixos,auto:incerto?'':auto,contexto,preferido});
    let r=null;
    if(/^(?:equipamento|material|produto|item|bem)\b/.test(s)||/^(?:ferramenta|maquina)(?: (?:divers[oa]s?|generico|azul|verde|vermelh[oa]|novo|usado|sem identificacao))*$/.test(s))return {s,r:null,generico:true};
    if(telefoneAcessorio){
      // Não sugerir o código do aparelho completo para capa, peças ou acessórios.
      return {s,r:null,generico:true};
    }else if(telefone){
      r=smartphone?regra(['85171300'],'85171300','Telefones inteligentes'):
        regra(['851713','8517143'],'','Identifique o tipo de telefone celular');
    }else if(cabeca==='televisor'){
      const mono=tem(/\b(?:monocromatico|preto e branco)\b/);
      if(tem(/\b(?:box|sem tela|conversor|decodificador)\b/))r=regra(['852871'],'','Receptores sem tela integrada');
      else r=regra(mono?['852873']:['852872'],mono?'85287300':'85287200','Televisores');
    }else if(cabeca==='furadeira'){
      if(tem(/\bparafusadeira\b/))r=regra(['84672100','84672992'],'','Ferramenta multifunção — confirme a função principal');
      else if(tem(/\b(?:bancada|coluna|radial|industrial fixa|cnc|estacionaria)\b/))r=regra(['8459'],'','Máquinas-ferramentas de furar');
      else if(tem(/\b(?:manual|manivela)\b/)&&!eletrica&&!pneumatica&&!outra)r=regra(['820510','84671110','84672100'],'','Verifique se a ferramenta é motorizada');
      else if(contradicao||outra)r=regra(['84671110','84672100','846789'],'','Ferramentas de furar');
      else if(pneumatica)r=regra(['84671110'],'84671110','Ferramentas pneumáticas');
      else if(eletrica)r=regra(['84672100'],'84672100','Ferramentas elétricas');
      else r=regra(['84671110','84672100'],'','Identifique a alimentação da furadeira');
    }else if(cabeca==='parafusadeira'&&eletrica&&!contradicao&&!outra&&!pneumatica){
      r=tem(/\bfuradeira\b/)?regra(['84672100','84672992'],'','Ferramenta multifunção — confirme a função principal'):regra(['84672992'],'84672992','Ferramentas elétricas');
    }else if(cabeca==='martelo'||cabeca==='marreta'){
      if(eletrica&&!contradicao&&!tem(/\b(?:unha|manual)\b/))r=regra(['84672993'],'84672993','Ferramentas elétricas');
      else if(pneumatica||outra||contradicao)r=regra(['846719','846789'],'','Ferramentas motorizadas');
      else if(tem(/\b(?:unha|manual|marreta)\b/))r=regra(['82052000'],'82052000','Ferramentas manuais');
      else r=regra(['82052000','84672993','846719'],'','Identifique o tipo de martelo');
    }else if(/^chave de fenda\b/.test(s)&&!eletrica&&!pneumatica&&!outra){
      r=regra(['82054000'],'82054000','Ferramentas manuais');
    }else if(cabeca==='armario'&&tem(/\b(?:aco|metal|metalico|ferro)\b/)){
      const cozinha=tem(/\bcozinhas?\b/),escritorio=tem(/\bescritorios?\b/);
      r=cozinha&&escritorio?regra(['940310','940320'],'','Móveis de metal'):
        cozinha?regra(['94032010'],'94032010','Móveis de metal'):
        escritorio?regra(['940310'],'94031000','Móveis de metal'):
        regra(['940310','940320'],'','Móveis de metal','94032090');
      if(tem(/\b(?:madeira|mdf|plastico|plastic[oa])\b/)){r.auto='';r.prefixos=['9403'];}
    }else if(cabeca==='notebook'){
      r=regra(['847130'],'','Computadores portáteis','84713012');
    }else if(cabeca==='microondas'||/^forno (?:de )?microondas\b/.test(s)){
      r=regra(['85165000'],'85165000','Eletrodomésticos');
    }else if(cabeca==='refrigerador'){
      const duplex=tem(/\b(?:duplex|inverse|portas separadas|duas portas|2 portas)\b/);
      r=duplex?regra(['84181000'],'84181000','Refrigeração'):
        regra(['841810','841821','841829','841850'],'','Refrigeração','84182100');
    }else if(/^ar condicionado\b/.test(s)){
      const btu=String(termo).match(/\b([\d.]+)\s*(?:btu(?:s)?|btus?\/h)\b/i);
      const capacidade=btu?Number(btu[1].replace(/\./g,'')):0;
      const split=tem(/\bsplit\b/),completo=!tem(/\b(?:evaporadora|condensadora|unidade interna|unidade externa|automotivo|veicular)\b/);
      if(!completo)r=regra(['841590','841520'],'','Verifique se é unidade avulsa ou aparelho veicular');
      else if(split&&capacidade>=1000&&capacidade<=100000)r=regra(['84151011'],'84151011','Climatização');
      else r=regra(['841510','84158'],'','Climatização',split?'84151011':'');
    }else if(cabeca==='capacete'&&tem(/\b(?:seguranca|epi|protecao|obra|industrial)\b/)){
      r=regra(['65061000'],'65061000','Equipamentos de proteção');
    }else if(cabeca==='cadeira'){
      // Eixos independentes: mecanismo, estrutura e estofamento. Ausência não é negativa.
      const semEstof=tem(/\b(?:sem estofamento|nao estofad[oa]|sem estofad[oa])\b/);
      const estof=tem(/\bestofad[oa]\b/) && !semEstof;
      const fixa=tem(/\b(?:fix[oa]|nao girat[oa]ri[oa]|sem giro)\b/);
      const gira=tem(/\bgirat[oa]ri[oa]\b/) && !tem(/\bnao girat[oa]ri[oa]\b/);
      const regula=tem(/\b(?:regulavel|regulagem|ajuste)\b/);
      const metal=tem(/\b(?:aco|metal|metalica|metalico|ferro|aluminio)\b/);
      const madeira=tem(/\b(?:madeira|mdf)\b/);
      const plastica=tem(/\bplastic[oa]\b/),monobloco=tem(/\b(?:monobloco|inteira de plastico|integral de plastico)\b/);
      const especial=tem(/\b(?:dentista|odontologica|rodas|automotiva|veicular|infantil|reclinavel|cama|bebe|aviao)\b/);
      const conflito=tem(/\b(?:sem|nao) (?:aco|metal|madeira)\b/)||(fixa&&gira)||(metal&&madeira)||(semEstof&&tem(/\bcom estofamento\b/));
      if(conflito||especial)r=regra(['9401'],'','Confirme as características do assento');
      else if(gira&&regula)r=regra(madeira?['940131']:metal?['940139']:['940131','940139'],madeira?'94013100':metal?'94013900':'','Assentos giratórios reguláveis');
      else if(fixa&&metal)r=regra(estof?['940171']:semEstof?['940179']:['940171','940179'],estof?'94017100':semEstof?'94017900':'','Assentos com armação de metal');
      else if(fixa&&madeira)r=regra(estof?['940161']:semEstof?['940169']:['940161','940169'],estof?'94016100':semEstof?'94016900':'','Assentos com armação de madeira');
      else if(plastica&&monobloco&&!metal&&!madeira&&!estof&&!gira)r=regra(['94018000'],'94018000','Assentos plásticos monobloco');
      else if(tem(/\bescritorio\b/))r=regra(['940131','940139','940161','940169','940171','940179','940180'],'','Identifique estrutura, giro e estofamento');
      else r=regra(['9401'],'','Assentos');
    }else if(cabeca==='impressora'){
      r=regra(tem(/\bmultifuncional\b/)?['844331']:['8443'],'','Impressoras');
    }else if(/^maquina de solda\b/.test(s)){
      r=regra(['8515'],'','Equipamentos de solda');
    }else if(cabeca==='ventilador'){
      // Potência do motor e instalação são critérios independentes.
      const potencias=[...String(termo).matchAll(/\b(\d+(?:[.,]\d+)?)\s*(kw|w|watts?)\b/gi)].map(m=>Number(m[1].replace(',','.'))*(m[2].toLowerCase()==='kw'?1000:1));
      const watts=potencias.length&&potencias.every(v=>v===potencias[0])?potencias[0]:0;
      const mesa=tem(/\bmesa\b/),teto=tem(/\bteto\b/),parede=tem(/\bparede\b/);
      const piso=tem(/\b(?:piso|pedestal|coluna|de pe|assentar no solo)\b|^ventilador pe\b/);
      const tipos=Number(mesa)+Number(teto)+Number(parede)+Number(piso);
      const especial=tem(/\b(?:industrial|microventilador|exaustor|centrifugo|axial|automotivo|computador|cooler|duto|sem motor|nao eletrico|pecas?|motor avulso|helice|grade|base avulsa|coluna avulsa|pedestal avulso|reposicao|climatizador|nebulizador|umidificador|3 em 1|2 em 1)\b/);
      const tipoNegado=tem(/\b(?:sem|nao) (?:de |com )?(?:coluna|pedestal|piso|pe|mesa|parede|teto)\b/);
      if(especial||tipoNegado||tipos>1||contradicao||pneumatica||outra||incerto||potencias.some(v=>v!==watts))r=regra(['84145'],'','Confirme as características do ventilador');
      else if(tipos===1){
        const pequeno=mesa?'84145110':teto?'84145120':'84145190';
        r=watts>0&&watts<=125?regra([pequeno],pequeno,'Ventiladores com motor até 125 W'):
          watts>125?regra(['84145990'],'84145990','Outros ventiladores convencionais'):
          regra([pequeno,'84145990'],'','Informe a potência do motor',pequeno);
      }else r=regra(['84145'],'','Ventiladores');
    }
    // Marcas, correções ou termos vagos não são confirmação fiscal.
    // Resultado único é sugestão preliminar. Conflitos objetivos e descrições
    // incompletas continuam exigindo conferência, mesmo com apenas uma linha.
    const conflitoMaterial=cabeca==='armario'&&tem(/\b(?:madeira|mdf|plastic[oa])\b/)&&tem(/\b(?:aco|metal|metalico|ferro)\b/);
    const conflitoUso=cabeca==='armario'&&tem(/\bcozinhas?\b/)&&tem(/\bescritorios?\b/);
    const conflitoFerramenta=tem(/\bfuradeira\b/)&&tem(/\bparafusadeira\b/);
    const exigeDetalhe=(telefone&&!smartphone)||(cabeca==='televisor'&&tem(/\b(?:box|conversor|decodificador)\b/))||
      (cabeca==='furadeira'&&tem(/\b(?:bancada|coluna|radial|industrial fixa|cnc|estacionaria)\b/))||
      (cabeca==='ventilador'&&!r?.auto)||(cabeca==='cadeira'&&!r?.auto)||(cabeca==='notebook')||(/^ar condicionado\b/.test(s)&&!r?.auto);
    return {s,r,generico:false,unicoPermitido:!incerto&&!contradicao&&!conflitoMaterial&&!conflitoUso&&!conflitoFerramenta&&!exigeDetalhe&&!(outra&&cabeca==='furadeira')};
  }
  async function pesquisarNcm(termo,limite=8,opcoes={}){
    const busca=String(termo||'').trim();if(busca.length<2)return [];
    const lista=await carregarNcm(),c=codigo(busca);
    const candidato=(r,pontos,confiavel=false,contexto='',preenchivelUnico=false,historicoDivergente=false)=>({codigo:r.codigo,descricao:r.descricao,contexto:explicar(r,contexto),rotulo:rotulos[r.codigo]||'',pontos,confiavel,preenchivelUnico,historicoDivergente});
    if(/^\d{2,8}$/.test(c))return lista.filter(r=>r.codigo.startsWith(c)).slice(0,limite).map(r=>candidato(r,0,false));
    const {s,r,generico,unicoPermitido}=interpretar(busca);if(generico)return [];
    const tokens=palavras(s.replace(/\b(?:polegadas?|pol|cm|mm|metros?|litros?|volts?|watts?|btu|kg)\b/g,' '));
    if(!tokens.length)return [];
    const principal=tokens[0];
    const catalogo=new Set((Array.isArray(opcoes?.catalogo)?opcoes.catalogo:[]).filter(c=>/^\d{8}$/.test(c)));
    const candidatos=lista.map(item=>{
      const diretos=tokens.filter(t=>item.diretas.includes(t)),pais=tokens.filter(t=>!diretos.includes(t)&&item.contextuais.includes(t));
      let pontos=diretos.length*12+pais.length*4;
      let confiavel=false,preenchivelUnico=false;
      if(r){
        if(!r.prefixos.some(p=>item.codigo.startsWith(p)))return null;
        if((/^9401/.test(item.codigo)&&item.codigo.startsWith('94019'))||(/^8443/.test(item.codigo)&&item.codigo.startsWith('84439')))return null;
        pontos+=50+(item.codigo===r.preferido?26:0);
        confiavel=Boolean(r.auto&&item.codigo===r.auto);
        // Não substituir uma regra específica por outro código que coincidentemente esteja sozinho.
        preenchivelUnico=unicoPermitido&&(!r.auto||item.codigo===r.auto);
      }else{
        if(!diretos.includes(principal)&&!pais.includes(principal)&&!catalogo.has(item.codigo))return null;
        if(pais.includes(principal)&&!diretos.length&&tokens.length>1&&!catalogo.has(item.codigo))return null;
        pontos+=diretos.includes(principal)?20:0;
        // Correspondência literal do produto, não apenas no grupo fiscal ou em histórico.
        preenchivelUnico=unicoPermitido&&diretos.includes(principal)&&!/^\s*[-–]*\s*(?:partes|acessorios)\b/.test(normalizar(item.descricao));
      }
      // Histórico compatível melhora a ordem, não prova a classificação.
      if(catalogo.has(item.codigo))pontos+=18;
      if(normalizar(item.descricao)===normalizar(busca))pontos+=24;
      // O histórico não validado só ordena. Não bloqueia uma única opção tecnicamente compatível.
      // A divergência é mencionada na conferência, sem tratá-la como validação fiscal.
      const historicoDivergente=Boolean(catalogo.size&&(!catalogo.has(item.codigo)||catalogo.size>1));
      if(historicoDivergente)confiavel=false;
      if(!unicoPermitido)confiavel=false;
      return candidato(item,pontos,confiavel,r?.contexto,preenchivelUnico,historicoDivergente);
    }).filter(Boolean).sort((a,b)=>Number(b.confiavel)-Number(a.confiavel)||b.pontos-a.pontos||a.codigo.localeCompare(b.codigo));
    return candidatos.slice(0,Math.max(1,Math.min(50,limite)));
  }
  global.AtlasConsultasPublicas=Object.freeze({versaoMotor,normalizarCnpj,formatarCnpj,cnpjValido,consultarCnpj,pesquisarNcm});
})(window);
