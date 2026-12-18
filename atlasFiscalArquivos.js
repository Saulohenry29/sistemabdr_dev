'use strict';
// Regras fiscais e rotas autenticadas. Persistência física é responsabilidade
// exclusiva da Central de Arquivos. Nenhum documento é servido estaticamente.
const {TextDecoder}=require('node:util');
const sax=require('./vendor/sax/sax');
const {criarArmazenamento,prepararObjeto,armazenamentoModulo}=require('./centralArquivos');
const LIMITE=Object.freeze({XML:2*1024*1024,DANFE:10*1024*1024});
const MAX_HEADER=4096;
const BASE='/api/fiscal/rp';
const erro=(status,message)=>Object.assign(new Error(message),{status});
function validarBytes(tipo,bytes){
  if(!Object.hasOwn(LIMITE,tipo)||!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>LIMITE[tipo])throw erro(413,'Tamanho de documento inválido.');
  if(tipo==='DANFE'){
    if(!/^%PDF-\d\.\d/.test(bytes.subarray(0,8).toString('ascii'))||!/%%EOF\s*$/.test(bytes.subarray(-1024).toString('latin1')))throw erro(415,'DANFE PDF inválido.');
    return;
  }
  let texto;
  try{texto=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch(_){throw erro(415,'XML deve estar em UTF-8.');}
  const encoding=texto.match(/^\uFEFF?\s*<\?xml[^>]*encoding\s*=\s*[\"']([^\"']+)[\"']/i)?.[1];
  if(!texto.replace(/^\uFEFF/,'').trimStart().startsWith('<')||/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(texto)||texto.includes('\0')||
    (encoding&&!/^utf-8$/i.test(encoding)))throw erro(415,'XML inválido ou contém declaração não permitida.');
  return texto;
}
function validarDados(d){
  if(!d||typeof d!=='object'||Array.isArray(d)||d.confirmado!==true||!['VINCULAR','PDF_TESTE'].includes(d.acao))throw erro(400,'Confirme a conferência fiscal.');
  if(d.acao==='PDF_TESTE'){
    if(d.numero||d.serie||d.chave||d.xmlBytes)throw erro(400,'PDF de teste não representa NF-e.');
    return {acao:d.acao,confirmado:true,numero:null,serie:null,chave:null};
  }
  const {numero,serie,chave}=d;
  if(typeof numero!=='string'||!/^[0-9]{1,9}$/.test(numero)||Number(numero)<1||
     typeof serie!=='string'||!/^[0-9]{1,3}$/.test(serie)||typeof chave!=='string'||!/^[0-9]{44}$/.test(chave)||
     chave.slice(20,22)!=='55'||Number(chave.slice(22,25))!==Number(serie)||Number(chave.slice(25,34))!==Number(numero))throw erro(400,'Número, série e chave de NF-e devem ser coerentes.');
  let soma=0,peso=2;
  for(let i=42;i>=0;i--){soma+=Number(chave[i])*peso;peso=peso===9?2:peso+1;}
  const dv=11-soma%11;
  if(Number(chave[43])!==(dv>=10?0:dv))throw erro(400,'Dígito verificador da chave de NF-e inválido.');
  return {acao:d.acao,confirmado:true,numero:String(Number(numero)),serie:String(Number(serie)),chave};
}
// SAX em modo estrito com namespaces. Sem DTD, entidades externas, rede ou
// escrita do XML no banco. Não verifica assinatura digital nem consulta SEFAZ.
function validarXmlNfe(texto,dados){
  const ns='http://www.portalfiscal.inf.br/nfe';
  const caminhos={
    'nfeProc/NFe/infNFe/ide/nNF':'numero',
    'nfeProc/NFe/infNFe/ide/serie':'serie',
    'nfeProc/protNFe/infProt/chNFe':'chave',
    'nfeProc/protNFe/infProt/cStat':'cstat'
  };
  const obrigatorios=new Set(['nfeProc','nfeProc/NFe','nfeProc/NFe/infNFe','nfeProc/NFe/infNFe/ide','nfeProc/protNFe','nfeProc/protNFe/infProt',...Object.keys(caminhos)]);
  const pilha=[],vistos=new Set(),valores={};let capture=null,elementos=0;
  const invalido=()=>{throw erro(422,'XML não contém NF-e processada coerente com os dados informados.');};
  const parser=sax.parser(true,{xmlns:true,strictEntities:true});
  parser.onerror=invalido;parser.ondoctype=invalido;parser.onsgmldeclaration=invalido;
  parser.onopentag=t=>{
    if(capture||++elementos>100000||pilha.length>=64)invalido();
    pilha.push(t.uri===ns?t.local:'!');
    const caminho=pilha.join('/');
    if(pilha.length===1&&caminho!=='nfeProc')invalido();
    if(obrigatorios.has(caminho)){
      if(vistos.has(caminho))invalido();vistos.add(caminho);
    }
    if(caminho==='nfeProc/NFe/infNFe'){
      const id=t.attributes.Id;
      if(!id||id.uri||id.value!=='NFe'+dados.chave)invalido();
    }
    if(caminhos[caminho])capture={campo:caminhos[caminho],texto:''};
  };
  const textoCampo=t=>{if(capture){capture.texto+=t;if(capture.texto.length>128)invalido();}};
  parser.ontext=textoCampo;parser.oncdata=textoCampo;
  parser.onclosetag=()=>{
    if(capture){valores[capture.campo]=capture.texto.trim();capture=null;}
    pilha.pop();
  };
  try{parser.write(texto.replace(/^\uFEFF/,'')).close();}catch(e){if(e.status)throw e;invalido();}
  if(vistos.size!==obrigatorios.size||pilha.length||valores.chave!==dados.chave||
    !/^[0-9]{1,9}$/.test(valores.numero||'')||!/^\d{1,3}$/.test(valores.serie||'')||
    Number(valores.numero)!==Number(dados.numero)||Number(valores.serie)!==Number(dados.serie)||!['100','150'].includes(valores.cstat))invalido();
}
function decodificar(body){
  if(!Buffer.isBuffer(body)||body.length<5)throw erro(400,'Documentação ausente.');
  const n=body.readUInt32BE(0);
  if(n<2||n>MAX_HEADER||4+n>body.length)throw erro(400,'Metadados inválidos.');
  let d;
  try{d=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body.subarray(4,4+n)));}catch(_){throw erro(400,'Metadados inválidos.');}
  const dados=validarDados(d);
  if(!Number.isSafeInteger(d.pdfBytes)||d.pdfBytes<1||d.pdfBytes>LIMITE.DANFE||
     !Number.isSafeInteger(d.xmlBytes)||d.xmlBytes<0||d.xmlBytes>LIMITE.XML||
     4+n+d.pdfBytes+d.xmlBytes!==body.length)throw erro(413,'Limites ou tamanho dos documentos inválidos.');
  const pdf=body.subarray(4+n,4+n+d.pdfBytes);
  const xml=d.xmlBytes?body.subarray(4+n+d.pdfBytes):null;
  validarBytes('DANFE',pdf);
  if(xml)validarXmlNfe(validarBytes('XML',xml),dados);
  return {dados,pdf,xml};
}
async function preparar(tipo,bytes){
  validarBytes(tipo,bytes);
  const objeto=await prepararObjeto(bytes,LIMITE[tipo],tipo==='XML');
  return {...objeto,meta:{tipo,...objeto.meta}};
}
// Compatibilidade para consumidores internos anteriores, sem segundo motor.
function criarArmazenamentoFiscal(raiz){
  const motor=criarArmazenamento(raiz);
  return Object.freeze({
    guardar:async(tipo,bytes)=>motor.guardar(await preparar(tipo,bytes),LIMITE[tipo]),
    ler:async meta=>{const original=await motor.ler(meta,LIMITE[meta?.tipo]);validarBytes(meta.tipo,original);return original;}
  });
}
function instalar(app,{exigirAutenticacao,exigirUsuarioAtlas,express,supabaseAdmin,
  obterArmazenamento=(empresa,ambiente)=>armazenamentoModulo('expedicao',empresa,ambiente),
  habilitado=process.env.BDR_ARQUIVOS_FISCAIS_DEV==='1'}){
  if(!habilitado)return;
  // O ambiente não é escolhido pelo navegador. API DEV somente.
  const origens=new Set(['https://sathtech.com.br','https://www.sathtech.com.br','http://127.0.0.1:5501','http://localhost:5501']);
  const auth=[exigirAutenticacao,exigirUsuarioAtlas,(req,res,next)=>{
    if(req.usuarioAtlas?.auth_status!=='ATIVO'){res.status(403).json({ok:false,error:'Acesso seguro inativo.'});return;}
    if(req.headers.origin&&!origens.has(req.headers.origin)){res.status(403).json({ok:false,error:'Central disponível somente no DEV.'});return;}
    if(!supabaseAdmin){res.status(503).json({ok:false,error:'Central fiscal indisponível.'});return;}
    next();
  }];
  let ativos=0;
  const limitar=(req,res,next)=>{
    if(ativos>=2){res.status(429).json({ok:false,error:'Central ocupada. Tente novamente.'});return;}
    ativos++;
    let liberado=false;
    const liberar=()=>{if(!liberado){liberado=true;ativos--;}};
    res.once('finish',liberar);res.once('close',liberar);
    next();
  };
  const wrap=fn=>async(req,res)=>{
    try{await fn(req,res);}
    catch(e){
      if(res.headersSent){res.destroy();return;}
      const status=e.status|| (e.code==='ENOSPC'?507:503);
      res.status(status).json({ok:false,error:e.status?e.message:status===507?'Reserva de disco atingida.':'Central fiscal indisponível ou documento com integridade inválida. Confira a remessa antes de repetir.'});
    }
  };
  async function rpc(cliente,nome,parametros){
    const {data,error}=await cliente.rpc(nome,parametros);
    if(error){
      if(error.code==='42501')throw erro(403,'Acesso fiscal não autorizado.');
      if(error.code==='22023'||error.code==='22P02'||error.code==='2200M'||error.code==='2200N')throw erro(422,'Dados fiscais ou XML inválidos. Confira os documentos.');
      if(error.code==='40001')throw erro(409,'A remessa foi alterada ou já liberada. Reabra o romaneio.');
      throw erro(503,'Não foi possível confirmar o registro no banco. Reabra a remessa antes de repetir.');
    }
    return data;
  }
  async function contexto(req){
    const id=Number(req.params.id);
    if(!/^[1-9][0-9]*$/.test(req.params.id)||!Number.isSafeInteger(id))throw erro(400,'Remessa inválida.');
    const ctx=await rpc(req.dbUsuario,'atlas_rp_arquivos_contexto',{p_id:id});
    if(!ctx||!Number.isSafeInteger(ctx.empresa_id)||ctx.empresa_id<1)throw erro(403,'Remessa não autorizada.');
    return {id,ctx};
  }
  app.post(BASE+'/:id',...auth,limitar,wrap(async(req,res)=>{
    if(!req.is('application/octet-stream'))throw erro(415,'Formato de envio inválido.');
    const {id,ctx}=await contexto(req);
    if(ctx.pode_vincular!==true||!['dev','oficial'].includes(ctx.ambiente))throw erro(403,'Fiscal ou remessa fora do piloto autorizado.');
    // A autorização ocorre antes de ler/compactar o corpo.
    await new Promise((resolve,reject)=>express.raw({type:'application/octet-stream',limit:4+MAX_HEADER+LIMITE.XML+LIMITE.DANFE,inflate:false})(req,res,e=>e?reject(erro(e.status===413?413:400,'Não foi possível receber os documentos.')):resolve()));
    const {dados,pdf,xml}=decodificar(req.body);
    if(dados.acao==='PDF_TESTE' && ctx.ambiente!=='dev')throw erro(403,'Documento de teste proibido em obra real.');
    const pdfObj=await preparar('DANFE',pdf),xmlObj=xml?await preparar('XML',xml):null;
    const pacote={...dados,pdf:pdfObj.meta,xml:xmlObj?.meta||null};
    const args={p_id:id,p_actor:req.authUser.id,p_hash:ctx.hash_atual,p_dados:pacote};
    // Intenção durável ANTES da escrita: falhas ficam registradas para reconciliação.
    // Somente a credencial de serviço pode iniciar ou confirmar esta operação.
    const op=await rpc(supabaseAdmin,'atlas_rp_arquivos_registrar',{...args,p_etapa:'PREPARAR'});
    const motor=await obterArmazenamento(ctx.empresa_id,ctx.ambiente);
    await motor.guardar(pdfObj,LIMITE.DANFE);
    if(xmlObj)await motor.guardar(xmlObj,LIMITE.XML);
    // Releitura integral antes de confirmar; nenhuma liberação se falhar.
    await motor.ler(pdfObj.meta,LIMITE.DANFE);
    if(xmlObj)await motor.ler(xmlObj.meta,LIMITE.XML);
    await rpc(supabaseAdmin,'atlas_rp_arquivos_registrar',{...args,p_etapa:'CONFIRMAR'});
    res.status(op?.confirmada?200:201).json({ok:true});
  }));
  app.get(BASE+'/:id/:tipo',...auth,limitar,wrap(async(req,res)=>{
    const {ctx}=await contexto(req);
    const tipo=req.params.tipo==='PDF'?'DANFE':req.params.tipo==='XML'?'XML':null;
    if(!tipo)throw erro(400,'Formato inválido.');
    if(!['dev','oficial'].includes(ctx.ambiente))throw erro(404,'Documento não disponível na Central.');
    const meta=tipo==='DANFE'?ctx.pdf:ctx.xml;
    if(!meta||meta.tipo!==tipo)throw erro(404,'Documento não disponível.');
    const motor=await obterArmazenamento(ctx.empresa_id,ctx.ambiente),bytes=await motor.ler(meta,LIMITE[tipo]);
    validarBytes(tipo,bytes);
    // Reautorizar após I/O; evita entregar após revogação entre as duas etapas.
    const {ctx:atual}=await contexto(req);
    const ref=tipo==='DANFE'?atual.pdf:atual.xml;
    if(atual.ambiente!==ctx.ambiente||atual.empresa_id!==ctx.empresa_id||ref?.hash!==meta.hash)throw erro(403,'Documento não autorizado.');
    await rpc(supabaseAdmin,'atlas_rp_arquivos_auditar_leitura',{p_actor:req.authUser.id,p_id:Number(req.params.id),p_tipo:tipo,p_hash:meta.hash});
    res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'cross-origin'});
    res.attachment(tipo==='DANFE'?'DANFE.pdf':'NFe.xml');
    res.type('application/octet-stream').send(bytes);
  }));
}
module.exports={criarArmazenamentoFiscal,LIMITE,instalar,_test:{validarBytes,validarDados,validarXmlNfe,decodificar,preparar}};
