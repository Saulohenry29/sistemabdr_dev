'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { constants } = require('node:fs');
const { gzip, gunzip } = require('node:zlib');
const { promisify } = require('node:util');
const compactar = promisify(gzip), descompactar = promisify(gunzip);
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const MOUNT = '/srv/sathdata';
const ROOT = path.join(MOUNT, 'atlas', 'arquivos', 'dev');
const LIMIT = 10 * 1024 * 1024;
const MODULES = new Set(['expedicao','mensagens','tarefas','patrimonios','funcionarios','estoque']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function nomeSeguro(nome) {
  if (typeof nome !== 'string' || !nome.trim() || nome.length > 180 || /[\\/\x00-\x1f\x7f]/.test(nome) || ['.','..'].includes(nome)) throw new Error('Nome inválido.');
  return nome.trim();
}
async function disco() {
  const mounts = await fs.readFile('/proc/self/mountinfo','utf8');
  if (!mounts.split('\n').some(l => l.split(' ')[4] === MOUNT)) throw new Error('HD de arquivos indisponível.');
  const [a,b] = await Promise.all([fs.stat(MOUNT),fs.stat('/')]);
  if (a.dev === b.dev) throw new Error('HD de arquivos indisponível.');
  const v = await fs.statfs(MOUNT);
  return {total_bytes:v.blocks*v.bsize, livre_bytes:v.bavail*v.bsize};
}
async function pasta(modulo) {
  if (!MODULES.has(modulo)) throw new Error('Módulo inválido.');
  await disco();
  const p = path.join(ROOT,modulo);
  await fs.mkdir(p,{recursive:true,mode:0o700});
  if (await fs.realpath(p) !== p || (await fs.stat(p)).dev !== (await fs.stat(MOUNT)).dev) throw new Error('Diretório de armazenamento inválido.');
  return p;
}
async function sincronizarDiretorio(p) {
  // Windows não oferece fsync de diretórios via Node. Arquivos continuam sincronizados.
  if (process.platform === 'win32') return;
  const d = await fs.open(p, 'r');
  try { await d.sync(); } finally { await d.close(); }
}
async function gravarDuravel(destino, bytes) {
  const fd = await fs.open(destino, 'wx', 0o600);
  try { await fd.writeFile(bytes); await fd.sync(); } finally { await fd.close(); }
}
async function gravar(p, nome, bytes, uid) {
  const id = crypto.randomUUID();
  const tmp = await fs.mkdtemp(path.join(p,'.tmp-'));
  const meta = {id,nome:nomeSeguro(nome), tamanho:bytes.length, sha256:sha256(bytes), usuario_id:uid, criado_em:new Date().toISOString()};
  try {
    for (const [n,b] of [['arquivo',bytes],['meta.json',JSON.stringify(meta)]]) {
      await gravarDuravel(path.join(tmp,n),b);
    }
    await sincronizarDiretorio(tmp);
    await fs.rename(tmp,path.join(p,id));
    await sincronizarDiretorio(p);
    return meta;
  } finally {await fs.rm(tmp,{recursive:true,force:true});}
}
// Objetos imutáveis por conteúdo, reutilizáveis por todos os módulos. A referência
// não concede acesso: somente a camada de negócio autoriza e resolve o objeto.
// O limite e a revisão do formato são responsabilidade do módulo chamador.
async function prepararObjeto(bytes, limite, permitirCompressao=true) {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length>limite) throw new Error('Tamanho inválido.');
  const original=Buffer.from(bytes);
  const compacto=permitirCompressao?await compactar(original,{level:6}):original;
  const codec=compacto.length<original.length?'gzip':'original';
  const armazenado=codec==='gzip'?compacto:original;
  return { meta:{hash:sha256(original),codec,tamanhoOriginal:original.length,tamanhoArmazenado:armazenado.length}, armazenado };
}
function validarReferencia(meta,limite) {
  if (!Number.isSafeInteger(limite)||limite<1||!meta || typeof meta.hash!=='string' || !/^[a-f0-9]{64}$/.test(meta.hash) ||
      !['gzip','original'].includes(meta.codec) ||
      !Number.isSafeInteger(meta.tamanhoOriginal) || meta.tamanhoOriginal<1 || meta.tamanhoOriginal>limite ||
      !Number.isSafeInteger(meta.tamanhoArmazenado) || meta.tamanhoArmazenado<1 || meta.tamanhoArmazenado>meta.tamanhoOriginal ||
      (meta.codec==='original'&&meta.tamanhoArmazenado!==meta.tamanhoOriginal) ||
      (meta.codec==='gzip'&&meta.tamanhoArmazenado>=meta.tamanhoOriginal)) throw new Error('Referência inválida.');
}
function criarArmazenamento(raiz, {verificar=async()=>{}, reservar=async()=>{}, raizReal=null}={}) {
  if(typeof raiz!=='string'||!path.isAbsolute(raiz)||path.resolve(raiz)===path.parse(raiz).root)throw new Error('Raiz privada inválida.');
  const base=path.resolve(raiz);
  raizReal=raizReal||base;
  // Verifica cada diretório criado; não segue links simbólicos. Diretório privado
  // deve ser exclusivo da conta do serviço (0700), nunca servido por express.static.
  async function localizar(meta,limite,criar=false){
    validarReferencia(meta,limite);
    await verificar();
    if(criar)await fs.mkdir(base,{recursive:true,mode:0o700});
    if(await fs.realpath(base)!==raizReal)throw new Error('Raiz inválida.');
    const dir=path.join(base,meta.hash.slice(0,2));
    if(criar){await fs.mkdir(dir,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});await sincronizarDiretorio(base);}
    if(await fs.realpath(dir)!==path.join(raizReal,meta.hash.slice(0,2)))throw new Error('Diretório inválido.');
    await verificar();
    return path.join(dir,meta.hash+(meta.codec==='gzip'?'.gz':'.bin'));
  }
  async function ler(meta,limite){
    const destino=await localizar(meta,limite);
    const fd=await fs.open(destino,constants.O_RDONLY|constants.O_NOFOLLOW);
    let b;
    try{
      const st=await fd.stat();
      if(!st.isFile()||st.size!==meta.tamanhoArmazenado)throw new Error('Tamanho armazenado divergente.');
      b=await fd.readFile();
    }finally{await fd.close();}
    if(b.length!==meta.tamanhoArmazenado)throw new Error('Tamanho armazenado divergente.');
    const original=meta.codec==='gzip'?await descompactar(b,{maxOutputLength:limite}):b;
    if(original.length!==meta.tamanhoOriginal||sha256(original)!==meta.hash)throw new Error('Integridade inválida.');
    await verificar();
    return original;
  }
  async function guardar(preparado,limite){
    const {meta,armazenado}=preparado;
    validarReferencia(meta,limite);
    if(!Buffer.isBuffer(armazenado)||armazenado.length!==meta.tamanhoArmazenado)throw new Error('Objeto inválido.');
    // Validar antes de gravar, inclusive dados descompactados.
    const original=meta.codec==='gzip'?await descompactar(armazenado,{maxOutputLength:limite}):armazenado;
    if(original.length!==meta.tamanhoOriginal||sha256(original)!==meta.hash)throw new Error('Integridade inválida.');
    const destino=await localizar(meta,limite,true);
    try{await ler(meta,limite);return {...meta,deduplicado:true};}catch(e){if(e.code!=='ENOENT')throw e;}
    await reservar(armazenado.length);
    const dir=path.dirname(destino),tmp=path.join(dir,'.'+crypto.randomUUID()+'.tmp');
    let deduplicado=false;
    try{
      await verificar();
      await gravarDuravel(tmp,armazenado);
      await verificar();
      try{await fs.link(tmp,destino);}catch(e){if(e.code!=='EEXIST')throw e;deduplicado=true;}
      await ler(meta,limite);
      await sincronizarDiretorio(dir);
      await verificar();
      return {...meta,deduplicado};
    }finally{await fs.unlink(tmp).catch(e=>{if(e.code!=='ENOENT')throw e;});}
  }
  return Object.freeze({guardar,ler});
}
async function armazenamentoModulo(modulo, empresa, ambiente='dev'){
  if(!['dev','oficial'].includes(ambiente)||!MODULES.has(modulo)||!Number.isSafeInteger(empresa)||empresa<1)throw new Error('Escopo inválido.');
  // Cada operação mantém aberto um descritor do HD. Mesmo se ocorrer uma
  // desmontagem durante a escrita, o caminho /proc/self/fd continua ancorado
  // no filesystem original, nunca cai no SSD. Linux exclusivamente em produção.
  async function executar(metodo,arg,limite){
    await disco();
    const fd=await fs.open(MOUNT,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try{
      const mt=await fd.stat(),ancora='/proc/self/fd/'+fd.fd;
      const verificar=async()=>{
        await disco();
        if((await fs.stat(MOUNT)).dev!==mt.dev||await fs.realpath(ancora)!==MOUNT)throw new Error('HD indisponível.');
      };
      await verificar();
      let atual=ancora,real=MOUNT;
      for(const parte of ['atlas','arquivos',ambiente,modulo,'empresa-'+empresa,'objetos']){
        const pai=atual;atual=path.join(atual,parte);real=path.join(real,parte);
        if(metodo==='guardar'){
          await fs.mkdir(atual,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
          await sincronizarDiretorio(pai);
        }
        if(await fs.realpath(atual)!==real||(await fs.stat(atual)).dev!==mt.dev)throw new Error('Diretório privado inválido.');
      }
      const motor=criarArmazenamento(atual,{raizReal:real,verificar,reservar:async tamanho=>{
        const v=await disco();
        if(v.livre_bytes-tamanho<v.total_bytes*0.1){const e=new Error('Reserva de disco atingida.');e.code='ENOSPC';throw e;}
      }});
      return await motor[metodo](arg,limite);
    }finally{await fd.close();}
  }
  return Object.freeze({guardar:(p,l)=>executar('guardar',p,l),ler:(m,l)=>executar('ler',m,l)});
}

function instalar(app,{exigirAutenticacao,exigirUsuarioAtlas,express,
  habilitado=process.env.BDR_ARQUIVOS_PILOTO==='1',discoPiloto=disco,pastaPiloto=pasta}={}) {
  // Piloto deliberadamente restrito ao OWNER e desativado por padrão.
  if (!habilitado) return;
  const base='/api/arquivos-piloto';
  const owner=(req,res,next)=>{if(req.usuarioAtlas?.owner_sistema===true)next();else res.status(403).json({ok:false,error:'Piloto restrito ao OWNER.'});};
  const auth=[exigirAutenticacao,exigirUsuarioAtlas,owner];
  const wrap=fn=>async(req,res)=>{try{await fn(req,res);}catch(e){if(!res.headersSent)res.status(503).json({ok:false,error:'Não foi possível acessar o armazenamento.'});else res.destroy();}};
  app.get(base+'/status',...auth,wrap(async(req,res)=>res.json({ok:true,ambiente:'dev',...await discoPiloto()})));
  app.post(base+'/:modulo',...auth,(req,res,next)=>{
    if (!MODULES.has(req.params.modulo)) return res.status(400).json({ok:false,error:'Módulo inválido.'});
    if (!req.is('application/octet-stream')) return res.status(415).json({ok:false,error:'Use application/octet-stream.'});
    next();
  },express.raw({type:'application/octet-stream',limit:LIMIT}),wrap(async(req,res)=>{
    let nome;try{nome=nomeSeguro(req.query.nome);}catch(e){return res.status(400).json({ok:false,error:e.message});}
    if(!Buffer.isBuffer(req.body)||!req.body.length)return res.status(400).json({ok:false,error:'Arquivo vazio.'});
    if(req.params.modulo==='expedicao' && (!/\.pdf$/i.test(nome)||req.body.subarray(0,5).toString()!=='%PDF-'))return res.status(415).json({ok:false,error:'O piloto fiscal aceita apenas PDF.'});
    const v=await discoPiloto(); if(v.livre_bytes<Math.max(v.total_bytes*0.1,req.body.length))return res.status(507).json({ok:false,error:'Reserva de disco atingida.'});
    const p=await pastaPiloto(req.params.modulo);
    const meta=await gravar(p,nome,req.body,req.usuarioAtlas.id);
    res.status(201).json({ok:true,arquivo:meta});
  }));
  app.get(base+'/:modulo/:id',...auth,wrap(async(req,res)=>{
    if(!MODULES.has(req.params.modulo)||!UUID.test(req.params.id))return res.sendStatus(400);
    const p=await pastaPiloto(req.params.modulo); const dir=path.join(p,req.params.id);
    let meta,bytes;try{meta=JSON.parse(await fs.readFile(path.join(dir,'meta.json'),'utf8'));bytes=await fs.readFile(path.join(dir,'arquivo'));}catch(e){if(e.code==='ENOENT')return res.sendStatus(404);throw e;}
    if(meta.id!==req.params.id||bytes.length!==meta.tamanho||crypto.createHash('sha256').update(bytes).digest('hex')!==meta.sha256)throw new Error('Integridade inválida.');
    res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');res.attachment(nomeSeguro(meta.nome));res.type('application/octet-stream');res.send(bytes);
  }));
}
module.exports=instalar;
module.exports._test={nomeSeguro,gravar,disco};
module.exports.criarArmazenamento=criarArmazenamento;
module.exports.prepararObjeto=prepararObjeto;
module.exports.armazenamentoModulo=armazenamentoModulo;
