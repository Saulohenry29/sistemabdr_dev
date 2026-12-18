'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const express=require('express');
const crypto=require('node:crypto');

test('HTTP piloto isolado',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'bdr-http-'));
 let server;
 try {
  const mount=await fs.realpath(root);
  const app=express();
  require('./centralArquivos')(app,{express,habilitado:true,
    discoPiloto:async()=>({total_bytes:1000000000,livre_bytes:900000000}),
    pastaPiloto:async modulo=>{const p=path.join(mount,'atlas','arquivos','dev',modulo);await fs.mkdir(p,{recursive:true});return p;},
    exigirAutenticacao:(req,res,next)=>{if(req.headers.authorization==='Bearer teste-local')next();else res.sendStatus(401);},
    exigirUsuarioAtlas:(req,res,next)=>{req.usuarioAtlas={id:1,owner_sistema:req.headers['x-teste-owner']==='sim'};next();}
  });
  server=app.listen(0,'127.0.0.1');
  await new Promise((resolve,reject)=>{server.once('listening',resolve);server.once('error',reject);});
  const base=`http://127.0.0.1:${server.address().port}/api/arquivos-piloto`;
  const headers={authorization:'Bearer teste-local','x-teste-owner':'sim','content-type':'application/octet-stream'};
  const bytes=Buffer.from('%PDF-1.4\n% arquivo ficticio de teste\n%%EOF\n');
  let id;
  await t.test('sem autenticacao: 401',async()=>assert.equal((await fetch(base+'/status')).status,401));
  await t.test('sem OWNER: 403',async()=>assert.equal((await fetch(base+'/status',{headers:{authorization:'Bearer teste-local'}})).status,403));
  await t.test('PDF invalido: 415',async()=>assert.equal((await fetch(base+'/expedicao?nome=teste.pdf',{method:'POST',headers,body:'invalido'})).status,415));
  await t.test('upload: 201 e SHA-256',async()=>{const r=await fetch(base+'/expedicao?nome=teste.pdf',{method:'POST',headers,body:bytes});assert.equal(r.status,201);const j=await r.json();id=j.arquivo.id;assert.equal(j.arquivo.sha256,crypto.createHash('sha256').update(bytes).digest('hex'));});
  await t.test('download: bytes identicos',async()=>{assert.ok(id);const r=await fetch(base+'/expedicao/'+id,{headers});assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),bytes);});
  await t.test('corrupcao: download bloqueado',async()=>{assert.ok(id);await fs.writeFile(path.join(mount,'atlas','arquivos','dev','expedicao',id,'arquivo'),'corrompido');assert.equal((await fetch(base+'/expedicao/'+id,{headers})).status,503);});
 } finally {if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await fs.rm(root,{recursive:true,force:true});}
});
