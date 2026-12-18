'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {decodificar}=require('../atlasFiscalArquivos')._test;
const origem=fs.readFileSync(path.join(__dirname,'../JS/AtlasRomaneio.js'),'utf8');
function carregar({client,fetch,controller,document,confirmar,avisos=[],atualizacoes=[]}={}){
  const window={addEventListener(){},client,navigator:{serviceWorker:{controller}}};
  const codigo=origem.replace('})(window);',`global.__teste={rpFiscalPainel,rpFiscalPacote,obterArquivoRPFiscal,rpFiscalApi,rpFiscalAcao,rpFiscalValidarCampos,setDoc:d=>{documentoAtual=d;rpFiscalRevisar=false;},setFiscal:d=>{fiscalAtual=d;}};
  if(document){
    confirmarRomaneio=confirmarStub;
    aviso=m=>avisosStub.push(m);
    avisoSucesso=m=>avisosStub.push(m);
    rpFiscalAtualizar=async(d,m)=>atualizacoesStub.push(m);
  }})(window);`);
  vm.runInNewContext(codigo,{window,Blob,TextEncoder,Uint8Array,DataView,AbortController,MessageChannel,fetch,setTimeout,clearTimeout,atob,document,confirmarStub:confirmar,avisosStub:avisos,atualizacoesStub:atualizacoes});
  return window.__teste;
}
const doc=(rpFiscal,status='AGUARDANDO_NFE')=>({tipo:'RP',id:10,status,rpFiscal});
test('interface: PDF obrigatório, XML opcional, confirmação e prévia',()=>{
  const a=carregar();
  const form=a.rpFiscalPainel(doc({decisao:'EXIGE_NFE',pode_decidir:true,central_fiscal_habilitada:true,permite_pdf_teste:true}));
  assert.match(form,/DANFE \(PDF\) \*/);assert.match(form,/XML da NF-e <small>\(opcional\)/);
  assert.match(form,/rpFiscalPrevia/);assert.match(form,/atlasRPNfeChave/);assert.doesNotMatch(form,/Anexar PDF de teste|Necessita de NF-e|rpFiscalAcao\('EXIGIR'\)/);assert.match(form,/Anexar e liberar/);
  assert.doesNotMatch(a.rpFiscalPainel(doc({decisao:'EXIGE_NFE',pode_decidir:true,central_fiscal_habilitada:false})),/id="atlasRPPdf"/);
});
test('após recebimento: botão XML somente se existir',()=>{
  const a=carregar(),f={decisao:'NFE_EMITIDA',tem_pdf:true,tem_xml:false,conferencia_manual:true};
  const html=a.rpFiscalPainel(doc(f,'RECEBIDA'));
  assert.match(html,/Visualizar \/ imprimir DANFE/);assert.match(html,/Baixar PDF/);
  assert.doesNotMatch(html,/Baixar XML/);assert.match(html,/sem validação oficial/);
  assert.match(a.rpFiscalPainel(doc({...f,tem_xml:true},'RECEBIDA')),/Baixar XML/);
});
test('envelope frontend compatível com backend sem Base64',async()=>{
  const a=carregar(),pdf=new Blob(['%PDF-1.7\n%%EOF\n'],{type:'application/pdf'});
  const dados={acao:'PDF_TESTE',confirmado:true,numero:null,serie:null,chave:null};
  const body=a.rpFiscalPacote(dados,pdf,null);
  const r=decodificar(Buffer.from(await body.arrayBuffer()));
  assert.equal(r.dados.acao,'PDF_TESTE');assert.equal(r.xml,null);assert.equal(r.pdf.toString(),'%PDF-1.7\n%%EOF\n');
});
test('download legado mantém RPC e documento novo passa somente pela API',async()=>{
  let rpc=0,api=0;
  const a=carregar({client:{rpc:async(nome)=>{rpc++;assert.equal(nome,'atlas_rp_piloto_arquivo');return {data:Buffer.from('legacy').toString('base64')};},auth:{getSession:async()=>({data:{session:{access_token:'teste'}}})}},
    fetch:async(url,opts)=>{api++;assert.match(url,/\/api\/fiscal\/rp\/10\/PDF$/);assert.equal(opts.cache,'no-store');assert.equal(opts.headers.Authorization,'Bearer teste');return new Response('novo');}});
  const f={decisao:'NFE_EMITIDA',tem_pdf:true,tem_xml:false,numero_nfe:'1'};
  assert.equal(await (await a.obterArquivoRPFiscal(10,f,'PDF')).blob.text(),'legacy');
  assert.equal(await (await a.obterArquivoRPFiscal(10,{...f,ambiente_arquivos:'dev'},'PDF')).blob.text(),'novo');
  await assert.rejects(a.obterArquivoRPFiscal(10,f,'XML'),/não disponível/);
  assert.equal(rpc,1);assert.equal(api,1);
});
test('service worker antigo impede consulta fiscal antes de transmitir token',async()=>{
  let fetches=0;
  const a=carregar({controller:{postMessage(){throw Error('antigo');}},fetch:async()=>{fetches++;}});
  await assert.rejects(a.rpFiscalApi(10,'GET',undefined,'PDF'),/Atualize o aplicativo/);
  assert.equal(fetches,0);
});

test('menu fiscal compacto respeita estado e permissões',()=>{
 const a=carregar();const f={decisao:'EXIGE_NFE',pode_decidir:true,central_fiscal_habilitada:true,permite_pdf_teste:true};
 const html=a.rpFiscalPainel(doc(f));assert.match(html,/id="atlasRPPanel"[^>]+hidden/);assert.match(html,/id="atlasRPTrigger"/);assert.doesNotMatch(html,/<details class="atlas-rp-import"/);
 assert.doesNotMatch(a.rpFiscalPainel(doc({...f,pode_decidir:false})),/atlasRPPdf|rpFiscalAcao/);
 const pronto={decisao:'PDF_TESTE',tem_pdf:true,pode_saida:true};
 assert.match(a.rpFiscalPainel(doc(pronto,'AGUARDANDO_EXPEDICAO')),/Confirmar saída/);
 const recebido=a.rpFiscalPainel(doc({...pronto,pode_saida:false},'RECEBIDA'));
 assert.match(recebido,/Baixar PDF/);assert.match(recebido,/sem validade fiscal/);assert.match(recebido,/PDF anexado/);assert.doesNotMatch(recebido,/atlasRPPdf|Confirmar saída|Baixar XML/);
});

const PEND={decisao:'PENDENTE',pode_decidir:true,central_fiscal_habilitada:true,permite_pdf_teste:true};
const PDF=new Blob(['%PDF-1.4\n%%EOF\n'],{type:'application/pdf'});
function chaveValida(){
  const prefixo='51'+'2612'+'12345678000199'+'55'+'001'+'000000123'+'1'+'12345678';
  let soma=0,peso=2;
  for(let i=42;i>=0;i--){soma+=Number(prefixo[i])*peso;peso=peso===9?2:peso+1;}
  const dv=11-soma%11;return prefixo+(dv>=10?0:dv);
}
function simular({estado='ANALISE_FISCAL',f=PEND,pdf=PDF,campos={},confirmar=true,apiFalha=false,atual={},sessao=true,espera}={}){
  const eventos=[],avisos=[],atualizacoes=[],confirmacoes=[];
  const els={
    atlasRPPdf:{files:pdf?[pdf]:[]},atlasRPXml:{files:[]},atlasRPNfeNumero:{value:campos.numero||''},atlasRPNfeSerie:{value:campos.serie||''},atlasRPNfeChave:{value:campos.chave||''},
    atlasRPFeedback:{dataset:{},hidden:true},atlasRPSubmit:{dataset:{},setAttribute(){}},atlasRPDados:{open:false},
    atlasRPAtualizar:{hidden:true},atlasRPDispensar:{}
  };
  const document={getElementById:id=>els[id],querySelectorAll:()=>[]};
  const a=carregar({document,avisos,atualizacoes,confirmar:async(...args)=>{confirmacoes.push(args);return confirmar;},
    client:{auth:{getSession:async()=>({data:{session:sessao?{access_token:'teste'}:null}})},
      rpc:async(nome,p)=>{
        eventos.push([nome,p]);
        if(nome==='atlas_rp_piloto_ler')return {data:{...f,remessa:{status:estado},...atual}};
        if(nome==='atlas_rp_piloto_decidir'){assert.equal(p.p_xml,null);assert.equal(p.p_pdf,null);return {data:true};}
        throw Error('RPC inesperada: '+nome);
      }},
    fetch:async(url,opts)=>{const pacote=decodificar(Buffer.from(await opts.body.arrayBuffer()));eventos.push(['API',pacote.dados]);if(espera)await espera;return apiFalha?new Response(JSON.stringify({error:'HD indisponível'}),{status:503}):new Response(JSON.stringify({ok:true}));}
  });
  a.setDoc(doc(f,estado));
  return {a,els,eventos,avisos,atualizacoes,confirmacoes};
}
test('Análise Fiscal: um botão, painel fechado inicialmente e sem seletor de teste',()=>{
  const a=carregar(),html=a.rpFiscalPainel(doc(PEND,'ANALISE_FISCAL'));
  assert.match(html,/Anexar NF-e/);assert.match(html,/Anexar e liberar/);
  assert.equal((html.match(/rpFiscalAcao\('ANEXAR'\)/g)||[]).length,1);
  assert.doesNotMatch(html,/rpFiscalAcao\('EXIGIR'\)|Anexar PDF de teste/);
  assert.match(origem,/<div class="atlas-doc-toolbar-actions"><div id="atlasRPFiscalPainel">/);
});
test('anexo direto: confirmação explícita do PDF fictício, EXIGIR e API nessa ordem',async()=>{
  const s=simular();
  await s.a.rpFiscalAcao('ANEXAR');
  assert.equal(s.confirmacoes.length,0);
  assert.match(s.a.rpFiscalPainel(doc(PEND)),/PDF fictício, sem validade fiscal/);
  assert.equal(s.eventos[2][1].confirmado,true);
  assert.deepEqual(s.eventos.map(e=>e[0]),['atlas_rp_piloto_ler','atlas_rp_piloto_decidir','API']);
  assert.equal(s.eventos[1][1].p_acao,'EXIGIR');
  assert.equal(s.eventos[2][1].acao,'PDF_TESTE');
  assert.match(s.atualizacoes[0],/liberado exclusivamente para teste/);
});
test('PDF inválido ou sessão ausente: nenhuma consulta mutável ou upload',async()=>{
  for(const args of [{pdf:new Blob(['não é PDF'])},{pdf:null},{sessao:false}]){
    const s=simular(args);await s.a.rpFiscalAcao('ANEXAR');
    assert.equal(s.eventos.length,0);assert.equal(s.atualizacoes.length,0);
  }
});
test('aguardando NF-e: não repete EXIGIR; NF-e real usa VINCULAR',async()=>{
  const f={...PEND,decisao:'EXIGE_NFE'};
  const s=simular({estado:'AGUARDANDO_NFE',f,campos:{numero:'123',serie:'1',chave:chaveValida()}});
  await s.a.rpFiscalAcao('ANEXAR');
  assert.deepEqual(s.eventos.map(e=>e[0]),['atlas_rp_piloto_ler','API']);
  assert.equal(s.eventos[1][1].acao,'VINCULAR');
  assert.equal(s.confirmacoes.length,0);
  assert.equal(s.eventos[1][1].confirmado,true);
});
test('nenhuma classificação como teste fora do escopo ou com dados parciais',async()=>{
  for(const args of [{f:{...PEND,permite_pdf_teste:false}},{campos:{numero:'123'}},{campos:{numero:'123',serie:'1',chave:'0'.repeat(44)}}]){
    const s=simular(args);await s.a.rpFiscalAcao('ANEXAR');
    assert.equal(s.confirmacoes.length,0);assert.equal(s.eventos.length,0);assert.equal(s.els.atlasRPDados.open,true);
  }
});
test('revalidação: mudança de status ou autorização impede envio',async()=>{
  for(const atual of [{remessa:{status:'AGUARDANDO_EXPEDICAO'}},{pode_decidir:false},{central_fiscal_habilitada:false},{permite_pdf_teste:false}]){
    const s=simular({atual});await s.a.rpFiscalAcao('ANEXAR');
    assert.deepEqual(s.eventos.map(e=>e[0]),['atlas_rp_piloto_ler']);
    assert.equal(s.els.atlasRPSubmit.disabled,true);assert.equal(s.atualizacoes.length,0);
  }
});
test('falha depois de EXIGIR: não simula liberação, exibe situação e exige recarga',async()=>{
  const s=simular({apiFalha:true});await s.a.rpFiscalAcao('ANEXAR');
  assert.equal(s.atualizacoes.length,0);assert.equal(s.els.atlasRPSubmit.disabled,true);
  assert.match(s.els.atlasRPFeedback.textContent,/HD indisponível.*exigência fiscal foi registrada/);
  assert.equal(s.els.atlasRPAtualizar.hidden,false);
  await s.a.rpFiscalAcao('ANEXAR');assert.equal(s.eventos.length,3);
});
test('duplo clique durante o envio não repete a operação',async()=>{
  let concluir;const espera=new Promise(r=>concluir=r);
  const s=simular({espera});
  const a=s.a.rpFiscalAcao('ANEXAR');await s.a.rpFiscalAcao('ANEXAR');concluir();await a;
  assert.equal(s.eventos.filter(e=>e[0]==='API').length,1);
});

test('Patrimônio: validações de transferência são avisos, não sucesso',()=>{
  const texto=fs.readFileSync(path.join(__dirname,'../JS/patrimonio/patrimonio-remessas.js'),'utf8');
  const linha=texto.split(/\r?\n/).find(l=>l.includes('function aviso(msg,'));
  const chamadas=[];
  vm.runInNewContext(linha+";aviso('Informe uma placa válida');aviso('Transferência criada','sucesso');",{
    window:{atlasAvisoPatrimonio:(titulo,mensagem,tipo)=>chamadas.push(tipo)}
  });
  assert.deepEqual(chamadas,['offline','sucesso']);
});
