'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const express=require('express');
const crypto=require('node:crypto');
const central=require('../centralArquivos');
const fiscal=require('../atlasFiscalArquivos');
const {validarDados,validarBytes,decodificar,preparar}=fiscal._test;
const PDF=Buffer.from('%PDF-1.7\n% documento sintético SEM validade fiscal\n%%EOF\n');
function chaveNfe(){
  const base='5126120000000000000055001000000001112345678';
  assert.equal(base.length,43);
  let soma=0,peso=2;for(let i=42;i>=0;i--){soma+=Number(base[i])*peso;peso=peso===9?2:peso+1;}
  const dv=11-soma%11;return base+(dv>=10?0:dv);
}
const DADOS={acao:'VINCULAR',confirmado:true,numero:'1',serie:'1',chave:chaveNfe()};
const XML=Buffer.from('<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe'+DADOS.chave+'"><ide><nNF>1</nNF><serie>1</serie></ide></infNFe></NFe><protNFe><infProt><chNFe>'+DADOS.chave+'</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>');
function pacote(pdf=PDF,xml=null,dados=DADOS){
  const header=Buffer.from(JSON.stringify({...dados,pdfBytes:pdf.length,xmlBytes:xml?.length||0}));
  const n=Buffer.alloc(4);n.writeUInt32BE(header.length);
  return Buffer.concat([n,header,pdf,...(xml?[xml]:[])]);
}
test('dados fiscais manuais: chave, número, série e confirmação',()=>{
  assert.deepEqual(validarDados(DADOS),DADOS);
  for(const d of [{...DADOS,confirmado:false},{...DADOS,chave:DADOS.chave.slice(0,-1)+(Number(DADOS.chave.at(-1))+1)%10},{...DADOS,numero:'2'},{...DADOS,serie:'9'}])assert.throws(()=>validarDados(d));
});
test('PDF obrigatório e XML opcional; XML verificado com namespaces',()=>{
  assert.equal(decodificar(pacote()).xml,null);
  assert.deepEqual(decodificar(pacote(PDF,XML)).xml,XML);
  assert.throws(()=>decodificar(pacote(Buffer.from('fake'))),/PDF inválido/);
  assert.throws(()=>decodificar(pacote(PDF,Buffer.from(XML.toString().replace('<cStat>100','<cStat>101')))),/coerente/);
  assert.throws(()=>decodificar(pacote(PDF,Buffer.from(XML.toString().replace('<nNF>1</nNF>','<nNF>2</nNF>')))),/coerente/);
  assert.throws(()=>decodificar(pacote(PDF,Buffer.from('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>'))),/XML inválido/);
  assert.throws(()=>validarBytes('XML',Buffer.from([60,255,62])),/UTF-8/);
  assert.throws(()=>decodificar(pacote(PDF,Buffer.from(XML.toString().replace('<nNF>1</nNF>','<nNF>1</nNF><nNF>1</nNF>')))),/coerente/);
  assert.throws(()=>decodificar(pacote(PDF,Buffer.from(XML.toString().replace('http://www.portalfiscal.inf.br/nfe','urn:fake')))),/coerente/);
  assert.throws(()=>decodificar(pacote(PDF,Buffer.from(XML.toString().replace('UTF-8','ISO-8859-1')))),/XML inválido/);
  assert.throws(()=>decodificar(Buffer.concat([pacote(),Buffer.from('extra')])),/tamanho/);
  assert.throws(()=>decodificar(pacote(Buffer.alloc(fiscal.LIMITE.DANFE+1))),/tamanho/);
});
test('PDF_TESTE explicitamente separado; nunca apresenta dados de uma NF-e',()=>{
  const d={acao:'PDF_TESTE',confirmado:true,numero:null,serie:null,chave:null};
  assert.equal(decodificar(pacote(PDF,null,d)).dados.acao,'PDF_TESTE');
  assert.throws(()=>decodificar(pacote(PDF,XML,d)));
  assert.throws(()=>decodificar(pacote(PDF,null,{...d,numero:'1'})));
});
test('motor compartilhado: dedup simultânea, gzip e corrupção',async()=>{
  const raiz=await fs.mkdtemp(path.join(os.tmpdir(),'bdr-cas-'));
  try{
    const motor=central.criarArmazenamento(raiz);
    const pdf=await preparar('DANFE',PDF),xml=await preparar('XML',XML);
    assert.equal(pdf.meta.codec,'original');assert.equal(xml.meta.codec,'gzip');
    const todos=await Promise.all([motor.guardar(pdf,1024),motor.guardar(pdf,1024)]);
    assert.equal(todos.filter(m=>m.deduplicado).length,1);
    assert.deepEqual(await motor.ler(pdf.meta,1024),PDF);
    await motor.guardar(xml,10240);assert.deepEqual(await motor.ler(xml.meta,10240),XML);
    const arq=path.join(raiz,pdf.meta.hash.slice(0,2),pdf.meta.hash+'.bin');
    await fs.writeFile(arq,Buffer.alloc(PDF.length));
    await assert.rejects(motor.ler(pdf.meta,1024),/Integridade/);
    await assert.rejects(motor.guardar(pdf,1024),/Integridade/);
    await assert.rejects(motor.ler({...pdf.meta,hash:'../x'},1024),/Referência/);
    assert.equal((await fs.readdir(path.dirname(arq))).length,1);
  }finally{await fs.rm(raiz,{recursive:true,force:true});}
});
test('motor bloqueia symlink, indisponibilidade e reserva insuficiente',async()=>{
  const raiz=await fs.mkdtemp(path.join(os.tmpdir(),'bdr-cas-'));
  const pdf=await preparar('DANFE',PDF);
  try{
    const falso=path.join(raiz,'falso');await fs.mkdir(falso);
    const link=path.join(raiz,'link');await fs.symlink(falso,link,process.platform==='win32'?'junction':'dir');
    await assert.rejects(central.criarArmazenamento(link).guardar(pdf,1024),/Raiz inválida/);
    const motor=central.criarArmazenamento(path.join(raiz,'hd'),{verificar:async()=>{throw Error('HD desmontado');}});
    await assert.rejects(motor.guardar(pdf,1024),/HD desmontado/);
    await assert.rejects(fs.stat(path.join(raiz,'hd')),e=>e.code==='ENOENT');
    const cheio=central.criarArmazenamento(path.join(raiz,'cheio'),{reservar:async()=>{throw Object.assign(Error('Reserva'),{code:'ENOSPC'});}});
    await assert.rejects(cheio.guardar(pdf,1024),e=>e.code==='ENOSPC');
  }finally{await fs.rm(raiz,{recursive:true,force:true});}
});
test('API fiscal desligada por padrão',()=>{fiscal.instalar({}, {habilitado:false});});
test('HTTP fiscal isolado: autenticação, permissões, integridade, reenvio e auditoria',async t=>{
  const raiz=await fs.mkdtemp(path.join(os.tmpdir(),'bdr-fiscal-http-'));
  const motor=central.criarArmazenamento(raiz);
  let server,hd=true,erroConfirmacao=false,preparacoes=0,liberacoes=0,auditorias=0;
  const remessas=new Map([10,11,12,13].map(id=>[id,{status:'AGUARDANDO_NFE',pdf:null,xml:null,pending:null}]));
  const usuarios={fiscal:{empresa:17,obra:22,fiscal:true},destino:{empresa:17,obra:33},outra:{empresa:99,obra:22},semobra:{empresa:17,obra:99},inativo:{empresa:17,obra:22,inativo:true}};
  const falha=code=>({error:{code}});
  const supabaseAdmin={rpc:async(nome,p)=>{
    const r=remessas.get(p.p_id);
    if(!r)return falha('42501');
    if(nome==='atlas_rp_arquivos_auditar_leitura'){
      assert.equal(r[p.p_tipo==='DANFE'?'pdf':'xml'].hash,p.p_hash);auditorias++;return {data:true};
    }
    assert.equal(nome,'atlas_rp_arquivos_registrar');
    assert.equal(p.p_actor,'fiscal');assert.equal(p.p_hash,'a'.repeat(64));
    assert.equal(Object.hasOwn(p,'p_xml'),false);assert.equal(Object.hasOwn(p,'p_pdf'),false);
    // Modelo de contrato da RPC. Não substitui o teste do PL/pgSQL real.
    if(p.p_etapa==='PREPARAR'){
      preparacoes++;
      if(r.status!=='AGUARDANDO_NFE'&&JSON.stringify(r.pending)!==JSON.stringify(p.p_dados))return falha('40001');
      if(r.status==='AGUARDANDO_NFE')r.pending=p.p_dados;
      return {data:{confirmada:r.status!=='AGUARDANDO_NFE'}};
    }
    if(erroConfirmacao)return falha('XX000');
    assert.deepEqual(r.pending,p.p_dados);
    await motor.ler(p.p_dados.pdf,fiscal.LIMITE.DANFE);
    if(p.p_dados.xml)await motor.ler(p.p_dados.xml,fiscal.LIMITE.XML);
    if(r.status==='AGUARDANDO_NFE'){r.status='LIBERADA';r.pdf=p.p_dados.pdf;r.xml=p.p_dados.xml;liberacoes++;}
    return {data:{confirmada:true}};
  }};
  const app=express();app.use(express.json());
  fiscal.instalar(app,{express,supabaseAdmin,habilitado:true,
    obterArmazenamento:async empresa=>{assert.equal(empresa,17);if(!hd)throw Error('HD indisponível');return motor;},
    exigirAutenticacao:(req,res,next)=>{const name=req.headers.authorization?.slice(7);if(!usuarios[name]){res.sendStatus(401);return;}req.authUser={id:name};next();},
    exigirUsuarioAtlas:(req,res,next)=>{const u=usuarios[req.authUser.id];req.usuarioAtlas={auth_status:u.inativo?'INATIVO':'ATIVO'};req.dbUsuario={rpc:async(nome,{p_id})=>{
      assert.equal(nome,'atlas_rp_arquivos_contexto');const r=remessas.get(p_id);
      if(!r||u.empresa!==17||![22,33].includes(u.obra))return falha('42501');
      return {data:{empresa_id:17,pode_vincular:u.fiscal===true,ambiente:'dev',hash_atual:'a'.repeat(64),pdf:r.pdf,xml:r.xml}};
    }};next();}
  });
  try{
    server=app.listen(0,'127.0.0.1');await new Promise((r,j)=>{server.once('listening',r);server.once('error',j);});
    const base='http://127.0.0.1:'+server.address().port+'/api/fiscal/rp/';
    const post=(id,user='fiscal',body=pacote(),headers={})=>fetch(base+id,{method:'POST',headers:{Authorization:'Bearer '+user,'Content-Type':'application/octet-stream',...headers},body});
    const get=(id,tipo,user='fiscal')=>fetch(base+id+'/'+tipo,{headers:{Authorization:'Bearer '+user}});
    await t.test('sem autenticação 401, inativo 403 e origem OFICIAL 403',async()=>{
      assert.equal((await post(10,'anon')).status,401);
      assert.equal((await post(10,'inativo')).status,403);
      assert.equal((await post(10,'fiscal',pacote(),{Origin:'https://bdrgestao.com.br'})).status,403);
    });
    await t.test('empresa, obra, fiscal e remessa: acesso negado antes de preparar',async()=>{
      for(const user of ['outra','semobra','destino'])assert.equal((await post(10,user)).status,403);
      assert.equal((await post(999)).status,403);assert.equal(preparacoes,0);
    });
    await t.test('PDF inválido e XML inconsistente: sem gravação',async()=>{
      assert.equal((await post(10,'fiscal',pacote(Buffer.from('fake')))).status,415);
      assert.equal((await post(10,'fiscal',pacote(PDF,Buffer.from('<fake/>')))).status,422);
      assert.equal(preparacoes,0);
    });
    await t.test('PDF sem XML, persistência antes da confirmação e reenvio',async()=>{
      assert.equal((await post(10)).status,201);assert.equal(liberacoes,1);
      assert.equal((await post(10)).status,200);assert.equal(liberacoes,1);
      assert.equal(remessas.get(10).xml,null);
      assert.equal((await get(10,'XML')).status,404);
    });
    await t.test('destinatário legítimo consulta após recebimento; sem cache',async()=>{
      remessas.get(10).status='RECEBIDA';
      const r=await get(10,'PDF','destino');assert.equal(r.status,200);
      assert.equal(r.headers.get('cache-control'),'private, no-store');
      assert.deepEqual(Buffer.from(await r.arrayBuffer()),PDF);
      assert.equal(auditorias,1);
      assert.equal((await get(10,'PDF','outra')).status,403);
      assert.equal((await get(10,'PDF','semobra')).status,403);
      assert.equal((await get(10,'XYZ')).status,400);
    });
    await t.test('PDF + XML: mesma referência PDF, XML compactado e download intacto',async()=>{
      assert.equal((await post(11,'fiscal',pacote(PDF,XML))).status,201);
      assert.deepEqual(remessas.get(10).pdf,remessas.get(11).pdf);
      assert.equal(remessas.get(11).xml.codec,'gzip');
      assert.deepEqual(Buffer.from(await (await get(11,'XML')).arrayBuffer()),XML);
    });
    await t.test('HD indisponível: intenção preservada e remessa pendente',async()=>{
      hd=false;assert.equal((await post(12)).status,503);assert.ok(remessas.get(12).pending);
      assert.equal(remessas.get(12).status,'AGUARDANDO_NFE');
      hd=true;assert.equal((await post(12)).status,201);
    });
    await t.test('falha de confirmação no banco: não libera; reenvio seguro',async()=>{
      erroConfirmacao=true;assert.equal((await post(13)).status,503);
      assert.equal(remessas.get(13).status,'AGUARDANDO_NFE');
      erroConfirmacao=false;assert.equal((await post(13)).status,201);
      assert.equal(liberacoes,4);
    });
    await t.test('alteração após liberação não sobrescreve referência',async()=>{
      const outro=Buffer.from('%PDF-1.7\n% diferente\n%%EOF\n');
      assert.equal((await post(10,'fiscal',pacote(outro))).status,409);
      assert.equal(liberacoes,4);
    });
    await t.test('documento corrompido: bloqueio sem auditoria de entrega',async()=>{
      const m=remessas.get(10).pdf;const antes=auditorias;
      await fs.writeFile(path.join(raiz,m.hash.slice(0,2),m.hash+'.bin'),Buffer.from('corrompido'));
      assert.equal((await get(10,'PDF')).status,503);assert.equal(auditorias,antes);
    });
  }finally{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}await fs.rm(raiz,{recursive:true,force:true});}
});
