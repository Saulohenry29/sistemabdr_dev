// Leitura local, sem envio do PDF a terceiros.
export function extrairDadosDanfe(texto) {
  const candidatos = new Set();
  const normal = String(texto).replace(/[\u00a0\u202f]/g, ' ');
  for (const m of normal.matchAll(/(?<!\d)(?:\d{44}|\d{4}(?:\s+\d{4}){10})(?!\d)/g)) {
    const chave = m[0].replace(/\s/g, '');
    if (chave.slice(20,22) !== '55' || Number(chave.slice(25,34)) === 0) continue;
    let soma=0,peso=2;
    for(let i=42;i>=0;i--){soma+=Number(chave[i])*peso;peso=peso===9?2:peso+1;}
    const dv=11-soma%11;
    if(Number(chave[43])===(dv>=10?0:dv)) candidatos.add(chave);
  }
  if(candidatos.size!==1) throw new Error(candidatos.size?'Mais de uma chave encontrada. Confira manualmente.':'Chave não identificada. Confira manualmente.');
  const chave=[...candidatos][0];
  return {chave,numero:String(Number(chave.slice(25,34))),serie:String(Number(chave.slice(22,25)))};
}
export async function lerDanfe(arquivo) {
  const pdfjs=await import('../../vendor/pdfjs/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc=new URL('../../vendor/pdfjs/pdf.worker.mjs',import.meta.url).href;
  const tarefa=pdfjs.getDocument({data:new Uint8Array(await arquivo.arrayBuffer()),isEvalSupported:false,enableXfa:false,disableFontFace:true,useSystemFonts:false,stopAtErrors:true});
  let timer;
  try {
    return await Promise.race([(async()=>{
      const doc=await tarefa.promise;
      if(doc.numPages>30) throw new Error('PDF extenso. Confira manualmente.');
      const paginas=[];
      for(let i=1;i<=doc.numPages;i++){
        const pagina=await doc.getPage(i);
        const texto=await pagina.getTextContent();
        paginas.push(texto.items.map(x=>x.str||'').join(' '));
      }
      return extrairDadosDanfe(paginas.join('\n'));
    })(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Tempo de leitura excedido. Confira manualmente.')),12000);})]);
  } finally {clearTimeout(timer);await tarefa.destroy().catch(()=>{});}
}
