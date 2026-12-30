/* =========================================================
   BDR ROMANEIO FISCAL
   Arquivo: JS/AtlasRomaneio.js

   Documento operacional para emissão da NF-e de saída.
   Monta o romaneio a partir do pedido, itens efetivamente separados,
   cadastros de produto/patrimônio, obras, empresas e notas de entrada.
========================================================= */
(function(global){
  "use strict";

  if(global.AtlasRomaneio?.__loaded) return;

  function db(){ return global.client || global.supabaseClient || global.clientSupabase || globalThis.client; }
  function texto(v){ return String(v ?? "").trim(); }
  function upper(v){ return texto(v).toUpperCase(); }
  function esc(v){ return texto(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }
  function num(v){ const n=Number(v); return Number.isFinite(n)?n:0; }
  function dinheiro(v){ return num(v).toLocaleString("pt-BR",{style:"currency",currency:"BRL"}); }
  function dataHoraBR(v){
    if(!v) return "—";
    let t=String(v).trim();
    if(!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(t)) t=t.replace(" ","T")+"Z";
    const d=new Date(t);
    return Number.isNaN(d.getTime())?"—":d.toLocaleString("pt-BR",{timeZone:"America/Cuiaba",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
  }
  function mesmoMunicipio(a,b){
    const cidadeA=upper(a?.cidade), cidadeB=upper(b?.cidade), ufA=upper(a?.estado), ufB=upper(b?.estado);
    if(!cidadeA || !cidadeB) return null;
    return cidadeA===cidadeB && (!ufA || !ufB || ufA===ufB);
  }
  function usuarioAtual(){
    try{return JSON.parse(localStorage.getItem("usuario_logado")||localStorage.getItem("usuarioLogado")||localStorage.getItem("usuarioAtual")||"{}");}
    catch(_){return {};}
  }
  function permissoes(u){
    const origem=Array.isArray(u?.permissoes) ? u.permissoes : texto(u?.permissoes).split(/[;,|]/);
    return origem.map(upper).filter(Boolean);
  }
  function temPermissaoFiscal(u){
    if(Number(u?.id)===1) return true;
    const ps=permissoes(u);
    return ps.includes("EXPEDICAO_FISCAL") || ps.includes("REGISTRAR_NFE") || ps.includes("EXPEDICAO_NFE");
  }

  async function obra(id){
    if(!id) return null;
    const {data,error}=await db().from("obras").select("id,empresa_id,codigo_obra,nome").eq("id",id).maybeSingle();
    if(error) throw error; return data||null;
  }
  async function empresa(id){
    if(!id) return null;
    const {data,error}=await db().from("empresas").select("id,nome,codigo_empresa,cnpj,endereco,cidade,estado,cep,telefone").eq("id",id).maybeSingle();
    if(error) throw error; return data||null;
  }
  async function consultarPartesRomaneio(tipo,id){
    // Exibe apenas as empresas que fazem parte deste documento, mediante autorização por RPC.
    // O Fiscal autorizado para uma das obras pode ler os dados do documento sem acesso global à outra obra.
    const {data,error}=await db().rpc('atlas_romaneio_partes',{p_tipo:tipo,p_id:id});
    if(error){
      console.warn('Dados cadastrais completos do romaneio indisponíveis:',error.message);
      return null; // mantém compatibilidade com o modo legado, sem abrir acesso indevido
    }
    return data||null;
  }
  // O endereço físico pertence à obra. Nunca usar a sede da empresa como fallback.
  async function enderecoOperacionalObra(id,parte){
    const doDocumento=parte?.endereco_operacional;
    if(doDocumento && typeof doDocumento==='object' && !Array.isArray(doDocumento)) return doDocumento;
    if(!Number.isSafeInteger(Number(id)) || Number(id)<=0) return null;
    try{
      const {data,error}=await db().from('obras').select('endereco_operacional').eq('id',Number(id)).maybeSingle();
      if(error){console.warn('Endereço operacional da obra indisponível:',error.message);return null;}
      const endereco=data?.endereco_operacional;
      return endereco && typeof endereco==='object' && !Array.isArray(endereco)?endereco:null;
    }catch(e){console.warn('Endereço operacional da obra indisponível:',e?.message||e);return null;}
  }
  async function enderecosDocumento(origemId,destinoId,partes){
    const [origem,destino]=await Promise.all([
      enderecoOperacionalObra(origemId,partes?.origem),
      enderecoOperacionalObra(destinoId,partes?.destino)
    ]);
    return {origem,destino};
  }
  function logradouroObra(e){
    return [[texto(e?.logradouro),texto(e?.numero)].filter(Boolean).join(', '),texto(e?.bairro),texto(e?.complemento),texto(e?.referencia)?'Ref.: '+texto(e.referencia):''].filter(Boolean).join(' · ');
  }
  function cepObra(e){return texto(e?.cep).replace(/^(\d{5})(\d{3})$/,'$1-$2');}
  function mesmoMunicipioOperacional(a,b){
    if(!texto(a?.municipio)||!texto(b?.municipio)||!texto(a?.uf)||!texto(b?.uf)) return null;
    return mesmoMunicipio({cidade:a.municipio,estado:a.uf},{cidade:b.municipio,estado:b.uf});
  }
  function enderecoObraCompleto(e){
    if(e===null || e===undefined)return 'Endereço da obra indisponível';
    return [logradouroObra(e),[texto(e.municipio),texto(e.uf)].filter(Boolean).join(' / '),cepObra(e)?'CEP '+cepObra(e):''].filter(Boolean).join(' · ')||'Endereço da obra não cadastrado';
  }
  function cnpjFormatado(v){
    const t=texto(v), dig=t.replace(/\D/g,'');
    return dig.length===14?dig.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,'$1.$2.$3/$4-$5'):t;
  }
  function enderecoParte(e){
    return [e?.endereco,[e?.cidade,e?.estado].filter(Boolean).join(' / '),e?.cep?'CEP '+e.cep:''].filter(Boolean).join(' · ')||'—';
  }
  async function pedido(id){
    const {data,error}=await db().from("pedidos_retirada").select("*").eq("id",id).single();
    if(error) throw error; return data;
  }
  async function itens(id){
    const {data,error}=await db().from("itens_retirada").select("*").eq("pedido_id",id);
    if(error) throw error;
    return (data||[]).filter(i=>!["RECUSADO","CANCELADO"].includes(upper(i.status)) && num(i.quantidade_separada||i.quantidade||1)>0);
  }
  async function estoque(ids){
    if(!ids.length) return [];
    const {data,error}=await db().from("estoque_produtos").select("*").in("id",ids);
    if(error) throw error; return data||[];
  }
  async function patrimonios(ids){
    if(!ids.length) return [];
    const {data,error}=await db().from("patrimonio").select("*").in("id",ids);
    if(error) throw error; return data||[];
  }
  async function produtoPorCodigo(codigos){
    const lista=[...new Set(codigos.map(texto).filter(Boolean))];
    if(!lista.length) return [];
    const resultados=[];
    for(const campo of ["codigo_produto","codigo_barras"]){
      const {data,error}=await db().from("produtos").select("id,codigo_produto,codigo_barras,descricao,ncm,unidade,valor_referencia").in(campo,lista);
      if(!error && data) resultados.push(...data);
    }
    return [...new Map(resultados.map(p=>[String(p.id),p])).values()];
  }
  async function notasEntrada(produtoIds){
    const ids=[...new Set(produtoIds.map(Number).filter(Boolean))];
    if(!ids.length) return new Map();
    const {data:ei,error}=await db().from("entrada_itens").select("produto_id,entrada_id").in("produto_id",ids);
    if(error || !ei?.length) return new Map();
    const entradaIds=[...new Set(ei.map(x=>Number(x.entrada_id)).filter(Boolean))];
    const {data:ens,error:e2}=await db().from("entradas").select("id,numero_nf,data_entrada").in("id",entradaIds).order("data_entrada",{ascending:false});
    if(e2) return new Map();
    const porEntrada=new Map((ens||[]).map(e=>[Number(e.id),e]));
    const mapa=new Map();
    for(const rel of ei){
      const e=porEntrada.get(Number(rel.entrada_id));
      if(!e) continue;
      const atual=mapa.get(Number(rel.produto_id));
      if(!atual || new Date(e.data_entrada||0)>new Date(atual.data_entrada||0)) mapa.set(Number(rel.produto_id),e);
    }
    return mapa;
  }

  function fmtObra(o){ if(!o) return "—"; return [o.codigo_obra,o.nome].filter(Boolean).join(" - "); }
  function enderecoEmpresa(e){ return [e?.endereco,e?.cidade,e?.estado,e?.cep].filter(Boolean).join(" • ")||"—"; }

  async function montar(pedidoId){
    const p=await pedido(pedidoId);
    const [lista,orig,dest]=await Promise.all([itens(pedidoId),obra(p.obra_origem_id),obra(p.obra_destino_id||p.obra_id)]);
    const [empOrig,empDest]=await Promise.all([empresa(orig?.empresa_id),empresa(dest?.empresa_id)]);
    const enderecos=await enderecosDocumento(p.obra_origem_id,p.obra_destino_id||p.obra_id,await consultarPartesRomaneio('PED',pedidoId));
    const estIds=[...new Set(lista.map(i=>Number(i.produto_id)).filter(Boolean))];
    const patIds=[...new Set(lista.map(i=>Number(i.patrimonio_id)).filter(Boolean))];
    const [ests,pats]=await Promise.all([estoque(estIds),patrimonios(patIds)]);
    const estMap=new Map(ests.map(x=>[Number(x.id),x]));
    const patMap=new Map(pats.map(x=>[Number(x.id),x]));
    const cadProdutos=await produtoPorCodigo(ests.map(x=>x.codigo));
    const produtoCodigo=new Map();
    cadProdutos.forEach(x=>{ if(x.codigo_produto) produtoCodigo.set(upper(x.codigo_produto),x); if(x.codigo_barras) produtoCodigo.set(upper(x.codigo_barras),x); });
    const notas=await notasEntrada(cadProdutos.map(x=>x.id));

    const linhas=[];
    for(const i of lista){
      const qtd=Math.max(0,num(i.quantidade_separada||i.quantidade||1));
      if(i.patrimonio_id){
        const pat=patMap.get(Number(i.patrimonio_id))||{};
        const valor=num(pat.valor_bem||pat.valor_aquisicao);
        linhas.push({
          pedido_item_id:Number(i.id)||null, produto_id:Number(i.produto_id)||null, patrimonio_id:Number(i.patrimonio_id)||null, tipo_item:"PATRIMONIO",
          chave:"PAT:"+(pat.codigo_insumo||pat.ncm||pat.nome_bem||i.patrimonio_nome||i.patrimonio_id),
          codigo:pat.codigo_insumo||i.patrimonio_codigo||("PAT-"+i.patrimonio_id),
          custo_direto:"—", descricao:pat.nome_bem||pat.descricao||i.patrimonio_nome||"Patrimônio",
          qtd, ncm:pat.ncm||"", un:"UN", valor_bdr:valor, valor_romaneio:Math.round((valor*0.70+Number.EPSILON)*100)/100,
          nf_entrada:pat.numero_nfe||"", patrimonio:i.patrimonio_codigo||pat.codigo_bem||pat.codigo_qr||String(i.patrimonio_id)
        });
      }else{
        const est=estMap.get(Number(i.produto_id))||{};
        const cad=produtoCodigo.get(upper(est.codigo))||{};
        const valor=num(cad.valor_referencia||est.valor_unitario);
        const nf=notas.get(Number(cad.id));
        linhas.push({
          pedido_item_id:Number(i.id)||null, produto_id:Number(i.produto_id)||null, patrimonio_id:null, tipo_item:"ESTOQUE",
          chave:"EST:"+(cad.id||est.codigo||i.produto_id), codigo:est.codigo||cad.codigo_produto||String(i.produto_id||""),
          custo_direto:"—", descricao:est.descricao||cad.descricao||i.patrimonio_nome||"Material",
          qtd, ncm:cad.ncm||"", un:cad.unidade||est.unidade||"UN", valor_bdr:valor, valor_romaneio:Math.round((valor*0.70+Number.EPSILON)*100)/100,
          nf_entrada:nf?.numero_nf||"", patrimonio:null
        });
      }
    }

    const agrupadas=new Map();
    for(const l of linhas){
      const k=[l.chave,l.codigo,l.ncm,l.un,l.valor_bdr,l.valor_romaneio,l.nf_entrada].join("|");
      if(!agrupadas.has(k)) agrupadas.set(k,{...l,patrimonios:[],qtd:0});
      const a=agrupadas.get(k); a.qtd+=l.qtd; if(l.patrimonio) a.patrimonios.push(l.patrimonio);
    }
    const composicao=[...agrupadas.values()].map(l=>({...l,total:l.qtd*l.valor_romaneio}));
    const percentual=Number(p.percentual_valor_romaneio||70)===100?100:70;
    composicao.forEach(l=>{ l.total=l.qtd*(percentual===100?l.valor_bdr:l.valor_romaneio); });
    return {pedido:p,origem:orig,destino:dest,empresaOrigem:empOrig,empresaDestino:empDest,enderecoOrigem:enderecos.origem,enderecoDestino:enderecos.destino,linhas:composicao,itensSnapshot:linhas,percentual,total:composicao.reduce((s,l)=>s+l.total,0)};
  }

  function tipoMovimentacao(r){
    const igual=mesmoMunicipioOperacional(r?.enderecoOrigem,r?.enderecoDestino);
    return igual===true?"MESMO_MUNICIPIO":igual===false?"INTERMUNICIPAL":"A_CONFERIR";
  }

  function statusSnapshot(p){
    const st=upper(p?.status);
    if(st==="RECEBIDO") return "RECEBIDO";
    if(st==="EM_TRANSITO") return "EM_TRANSITO";
    if(st==="CANCELADO" || st==="RECUSADO") return "CANCELADO";
    if(p?.exige_nfe===true && upper(p?.status_fiscal)!=="NFE_EMITIDA") return "AGUARDANDO_NFE";
    if(upper(p?.status_fiscal)==="NFE_EMITIDA") return "LIBERADO";
    return "ABERTO";
  }

  function idSolicitante(p){
    return Number(p?.solicitante_id||p?.usuario_criacao_id||p?.usuario_id)||null;
  }

  async function buscarSnapshot(pedidoId){
    const {data,error}=await db().from("romaneios").select("*").eq("pedido_id",pedidoId).maybeSingle();
    if(error) throw error;
    return data||null;
  }

  async function sincronizarCabecalhoSnapshot(r, existente){
    const p=r.pedido, u=usuarioAtual();
    const payload={
      empresa_id:Number(p.empresa_id||r.origem?.empresa_id)||null,
      obra_origem_id:Number(p.obra_origem_id)||null,
      obra_destino_id:Number(p.obra_destino_id||p.obra_id)||null,
      origem_empresa:texto(r.empresaOrigem?.nome)||null, origem_obra:fmtObra(r.origem), origem_cnpj:texto(r.empresaOrigem?.cnpj)||null,
      origem_endereco:logradouroObra(r.enderecoOrigem)||"—", origem_cidade:texto(r.enderecoOrigem?.municipio)||null, origem_estado:texto(r.enderecoOrigem?.uf)||null,
      destino_empresa:texto(r.empresaDestino?.nome)||null, destino_obra:fmtObra(r.destino), destino_cnpj:texto(r.empresaDestino?.cnpj)||null,
      destino_endereco:logradouroObra(r.enderecoDestino)||"—", destino_cidade:texto(r.enderecoDestino?.municipio)||null, destino_estado:texto(r.enderecoDestino?.uf)||null,
      transportadora:texto(p.transportadora)||null, placa:texto(p.veiculo_placa)||null, motorista:texto(p.motorista_nome)||null,
      solicitante_id:idSolicitante(p), solicitante_nome:texto(p.solicitante||p.usuario_criacao)||null,
      tipo_movimentacao:tipoMovimentacao(r), exige_nfe:p.exige_nfe===true, numero_nfe:texto(p.numero_nfe)||null, serie_nfe:texto(p.serie_nfe)||null, chave_nfe:texto(p.chave_nfe)||null,
      pedido_codigo:texto(p.codigo)||(`PED-${p.id}`), data_movimentacao:p.data_finalizacao_separacao||p.data_criacao||p.criado_em||existente?.data_movimentacao||new Date().toISOString(),
      percentual_valor:Number(p.percentual_valor_romaneio||existente?.percentual_valor||70)===100?100:70,
      valor_total:Math.round((r.linhas.reduce((s,l)=>s+l.qtd*((Number(p.percentual_valor_romaneio||existente?.percentual_valor||70)===100)?l.valor_bdr:l.valor_romaneio),0)+Number.EPSILON)*100)/100,
      status:statusSnapshot(p), updated_at:new Date().toISOString()
    };
    // Consulta sem acesso não deve apagar o endereço já gravado no snapshot.
    for(const [lado,endereco] of [['origem',r.enderecoOrigem],['destino',r.enderecoDestino]]){
      if(endereco==null){delete payload[lado+'_endereco'];delete payload[lado+'_cidade'];delete payload[lado+'_estado'];}
    }
    // Depois de fechado, o documento histórico não é reescrito.
    if(existente?.fechado_em) return existente;
    const {data,error}=await db().from("romaneios").update(payload).eq("id",existente.id).select("*").single();
    if(error) throw error;
    return data;
  }

  async function garantirSnapshot(r){
    let existente=await buscarSnapshot(r.pedido.id);
    if(existente) return sincronizarCabecalhoSnapshot(r,existente);

    const p=r.pedido, u=usuarioAtual();
    const criadoEm=p.data_finalizacao_separacao||new Date().toISOString();
    const cabecalho={
      numero_romaneio:Number(p.id), pedido_id:Number(p.id), empresa_id:Number(p.empresa_id||r.origem?.empresa_id)||null,
      obra_origem_id:Number(p.obra_origem_id)||null, obra_destino_id:Number(p.obra_destino_id||p.obra_id)||null,
      origem_empresa:texto(r.empresaOrigem?.nome)||null, origem_obra:fmtObra(r.origem), origem_cnpj:texto(r.empresaOrigem?.cnpj)||null, origem_endereco:logradouroObra(r.enderecoOrigem)||"—", origem_cidade:texto(r.enderecoOrigem?.municipio)||null, origem_estado:texto(r.enderecoOrigem?.uf)||null,
      destino_empresa:texto(r.empresaDestino?.nome)||null, destino_obra:fmtObra(r.destino), destino_cnpj:texto(r.empresaDestino?.cnpj)||null, destino_endereco:logradouroObra(r.enderecoDestino)||"—", destino_cidade:texto(r.enderecoDestino?.municipio)||null, destino_estado:texto(r.enderecoDestino?.uf)||null,
      transportadora:texto(p.transportadora)||null, placa:texto(p.veiculo_placa)||null, motorista:texto(p.motorista_nome)||null,
      solicitante_id:idSolicitante(p), solicitante_nome:texto(p.solicitante||p.usuario_criacao)||null, tipo_movimentacao:tipoMovimentacao(r), exige_nfe:p.exige_nfe===true,
      numero_nfe:texto(p.numero_nfe)||null, serie_nfe:texto(p.serie_nfe)||null, chave_nfe:texto(p.chave_nfe)||null,
      pedido_codigo:texto(p.codigo)||(`PED-${p.id}`), data_movimentacao:p.data_finalizacao_separacao||p.data_criacao||p.criado_em||criadoEm,
      percentual_valor:Number(p.percentual_valor_romaneio||70)===100?100:70,
      valor_total:Math.round((r.total+Number.EPSILON)*100)/100, status:statusSnapshot(p),
      criado_por_id:Number(u?.id)||null, criado_por_nome:texto(u?.nome||u?.usuario)||null, criado_em:criadoEm, updated_at:new Date().toISOString()
    };
    const {data:rom,error}=await db().from("romaneios").insert(cabecalho).select("*").single();
    if(error) throw error;

    const itensSnap=(r.itensSnapshot||[]).map(l=>({
      romaneio_id:rom.id, pedido_item_id:l.pedido_item_id, produto_id:l.produto_id, patrimonio_id:l.patrimonio_id,
      codigo:texto(l.codigo)||null, descricao:texto(l.descricao)||"Item", quantidade:num(l.qtd)||1, unidade:texto(l.un)||null, ncm:texto(l.ncm)||null,
      custo_direto:texto(l.custo_direto)==="—"?null:(texto(l.custo_direto)||null), valor_bdr:num(l.valor_bdr), percentual_romaneio:70, valor_romaneio:num(l.valor_romaneio),
      valor_total_revisado:Math.round((num(l.qtd)*num(l.valor_romaneio)+Number.EPSILON)*100)/100, numero_nfe_entrada:texto(l.nf_entrada)||null,
      codigo_patrimonio:l.tipo_item==="PATRIMONIO"?(texto(l.patrimonio)||null):null, tipo_item:l.tipo_item
    }));
    if(itensSnap.length){
      const {error:erroItens}=await db().from("romaneio_itens").insert(itensSnap);
      if(erroItens){ await db().from("romaneios").delete().eq("id",rom.id); throw erroItens; }
    }
    return rom;
  }

  async function carregarDoSnapshot(snapshot){
    const {data:itensSalvos,error}=await db().from("romaneio_itens").select("*").eq("romaneio_id",snapshot.id).order("id",{ascending:true});
    if(error) throw error;
    const percentual=Number(snapshot.percentual_valor)===100?100:70;
    const linhas=(itensSalvos||[]).map(i=>({
      pedido_item_id:i.pedido_item_id, produto_id:i.produto_id, patrimonio_id:i.patrimonio_id, tipo_item:i.tipo_item,
      codigo:i.codigo||"", custo_direto:i.custo_direto||"—", descricao:i.descricao||"Item", qtd:num(i.quantidade), ncm:i.ncm||"",
      item_id:Number(i.id), un:i.unidade||"UN", valor_bdr:num(i.valor_bdr), valor_romaneio:num(i.valor_romaneio), nf_entrada:i.numero_nfe_entrada||"",
      patrimonio:i.codigo_patrimonio||null, patrimonios:i.codigo_patrimonio?[i.codigo_patrimonio]:[]
    }));
    linhas.forEach(l=>{ l.total=l.qtd*(percentual===100?l.valor_bdr:l.valor_romaneio); });
    const p={
      id:Number(snapshot.pedido_id), codigo:snapshot.pedido_codigo||(`PED-${snapshot.pedido_id}`),
      data_finalizacao_separacao:snapshot.data_movimentacao||snapshot.criado_em, veiculo_placa:snapshot.placa, motorista_nome:snapshot.motorista, transportadora:snapshot.transportadora,
      numero_nfe:snapshot.numero_nfe, serie_nfe:snapshot.serie_nfe, chave_nfe:snapshot.chave_nfe, exige_nfe:snapshot.exige_nfe===true,
      status_fiscal:snapshot.status==="AGUARDANDO_NFE"?"AGUARDANDO_NFE":snapshot.numero_nfe?"NFE_EMITIDA":"",
      solicitante:snapshot.solicitante_nome, solicitante_id:snapshot.solicitante_id, obra_origem_id:snapshot.obra_origem_id, obra_destino_id:snapshot.obra_destino_id, empresa_id:snapshot.empresa_id,
      percentual_valor_romaneio:percentual, valor_total_romaneio:num(snapshot.valor_total)
    };
    const origem={id:snapshot.obra_origem_id,nome:snapshot.origem_obra,codigo_obra:""};
    const destino={id:snapshot.obra_destino_id,nome:snapshot.destino_obra,codigo_obra:""};
    const empresaOrigem={nome:snapshot.origem_empresa,cnpj:snapshot.origem_cnpj,endereco:snapshot.origem_endereco,cidade:snapshot.origem_cidade,estado:snapshot.origem_estado};
    const empresaDestino={nome:snapshot.destino_empresa,cnpj:snapshot.destino_cnpj,endereco:snapshot.destino_endereco,cidade:snapshot.destino_cidade,estado:snapshot.destino_estado};
    return {pedido:p,origem,destino,empresaOrigem,empresaDestino,linhas,percentual,total:linhas.reduce((s,l)=>s+l.total,0),snapshot,fonte:"SNAPSHOT"};
  }

  async function obterRomaneio(pedidoId){
    let snapshot=await buscarSnapshot(pedidoId);
    if(snapshot){
      // Migração única dos ROMs criados antes dos campos documentais novos.
      if(!snapshot.pedido_codigo || !snapshot.data_movimentacao || snapshot.percentual_valor==null || snapshot.valor_total==null){
        const atual=await montar(pedidoId);
        snapshot=await sincronizarCabecalhoSnapshot(atual,snapshot);
      }
      return carregarDoSnapshot(snapshot);
    }
    const atual=await montar(pedidoId);
    snapshot=await garantirSnapshot(atual);
    return carregarDoSnapshot(snapshot);
  }

  // Fonte única do layout do documento: usada na tela e no iframe de impressão.
  function estilosDocumento(){
    return `
      .atlas-doc-printable{--doc-red:#a10826;--doc-ink:#142238;--doc-line:#d8dce2;--doc-gray:#f1f3f5;box-sizing:border-box;width:100%;max-width:1060px;margin:0 auto;background:#fff;padding:26px 28px;color:var(--doc-ink);font:12px/1.35 Arial,Helvetica,sans-serif;box-shadow:0 9px 30px #10223812}
      .atlas-doc-printable *{box-sizing:border-box}
      .atlas-doc-brandbar{display:flex;position:relative;align-items:center;justify-content:space-between;gap:18px;border-bottom:2px solid var(--doc-red);padding:4px 0 15px;margin-bottom:16px;break-inside:avoid}
      .atlas-doc-brandbar::before{content:"";position:absolute;left:0;top:0;width:42px;height:42px;background:var(--doc-red);clip-path:polygon(0 0,100% 0,0 100%);transform:translate(-12px,-10px);print-color-adjust:exact;-webkit-print-color-adjust:exact}
      .atlas-doc-mark{color:var(--doc-ink);min-width:0;padding-left:34px}.atlas-doc-mark strong{display:block;font-family:Arial,Helvetica,sans-serif;font-size:48px;font-weight:800;letter-spacing:-.8px;line-height:1}.atlas-doc-mark small{display:block;font-size:11px;font-weight:600;letter-spacing:2px;margin-top:4px;line-height:1.2}
      .atlas-doc-name{border-left:1px solid var(--doc-red);padding-left:17px;text-align:left;line-height:1.12;max-width:60%}.atlas-doc-name>b,.atlas-doc-name>strong{display:block;font-size:22px;font-weight:900}.atlas-doc-name>strong{color:var(--doc-red)}
      .atlas-doc-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0 0 12px;break-inside:avoid}
      .atlas-doc-stats>div{display:flex;align-items:center;gap:10px;background:var(--doc-gray);border:1px solid var(--doc-line);border-radius:8px;padding:10px 12px;min-width:0}.atlas-doc-stats small,.atlas-doc-transport small,.atlas-doc-responsavel small{display:block;font-size:10px;color:#516073;margin-bottom:2px}.atlas-doc-stats b{display:block;font-size:14px;overflow-wrap:anywhere}
      .atlas-doc-pict{width:24px;height:24px;flex:none;color:var(--doc-red);display:inline-block;vertical-align:middle}
      .atlas-doc-partes{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,.78fr);gap:0;border-top:1px solid var(--doc-line);border-bottom:1px solid var(--doc-line);margin:0 0 12px;padding:12px 0;break-inside:avoid}
      .atlas-doc-partes section{min-width:0;padding:0 11px}.atlas-doc-partes section+section{border-left:1px solid var(--doc-line)}.atlas-doc-partes h3{display:flex;align-items:center;gap:6px;color:#475569;font-size:11px;font-weight:600;margin:0 0 5px;padding:0;background:transparent}.atlas-doc-partes .atlas-doc-pict{width:19px;height:19px}
      .atlas-doc-partes .atlas-doc-obra{display:block;color:var(--doc-ink);font-size:13px;font-weight:900;line-height:1.24;overflow-wrap:anywhere;margin:0 0 5px}.atlas-doc-partes p{font-size:10px;margin:2px 0;line-height:1.35;overflow-wrap:anywhere}.atlas-doc-partes .atlas-doc-responsavel b{display:block;font-size:12px;font-weight:800;overflow-wrap:anywhere}.atlas-doc-responsavel .atlas-doc-email{display:block;font-size:10px;font-weight:400;margin-top:3px;color:#475569;overflow-wrap:anywhere}
      .atlas-doc-transport{display:grid;grid-template-columns:1.25fr .8fr 1.15fr 1.25fr;gap:0;background:var(--doc-gray);border-radius:7px;margin:0 0 14px;padding:8px 0;break-inside:avoid}.atlas-doc-transport>div{min-width:0;padding:0 10px}.atlas-doc-transport>div+div{border-left:1px solid var(--doc-line)}.atlas-doc-transport b{display:block;font-size:11px;overflow-wrap:anywhere}
      .atlas-doc-table-wrap{overflow:auto}.atlas-doc-table{width:100%;table-layout:fixed;border-collapse:collapse;font-size:11px;line-height:1.25}.atlas-doc-table th{background:var(--doc-red)!important;color:white!important;font-size:10px;text-align:left;padding:8px 5px;print-color-adjust:exact;-webkit-print-color-adjust:exact}.atlas-doc-table td{border:0;border-bottom:1px solid #e4e6ea;padding:7px 5px;vertical-align:top;overflow-wrap:anywhere;color:var(--doc-ink)}.atlas-doc-table tbody tr:nth-child(even) td{background:#eef0f3!important;print-color-adjust:exact;-webkit-print-color-adjust:exact}
      .atlas-doc-table th:nth-child(1){width:3%;text-align:center}.atlas-doc-table th:nth-child(2){width:14%}.atlas-doc-table th:nth-child(3){width:37%}.atlas-doc-table th:nth-child(4){width:10%;text-align:center}.atlas-doc-table th:nth-child(5){width:5%;text-align:center}.atlas-doc-table th:nth-child(6){width:12%;text-align:right}.atlas-doc-table th:nth-child(7){width:6%;text-align:center}.atlas-doc-table th:nth-child(8){width:13%;text-align:right}
      .atlas-doc-table td small{display:block;line-height:1.3;color:#4b5563;font-size:10px;margin-top:2px;overflow-wrap:anywhere}.atlas-doc-code{font-weight:800;white-space:nowrap;overflow-wrap:normal!important}.atlas-doc-price{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.atlas-doc-td-num,.atlas-doc-fiscal-col{text-align:center}.atlas-doc-ncm{white-space:nowrap;text-align:center;font-variant-numeric:tabular-nums}.atlas-doc-ncm-pendente{white-space:normal;color:#a05d09;font-size:.92em}.atlas-doc-print-only{display:none}
      .atlas-doc-totais{margin:12px 0 16px;padding:12px 14px;background:var(--doc-gray);border:1px solid var(--doc-line);border-radius:7px;break-inside:avoid;position:relative;overflow:hidden}.atlas-doc-totais::after{content:"";position:absolute;right:0;top:0;bottom:0;width:14px;background:var(--doc-red);clip-path:polygon(100% 0,100% 100%,0 100%,65% 0)}.atlas-doc-totais-fiscais{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-right:10px}.atlas-doc-totais-fiscais span{font-size:10px;color:#475569}.atlas-doc-totais-fiscais span>b{display:block;font-size:13px;color:var(--doc-ink);margin-top:3px}.atlas-doc-totais-fiscais .atlas-doc-total-destaque>b{font-size:21px;color:var(--doc-red)}.atlas-doc-totais-fiscais .atlas-doc-quantidade>b{font-size:21px}.atlas-doc-fiscal-situacao,.atlas-doc-fiscal-auditoria{display:block;text-align:right;font-size:9px;color:#586475;margin:5px 10px 0 0}
      .atlas-doc-print-signatures{margin-top:14px;padding:10px 0 9px;border-top:1px solid var(--doc-line);border-bottom:2px solid var(--doc-red);break-inside:avoid}.atlas-doc-print-signatures>h3{font-size:13px;margin:0 0 9px}.atlas-doc-print-sign-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 108px;gap:10px;align-items:stretch}.atlas-doc-print-sign{min-width:0;padding:0 10px 6px;text-align:center;break-inside:avoid}.atlas-doc-print-sign+.atlas-doc-print-sign{border-left:1px solid var(--doc-line)}.atlas-doc-print-sign-title{color:var(--doc-ink);font-size:12px;font-weight:800;text-align:left;margin-bottom:5px}.atlas-doc-print-sign-image{height:48px;display:flex;align-items:center;justify-content:center;position:relative;isolation:isolate}.atlas-doc-print-sign-image img{max-width:100%;max-height:48px;mix-blend-mode:multiply}.atlas-doc-print-sign-image span{font-size:10px;color:#6b7280;font-style:italic}.atlas-doc-print-sign-line{border-top:1px solid #87909a;margin:0 12px 5px}.atlas-doc-print-sign b,.atlas-doc-print-sign small{display:block;margin:3px 0;background:transparent!important;box-shadow:none!important;min-width:0!important;width:auto!important;min-height:0!important;padding:0!important;overflow-wrap:anywhere}.atlas-doc-print-sign small{color:#576273;font-size:10px}
      .atlas-doc-qr-place{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:3px;min-width:0;border-left:1px solid var(--doc-line);padding:3px 6px;break-inside:avoid;text-align:center}.atlas-doc-qr-place img{width:72px;height:72px;flex:none;object-fit:contain;image-rendering:pixelated}.atlas-doc-qr-place small{display:block;font-size:10px;color:#475569;line-height:1.35;overflow-wrap:anywhere}
      @media screen and (max-width:760px){.atlas-doc-printable{padding:12px}.atlas-doc-brandbar::before{width:22px;height:22px;transform:translate(-5px,-4px)}.atlas-doc-mark{padding-left:17px}.atlas-doc-mark strong{font-size:31px}.atlas-doc-mark small{font-size:8px;letter-spacing:.8px}.atlas-doc-name{padding-left:8px}.atlas-doc-name>b,.atlas-doc-name>strong{font-size:15px}.atlas-doc-stats{gap:4px}.atlas-doc-stats>div{padding:7px 5px;gap:4px}.atlas-doc-stats .atlas-doc-pict{width:16px;height:16px}.atlas-doc-stats b{font-size:11px}.atlas-doc-partes{grid-template-columns:1fr 1fr}.atlas-doc-partes section{padding:0 7px}.atlas-doc-partes .atlas-doc-responsavel{grid-column:1/-1;border-left:0;border-top:1px solid var(--doc-line);margin-top:9px;padding-top:8px}.atlas-doc-transport{grid-template-columns:1fr 1fr;row-gap:8px}.atlas-doc-transport>div:nth-child(3){border-left:0}.atlas-doc-table{min-width:850px}.atlas-doc-print-sign-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:5px}.atlas-doc-print-sign{padding:0 4px 5px}.atlas-doc-qr-place{grid-column:1/-1;justify-self:end;border-left:0;padding:4px 0}}
      @media print{
        .atlas-doc-printable{width:100%;max-width:none;padding:0;margin:0;font-size:9px;box-shadow:none;print-color-adjust:exact;-webkit-print-color-adjust:exact}
        .atlas-doc-brandbar{padding:2px 0 9px;margin-bottom:9px}.atlas-doc-brandbar::before{transform:translate(0,-2px);width:32px;height:32px}.atlas-doc-mark{padding-left:35px}.atlas-doc-mark strong{font-size:38px}.atlas-doc-mark small{font-size:8px;letter-spacing:1.5px}.atlas-doc-name>b,.atlas-doc-name>strong{font-size:16px}.atlas-doc-name{padding-left:12px}
        .atlas-doc-stats{gap:7px;margin-bottom:8px}.atlas-doc-stats>div{padding:6px 8px;gap:7px}.atlas-doc-pict{width:18px;height:18px}.atlas-doc-stats small,.atlas-doc-transport small,.atlas-doc-responsavel small{font-size:8px}.atlas-doc-stats b{font-size:11px}
        .atlas-doc-partes{padding:8px 0;margin-bottom:8px}.atlas-doc-partes section{padding:0 7px}.atlas-doc-partes h3{font-size:9px;margin-bottom:3px}.atlas-doc-partes .atlas-doc-pict{width:14px;height:14px}.atlas-doc-partes .atlas-doc-obra,.atlas-doc-partes .atlas-doc-responsavel b{font-size:10px}.atlas-doc-responsavel .atlas-doc-email{font-size:8px}.atlas-doc-partes p{font-size:8px;margin:2px 0}
        .atlas-doc-transport{margin-bottom:9px;padding:6px 0}.atlas-doc-transport>div{padding:0 7px}.atlas-doc-transport b{font-size:9px}
        .atlas-doc-table-wrap{overflow:visible}.atlas-doc-table{min-width:0;font-size:8.6px}.atlas-doc-table th{font-size:8px;padding:5px 3px}.atlas-doc-table td{padding:4px 3px}.atlas-doc-table td small{font-size:7.6px;margin-top:2px}.atlas-doc-table thead{display:table-header-group}.atlas-doc-table tr{break-inside:avoid;page-break-inside:avoid}
        .atlas-doc-totais{padding:8px 10px;margin:9px 0 10px}.atlas-doc-totais-fiscais{gap:7px}.atlas-doc-totais-fiscais span{font-size:8px}.atlas-doc-totais-fiscais span>b{font-size:10px}.atlas-doc-totais-fiscais .atlas-doc-total-destaque>b,.atlas-doc-totais-fiscais .atlas-doc-quantidade>b{font-size:15px}.atlas-doc-fiscal-situacao,.atlas-doc-fiscal-auditoria{font-size:7px}
        .atlas-doc-print-signatures{margin-top:9px;padding-top:7px}.atlas-doc-print-signatures>h3{font-size:10px;margin-bottom:6px}.atlas-doc-print-sign-title{font-size:9px}.atlas-doc-print-sign-image{height:39px}.atlas-doc-print-sign-image img{max-height:39px}.atlas-doc-print-sign-image span,.atlas-doc-print-sign small{font-size:8px}.atlas-doc-print-sign-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr) 84px}.atlas-doc-qr-place{padding:2px 4px;gap:3px}.atlas-doc-qr-place img{width:72px;height:72px}.atlas-doc-qr-place small{font-size:8px}
        .atlas-doc-print-only{display:inline!important}.atlas-doc-only-screen,.atlas-doc-screen-sign{display:none!important}
      }
    `;
  }

  function estilos(){
    if(document.getElementById("bdrRomaneioCss")) return;
    const s=document.createElement("style"); s.id="bdrRomaneioCss"; s.textContent=`
      .bdr-rom, .bdr-rom *{user-select:text;-webkit-user-select:text}.bdr-rom button,.bdr-rom input,.bdr-rom label{user-select:none;-webkit-user-select:none}
      .bdr-rom-bg{position:fixed;inset:0;background:#eef3f8;z-index:2147483000;overflow:auto;padding:18px}.bdr-rom{max-width:860px;margin:auto;background:#fff;border-radius:18px;box-shadow:0 18px 50px #0f172a22;overflow:hidden;color:#102a4c}.bdr-rom-top{padding:24px 28px 16px;display:flex;gap:20px;align-items:center;justify-content:space-between;border-bottom:1px solid #dbe5ef}.bdr-rom-brand{font-size:34px;font-weight:1000;letter-spacing:.5px}.bdr-rom-title{text-align:center;flex:1}.bdr-rom-title h2{margin:0;font-size:25px}.bdr-rom-title small{color:#64748b;font-weight:800}.bdr-rom-status{background:#dcfce7;color:#15803d;padding:10px 14px;border-radius:10px;font-weight:900}.bdr-rom-status.aguardando-nfe{background:#a21caf;color:#fff}.bdr-rom-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding:14px 20px}.bdr-rom-kpi,.bdr-rom-card{border:1px solid #dce6f0;border-radius:12px;padding:14px;background:#fbfdff}.bdr-rom-kpi b{display:block;font-size:18px;margin-top:5px}.bdr-rom-partes{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:0 20px 14px}.bdr-rom-card h3{margin:0 0 10px}.bdr-rom-card p{margin:5px 0}.bdr-rom-table-wrap{padding:0 20px;overflow:auto}.bdr-rom-table{width:100%;border-collapse:collapse;min-width:0}.bdr-rom-table th{background:#123d70;color:#fff;padding:9px 6px;font-size:10px}.bdr-rom-table td{border:1px solid #dce6f0;padding:7px 5px;font-size:10px}.bdr-rom-table td.num{text-align:right}.bdr-rom-table td small{display:block;font-size:9px;font-weight:600;line-height:1.35;color:#64748b;margin-top:3px;overflow-wrap:anywhere}.bdr-rom-table td{overflow-wrap:anywhere}.bdr-rom-table td:nth-child(3){width:31%}.bdr-rom-table td:nth-child(2){width:19%}.bdr-rom-total{margin:14px 24px 0 auto;width:max-content;background:#eef6ff;border:1px solid #bfdbfe;border-radius:12px;padding:13px 18px;font-weight:1000;font-size:21px}.bdr-rom-alert{margin:14px 24px;background:#fff8e7;border:1px solid #fde3a7;padding:12px 14px;border-radius:10px;color:#8a5a00}.bdr-rom-actions{position:sticky;bottom:0;background:#fff;border-top:1px solid #dbe5ef;padding:14px 24px;display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}.bdr-rom-btn{border:0;border-radius:9px;padding:11px 16px;font-weight:900;cursor:pointer}.bdr-rom-btn.primary{background:#0b74de;color:#fff}.bdr-rom-btn.ok{background:#16a34a;color:#fff}.bdr-rom-btn.gray{background:#e8eef5;color:#17365d}.bdr-export{position:relative}.bdr-export-menu{display:none;position:absolute;bottom:48px;right:0;z-index:2147483647;background:#fff;border:1px solid #d7e1ec;border-radius:10px;box-shadow:0 12px 30px #0f172a25;overflow:hidden;min-width:190px}.bdr-export-menu.ativo{display:block}.bdr-export-menu button{display:block;width:100%;border:0;background:#fff!important;color:#17365d!important;padding:12px 14px;text-align:left;font-weight:800;cursor:pointer;opacity:1!important}.bdr-export-menu button:hover{background:#eef6ff!important;color:#0b4f93!important}.bdr-rom-valor{margin:14px 24px 0;padding:14px 16px;border:1px solid #dce6f0;border-radius:12px;background:#fbfdff;display:flex;align-items:center;gap:18px;flex-wrap:wrap}.bdr-rom-valor strong{margin-right:4px}.bdr-rom-opcao{display:flex;align-items:center;gap:7px;font-weight:800;cursor:pointer}.bdr-rom-opcao input{accent-color:#0b74de;width:17px;height:17px}@media(max-width:800px){.bdr-rom-bg{padding:0}.bdr-rom{border-radius:0;min-height:100vh}.bdr-rom-top{padding:16px;align-items:flex-start;flex-wrap:wrap}.bdr-rom-brand{font-size:27px}.bdr-rom-title{order:3;flex-basis:100%;text-align:left}.bdr-rom-grid{grid-template-columns:1fr 1fr;padding:12px}.bdr-rom-partes{grid-template-columns:1fr;padding:0 12px 12px}.bdr-rom-table-wrap{padding:0 12px}.bdr-rom-actions{padding:10px 12px;justify-content:stretch}.bdr-rom-btn{flex:1}.bdr-rom-total{margin-right:12px}.bdr-rom-alert{margin:12px}}@media print{body>*:not(.bdr-rom-bg){display:none!important}.bdr-rom-bg{position:static;padding:0;background:#fff}.bdr-rom{box-shadow:none}.bdr-rom-actions{display:none}.bdr-rom{max-width:none}.bdr-rom-table{min-width:0}.bdr-rom-alert{display:none}}

      .atlas-doc-status-note{margin:10px 0;padding:10px 12px;background:#edf7f0;color:#176534;border:1px solid #bce4c8;border-radius:10px;display:flex;gap:10px;align-items:center;font-size:12px;font-weight:750;line-height:1.4}
      .atlas-doc-status-note[data-estado=preparo]{background:#f0f6ff;color:#1e4d82;border-color:#bdd5ef}
      .atlas-doc-status-note[data-estado=fiscal],.atlas-doc-status-note[data-estado=erro]{background:#fff7ed;color:#9a3412;border-color:#fdba74}
      .atlas-doc-status-note span:nth-child(2){flex:1}
      .atlas-doc-status-note button{background:#fff;border:1px solid #fed7aa;color:#9a3412;font-weight:900;white-space:nowrap}
      @media(max-width:700px){.atlas-doc-status-note{flex-wrap:wrap}.atlas-doc-status-note button{width:100%}}
      /* Documento patrimonial A4 + painel de assinaturas, integrado à Expedição. */
      .atlas-doc-backdrop{background:#f2f6fb;z-index:2147483000;padding:14px 0 0!important;color:#102b50}
      .atlas-doc-shell{font-family:Arial,Helvetica,sans-serif;max-width:1480px;min-height:calc(100vh - 14px);margin:auto;background:#f8fbff;box-shadow:0 15px 70px #102b5016;border-radius:12px 12px 0 0}
      .atlas-doc-toolbar{padding:12px 24px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:#fff;border-bottom:1px solid #d9e4f0;border-radius:12px 12px 0 0}
      .atlas-doc-toolbar h1{font-size:18px;line-height:1.2;margin:0 0 3px;color:#a4161a;font-weight:750}.atlas-doc-toolbar small{display:block;font-size:11px;color:#60758f}
      .atlas-doc-toolbar-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.atlas-doc-button{border:1px solid #cfdeef;background:#fff;color:#123d70;padding:10px 15px;border-radius:9px;font-size:13px;font-weight:800;cursor:pointer}.atlas-doc-button:hover{background:#ebf4ff}.atlas-doc-button:disabled{opacity:.45;cursor:not-allowed}.atlas-doc-button.main{color:#fff;background:#104c91;border-color:#104c91}.atlas-doc-close{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;min-height:0;padding:0;border:1px solid #d8dee6;background:#fff;color:#24344e;border-radius:8px;font-size:15px;line-height:1;cursor:pointer;box-sizing:border-box}
      .atlas-doc-subtabs{display:flex;gap:10px;padding:15px 32px 0}.atlas-doc-subtabs button{border:1px solid #cbdff2;background:#eaf2fc;color:#284d7a;padding:11px 22px;font-weight:800;border-radius:10px 10px 0 0;cursor:pointer}.atlas-doc-subtabs button.active{background:#fff;border-bottom-color:#fff;color:#003f81}
      /* Abas com a mesma altura e alinhamento, sem alterar o layout de impressão. */
      .atlas-doc-subtabs{align-items:stretch;flex-wrap:nowrap;overflow-x:auto;row-gap:0;border-bottom:1px solid #cbdff2}
      .atlas-doc-subtabs button{display:inline-flex;flex:0 0 auto;align-items:center;justify-content:center;min-height:46px;line-height:1.25;white-space:nowrap;margin-bottom:-1px;box-sizing:border-box}
      .atlas-doc-subtabs button.active{position:relative;z-index:1}
      .atlas-doc-content{padding:12px 32px 36px}.atlas-doc-content section[hidden]{display:none!important}
      ${estilosDocumento()}
      /* O Romaneio A4 não usa .bdr-rom: liberar seleção para copiar campos na NF-e.
         Escopo apenas do documento, preservando botões e assinatura desenhada. */
      .atlas-doc-backdrop .atlas-doc-printable,.atlas-doc-backdrop .atlas-doc-printable *{-webkit-user-select:text!important;user-select:text!important}
      .atlas-doc-backdrop .atlas-doc-printable :is(button,input,label){-webkit-user-select:none!important;user-select:none!important}
      .atlas-doc-backdrop .atlas-doc-printable ::selection{background:#b5d8ff;color:#14345e}
      /* Valorização fiscal: painel operacional separado do A4 assinado. */
      .atlas-fiscal-painel{max-width:1060px;margin:0 auto 14px;background:#fff;border:1px solid #d4e1ef;border-radius:12px;padding:17px 19px;color:#173b64}
      .atlas-fiscal-topo{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}.atlas-fiscal-topo h3{margin:0 0 5px;font-size:17px}.atlas-fiscal-topo p,.atlas-fiscal-auditoria,.atlas-fiscal-alerta-note{font-size:11px;line-height:1.4;color:#62758c;margin:4px 0}.atlas-fiscal-situacao{font-size:11px;font-weight:800;background:#f0f6ff;color:#174a82;padding:7px 10px;border-radius:15px}.atlas-fiscal-lista{overflow-x:auto;margin:12px 0}.atlas-fiscal-todos{display:inline-flex;gap:8px;align-items:center;cursor:pointer;font-size:12px;font-weight:800;margin:0 0 12px}.atlas-fiscal-painel input[type=checkbox]{width:16px;height:16px;accent-color:#aa1e22}.atlas-fiscal-lista table{border-collapse:collapse;width:100%;font-size:12px;min-width:545px}.atlas-fiscal-lista th{background:#f3f7fc;color:#20486e;text-align:left;padding:9px 7px}.atlas-fiscal-lista td{border-bottom:1px solid #e3eaf1;padding:9px 7px;vertical-align:middle}.atlas-fiscal-lista small{display:block;margin-top:3px;color:#64748b;font-size:10px}.atlas-fiscal-check{display:flex;align-items:center;gap:6px;font-weight:800}.atlas-fiscal-rodape{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;border-top:1px solid #e1e9f1;padding-top:14px}.atlas-fiscal-totais{display:flex;align-items:center;gap:14px;flex-wrap:wrap;font-size:12px}.atlas-fiscal-totais span b{display:block;margin-top:4px}.atlas-fiscal-totais strong{display:block;font-size:17px;color:#9b1b20}.atlas-fiscal-alerta{border-color:#ffc6c6;background:#fff9f9}.atlas-fiscal-alerta-note{margin-top:9px}.atlas-doc-item-fiscal{display:block;margin-top:5px;font-size:9px;color:#12623a}.atlas-doc-resumo-fiscal{margin:13px 0 16px;border:1px solid #c8dcea;border-radius:8px;padding:12px 14px;break-inside:avoid}.atlas-doc-resumo-fiscal h3{margin:0 0 9px;font-size:13px}.atlas-doc-resumo-fiscal-valores{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12px}.atlas-doc-resumo-fiscal-valores b{display:block;margin-top:4px}.atlas-doc-resumo-fiscal>small{display:block;font-size:10px;color:#617890;margin-top:9px;line-height:1.35}

      .atlas-rp-fiscal{max-width:1060px;margin:0 auto 14px;padding:15px 18px;border:1px solid #dbe4ef;border-radius:12px;background:#fff;color:#173b64;box-sizing:border-box}
      .atlas-rp-fiscal-head{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
      .atlas-rp-fiscal-head h3{margin:0 0 4px;font-size:17px;color:#172a41}.atlas-rp-fiscal-head small,.atlas-rp-fiscal-card small,.atlas-rp-fiscal-arquivos small,.atlas-rp-fiscal-aprovado small,.atlas-rp-fiscal-saida small{display:block;color:#52667c;line-height:1.45;font-size:13px}
      .atlas-rp-fiscal-status{display:inline-flex!important;align-items:center!important;justify-content:center!important;box-sizing:border-box!important;visibility:visible!important;opacity:1!important;font-family:inherit!important;font-size:9px!important;font-weight:700!important;line-height:1.15!important;letter-spacing:0!important;text-transform:uppercase!important;min-height:20px!important;height:auto!important;padding:4px 9px!important;border:1px solid transparent!important;border-radius:999px!important;white-space:normal!important;text-align:center!important;box-shadow:none!important;color:#fff!important;background:#64748b!important;}
      .atlas-rp-fiscal-status[data-etapa="ESTOQUE"]{background:#15803d!important;}
      .atlas-rp-fiscal-status[data-etapa="EM_USO"]{background:#2563eb!important;}
      .atlas-rp-fiscal-status[data-etapa="ANALISE_FISCAL"]{background:#b45309!important;}
      .atlas-rp-fiscal-status[data-etapa="AGUARDANDO_NFE"]{background:#a21caf!important;}
      .atlas-rp-fiscal-status[data-etapa="AGUARDANDO_EXPEDICAO"]{background:#be185d!important;}
      .atlas-rp-fiscal-status[data-etapa="EM_TRANSITO"]{background:#c2410c!important;}
      .atlas-rp-fiscal-status[data-etapa="MANUTENCAO"]{background:#927000!important;}
      .atlas-rp-fiscal-status[data-etapa="BAIXADO"]{background:#dc2626!important;}
      .atlas-rp-fiscal-status[data-etapa="RESERVADO"]{background:#64748b!important;}
      .atlas-rp-fiscal-opcoes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:10px}
      .atlas-rp-fiscal-card{text-align:left;display:flex;flex-direction:column;gap:5px;background:#fff;border:1px solid #d3dee9;border-radius:11px;padding:13px 15px;color:#122438;cursor:pointer;min-height:112px}
      .atlas-rp-fiscal-card span{color:#15803d;font-size:22px;font-weight:800}.atlas-rp-fiscal-card b{font-size:15px}.atlas-rp-fiscal-card:hover,.atlas-rp-fiscal-card.ativo{border-color:#15803d;background:#f0fdf4}.atlas-rp-fiscal-card:disabled:not(.ativo){opacity:.6;cursor:wait}
      .atlas-rp-fiscal-arquivos{margin-top:10px;padding:12px;border:1px solid #dbe4ef;border-radius:9px;display:grid;gap:10px;overflow-wrap:anywhere}.atlas-rp-fiscal-arquivos p,.atlas-rp-fiscal-print p{margin:4px 0;font-size:13px}
      .atlas-rp-fiscal-arquivos label{display:grid;gap:4px;min-width:0}.atlas-rp-fiscal-arquivos input{display:block;max-width:100%;width:100%;font-size:16px;box-sizing:border-box}
      .atlas-rp-fiscal-dados{display:grid;grid-template-columns:1fr 1fr;gap:10px}.atlas-rp-fiscal-chave{grid-column:1/-1}.atlas-rp-fiscal-dados input{border:1px solid #cbd5e1;border-radius:6px;padding:8px;color:#172a41;background:#fff}
      .atlas-rp-fiscal-downloads,.atlas-rp-fiscal-saida{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.atlas-rp-fiscal-saida{justify-content:space-between;margin-top:12px;padding-top:10px;border-top:1px solid #dbe4ef}
      .atlas-rp-fiscal-aprovado{background:#effcf3;border:1px solid #bde9cc;color:#166534;border-radius:9px;padding:10px}.atlas-rp-fiscal-pendente{background:#fff7ed;color:#9a3412;border:1px solid #fed7aa;border-radius:8px;padding:10px}
      .atlas-rp-fiscal-print{border:1px solid #cbd5e1;border-radius:8px;margin:10px 0;padding:9px 12px;font-size:12px;overflow-wrap:anywhere;break-inside:avoid}
      @media(max-width:600px){.atlas-rp-fiscal{padding:12px}.atlas-rp-fiscal-downloads button,.atlas-rp-fiscal-saida button{width:100%}}
      /* Conferência fiscal integrada à própria tabela de patrimônios (sem painel duplicado). */
      .atlas-doc-fiscal-inline{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;padding:12px 14px;background:#f8fbff;border:1px solid #d1e1f2;border-radius:9px;margin:2px 0 10px;font-size:12px}
      .atlas-doc-fiscal-inline-text{display:flex;flex-direction:column;gap:4px;flex:1;min-width:210px}.atlas-doc-fiscal-inline-text>b{font-size:14px;color:#17487c}.atlas-doc-fiscal-inline-text small{font-size:11px;color:#637790}.atlas-doc-fiscal-inline-status{font-weight:800;color:#168153}.atlas-doc-fiscal-inline-status.pendente{color:#a05d09}
      .atlas-doc-fiscal-inline-actions{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.atlas-doc-fiscal-inline-actions label,.atlas-doc-fiscal-check{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-weight:800;cursor:pointer}
      .atlas-doc-fiscal-inline-actions input,.atlas-doc-fiscal-check input{width:16px;height:16px;accent-color:#b91c1c;cursor:pointer}.atlas-doc-fiscal-erro{background:#fff6f5;border-color:#f6c6c3;color:#8c2e28}.atlas-doc-fiscal-encerrado{justify-content:flex-start;align-items:center;gap:8px;padding:8px 11px;background:#f4f6f8;border-color:#dbe1e8;color:#475569;font-size:11px;line-height:1.35}.atlas-doc-fiscal-encerrado i{color:#64748b;font-size:12px;flex:none}.atlas-doc-fiscal-encerrado b{font-weight:750;color:#24344e}.atlas-doc-fiscal-encerrado .atlas-doc-fiscal-historico{color:#9a5b08}
      @media(max-width:760px){.atlas-doc-fiscal-inline-actions{width:100%;justify-content:flex-end}}
      /* Ações compactas seguindo a hierarquia visual de Relatórios. */
      .atlas-doc-menu{position:relative;display:inline-block;text-align:left;min-width:0}
      .atlas-doc-menu>summary{list-style:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;white-space:nowrap;box-sizing:border-box;border-radius:8px;font-family:inherit;font-weight:650;font-size:12px;line-height:1.2}
      .atlas-doc-menu>summary::-webkit-details-marker{display:none}
      .atlas-doc-toolbar-menu>summary{min-height:34px;padding:7px 12px;color:#fff;background:#24344e;border:1px solid #24344e}
      .atlas-doc-toolbar-menu>summary:hover{background:#1b293e}
      .atlas-doc-menu-list{position:absolute;right:0;top:calc(100% + 6px);z-index:30;min-width:220px;max-width:min(270px,86vw);padding:5px;background:#fff;border:1px solid #d8dee6;border-radius:10px;box-shadow:0 12px 28px #15233b26}
      .atlas-doc-menu:not([open])>.atlas-doc-menu-list{display:none}
      .atlas-doc-menu-list button{display:flex;align-items:center;gap:9px;width:100%;min-height:30px;padding:7px 9px;border:0;border-radius:6px;background:#fff;color:#24344e;font:600 11px/1.3 Arial,Helvetica,sans-serif;cursor:pointer;text-align:left;white-space:normal;box-sizing:border-box;box-shadow:none;transform:none}
      .atlas-doc-menu-list button:hover,.atlas-doc-menu-list button:focus-visible{background:#f8e9ea;color:#a4161a}
      .atlas-doc-menu-list button i{width:15px;text-align:center;flex:none;font-size:12px}
      .atlas-doc-toolbar-menu>.atlas-doc-menu-list{max-height:65vh;overflow-y:auto}.atlas-doc-menu-list hr{border:0;border-top:1px solid #e3e7ed;margin:3px 4px}
      /* O anexo fiscal tem sua própria área, fora do menu de ações do romaneio. */
      .atlas-rp-tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      .atlas-rp-trigger,.atlas-rp-dispatch{display:inline-flex;gap:7px;align-items:center;justify-content:center;min-height:34px;padding:7px 12px;border-radius:8px;border:1px solid #104c91;background:#104c91;color:white;font:700 12px/1.2 Arial,Helvetica,sans-serif;cursor:pointer;white-space:nowrap;box-sizing:border-box}
      .atlas-rp-trigger[data-state="attached"]{background:#edf8f0;color:#17643b;border-color:#b9dfc5}
      .atlas-rp-trigger[data-state="test"]{background:#fff7e5;color:#89520a;border-color:#eacb8c}
      .atlas-rp-dispatch{background:#be185d;border-color:#be185d}
      .atlas-rp-trigger:hover,.atlas-rp-dispatch:hover{filter:brightness(.95)}
      .atlas-rp-trigger:disabled,.atlas-rp-dispatch:disabled,.atlas-rp-panel button:disabled{opacity:.55;cursor:not-allowed}
      .atlas-rp-panel[hidden],.atlas-rp-panel [hidden]{display:none!important}
      .atlas-rp-panel{position:fixed;right:14px;top:var(--atlas-rp-top,80px);z-index:2147483100;width:min(390px,calc(100vw - 28px));max-height:calc(100dvh - var(--atlas-rp-top,80px) - 12px);display:flex;flex-direction:column;box-sizing:border-box;background:#fff;border:1px solid #d4dde8;border-radius:13px;box-shadow:0 16px 48px #15233b35;color:#24344e;text-align:left;font:13px/1.4 Arial,Helvetica,sans-serif;overflow:hidden}
      .atlas-rp-trigger.atlas-rp-trigger-analise{min-width:190px;justify-content:center;background:#fef3c7;border-color:#f3d48b;color:#92400e;font-size:12px}#atlasRPFiscalPainel{position:relative}.atlas-rp-compact .atlas-rp-panel-body{overflow-x:hidden}.atlas-rp-compact .atlas-rp-fiscal-card{min-width:0;width:100%;max-width:100%}.atlas-rp-panel.atlas-rp-compact{position:absolute;top:calc(100% + 3px);left:0;right:auto;width:100%;max-height:none;border-radius:8px;box-shadow:0 6px 20px #15233b25}.atlas-rp-compact .atlas-rp-panel-head{display:none}.atlas-rp-compact .atlas-rp-panel-body{padding:3px;gap:3px}.atlas-rp-compact .atlas-rp-fiscal-opcoes{display:grid;grid-template-columns:1fr;gap:2px}.atlas-rp-compact .atlas-rp-fiscal-card{min-height:32px;padding:7px 5px;border:0;border-radius:4px;display:flex;flex-direction:row;align-items:center;gap:7px;white-space:normal;font:700 12px/1.2 Arial,Helvetica,sans-serif}.atlas-rp-compact .atlas-rp-fiscal-card:first-child{background:#eff6ff;color:#1d4ed8}.atlas-rp-compact .atlas-rp-fiscal-card:nth-child(2){background:#ecfdf3;color:#15803d}.atlas-rp-compact .atlas-rp-fiscal-card b{font-size:inherit;color:inherit}.atlas-rp-compact .atlas-rp-fiscal-card small{display:none}
      .atlas-rp-panel-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:13px 15px;border-bottom:1px solid #e4eaf1;flex:none}
      .atlas-rp-panel-head h2{font-size:16px;line-height:1.2;margin:0;color:#172a41}.atlas-rp-panel-head small{font-size:11px;color:#64748b;margin-top:3px}
      .atlas-rp-panel-body{display:grid;gap:11px;padding:14px 15px;overflow:auto;min-height:0}
      .atlas-rp-panel button,.atlas-rp-panel input{font-family:inherit;box-sizing:border-box}
      .atlas-rp-panel .atlas-rp-primary,.atlas-rp-panel .atlas-rp-secondary{display:flex;align-items:center;justify-content:center;gap:7px;cursor:pointer;border-radius:8px;padding:10px;min-height:36px;font-size:12px;font-weight:700;white-space:normal}
      .atlas-rp-primary{background:#104c91;border:1px solid #104c91;color:#fff;width:100%}
      .atlas-rp-secondary{background:#fff;border:1px solid #d4dde8;color:#24344e;width:100%}.atlas-rp-secondary:hover{background:#f2f6fa}
      .atlas-rp-file{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 8px;align-items:center}
      .atlas-rp-file>strong{grid-column:1/-1;font-size:12px;color:#24344e}.atlas-rp-file strong small{display:inline!important;color:#64748b;font-weight:400}
      .atlas-rp-file-picker{position:relative;display:flex;align-items:center;gap:9px;padding:9px 10px;border:1px dashed #b8c9dc;border-radius:8px;background:#f6f9fc;min-width:0;cursor:pointer}
      .atlas-rp-file-picker:focus-within{outline:2px solid #104c91;outline-offset:2px}.atlas-rp-file-picker i{font-size:16px;color:#104c91;flex:none}
      .atlas-rp-file-picker span{flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.3;font-size:12px;font-weight:650}
      .atlas-rp-file-picker input{position:absolute;opacity:0;width:1px;height:1px;left:8px;bottom:8px}
      .atlas-rp-file-picker:has(input:disabled){opacity:.6;cursor:not-allowed}.atlas-rp-file-clear{border:1px solid #d4dde8;border-radius:7px;background:#fff;color:#a4161a;padding:8px 9px;cursor:pointer}
      .atlas-rp-file-preview,.atlas-rp-file-clear{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;padding:0;border:1px solid #d4dde8;border-radius:7px;background:#fff;cursor:pointer;font-size:13px}.atlas-rp-file-preview{color:#104c91}.atlas-rp-file-preview:hover{background:#edf4fc}.atlas-rp-file:has(.atlas-rp-file-preview:not([hidden])){grid-template-columns:minmax(0,1fr) auto auto}.atlas-rp-file-picker span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .atlas-rp-details{border:1px solid #e0e6ed;border-radius:8px;padding:8px 10px;min-width:0}
      .atlas-rp-details summary{font-weight:700;cursor:pointer;font-size:12px;color:#24344e}.atlas-rp-details summary small{display:inline!important;font-weight:400;color:#64748b}
      .atlas-rp-details .atlas-rp-fiscal-dados{margin-top:9px;gap:8px}
      .atlas-rp-details label{display:grid;gap:4px;font-size:11px;min-width:0}.atlas-rp-details input{width:100%;min-width:0;font-size:12px}
      .atlas-rp-panel-note{margin:0;color:#64748b;font-size:11px;line-height:1.4}
      .atlas-rp-feedback{margin:0;padding:9px 10px;border-radius:8px;color:#89520a;background:#fff7e5;border:1px solid #edcf97;font-size:12px;overflow-wrap:anywhere}
      .atlas-rp-feedback[data-kind="error"]{color:#9d2422;background:#fff1f0;border-color:#f2c3c0}
      .atlas-rp-feedback[data-kind="busy"]{color:#17487c;background:#edf5ff;border-color:#c3d8f2}
      .atlas-rp-feedback[data-kind="busy"]::before{content:"";display:inline-block;vertical-align:middle;width:11px;height:11px;margin-right:7px;border:2px solid #b6cce7;border-top-color:#104c91;border-radius:50%;animation:atlas-rp-spin .8s linear infinite}
      @keyframes atlas-rp-spin{to{transform:rotate(360deg)}}
      .atlas-rp-panel-footer{display:grid;gap:7px;padding:10px 15px 13px;border-top:1px solid #e4eaf1;flex:none;background:#fff}
      .atlas-rp-panel-footer .atlas-rp-secondary{border:0;min-height:28px;padding:5px;color:#64748b}
      .atlas-rp-panel-disclaimer{background:#fff7e5;border-radius:7px;padding:8px;color:#89520a;font-size:12px}
      .atlas-rp-panel-doc{display:flex;align-items:center;gap:9px;border:1px solid #e0e6ed;padding:10px;border-radius:8px;overflow-wrap:anywhere}.atlas-rp-panel-doc i{color:#104c91;font-size:20px}
      .atlas-rp-panel-doc b,.atlas-rp-panel-doc small{display:block}
      .atlas-rp-fiscal-status{white-space:nowrap!important}
      .atlas-doc-fiscal-inline{padding:7px 10px;gap:7px}
      .atlas-doc-fiscal-inline-text{gap:2px}.atlas-doc-fiscal-inline-status.pendente{color:#a05d09}
      @media(max-width:760px){.atlas-doc-toolbar-actions{flex-wrap:wrap!important}.atlas-rp-tools{gap:6px}.atlas-rp-trigger,.atlas-rp-dispatch{padding:7px 9px}.atlas-rp-panel{right:8px;width:min(390px,calc(100vw - 16px))}}
      @media(max-height:360px){.atlas-rp-panel{top:8px;max-height:calc(100dvh - 16px)}}
      @media print{.atlas-rp-tools,.atlas-rp-panel{display:none!important}}
      .atlas-doc-sign-choice>summary,.atlas-doc-print-sign-image>button.atlas-doc-screen-sign{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:28px;padding:5px 9px;border:1px solid #d8dee6;border-radius:6px;background:#fff;color:#24344e;font:650 11px/1.2 Arial,Helvetica,sans-serif;box-sizing:border-box;cursor:pointer;box-shadow:none;transform:none;white-space:normal}
      .atlas-doc-sign-choice>summary:hover,.atlas-doc-print-sign-image>button.atlas-doc-screen-sign:hover{background:#f8e9ea;color:#a4161a}
      .atlas-doc-sign-choice .atlas-doc-menu-list{top:auto;bottom:calc(100% + 5px);right:auto;left:0;min-width:174px;max-width:min(220px,80vw)}
      .atlas-doc-menu>summary:focus-visible,.atlas-doc-close:focus-visible,.atlas-doc-print-sign-image>button.atlas-doc-screen-sign:focus-visible{outline:2px solid #a4161a;outline-offset:2px}
      .atlas-doc-screen-sign+.atlas-doc-print-sign-pending{display:none!important}
      .atlas-doc-sign-context{font:400 11px/1.4 Arial,Helvetica,sans-serif;color:#64748b;margin:4px 0 0;text-align:left}
      .atlas-doc-sign-context button{font:600 11px/1.3 Arial,Helvetica,sans-serif;border:0;background:transparent;color:#a4161a;padding:3px 5px;cursor:pointer}
      @media print{.atlas-doc-screen-sign{display:none!important}.atlas-doc-screen-sign+.atlas-doc-print-sign-pending{display:inline!important;visibility:visible!important}}
      .atlas-doc-sign-area{max-width:1060px;margin:0 auto;background:#fff;border:1px solid #d5e2f1;border-radius:0 0 13px 13px;padding:25px}.atlas-doc-sign-title{display:flex;align-items:center;justify-content:space-between;gap:10px}.atlas-doc-sign-title h2{font-size:21px;margin:0 0 15px}.atlas-doc-sign-title span{background:#e2f8f4;color:#166f62;border-radius:25px;padding:9px;font-weight:800;font-size:12px}.atlas-doc-sign-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.atlas-doc-sign-card{border:1px solid #c4d8f0;border-radius:12px;overflow:hidden}.atlas-doc-sign-head{display:flex;justify-content:space-between;align-items:start;background:#eef6ff;padding:15px;gap:10px}.atlas-doc-assinado .atlas-doc-sign-head{background:#e7f8ee}.atlas-doc-sign-head strong,.atlas-doc-sign-head small{display:block}.atlas-doc-sign-head small{font-size:12px;color:#56728f;margin-top:4px}.atlas-doc-sign-state{flex-shrink:0;font-size:12px;font-weight:800;color:#936015;background:#fff3d9;padding:6px 11px;border-radius:20px}.atlas-doc-sign-state.ok{color:#167343;background:#d8f7e3}.atlas-doc-sign-content{padding:18px;text-align:center;min-height:155px}.atlas-doc-sign-img{width:auto;max-width:95%;height:68px;object-fit:contain}.atlas-doc-sign-content strong,.atlas-doc-sign-content small{display:block;margin-top:7px}.atlas-doc-sign-content small{color:#59718a;font-size:12px}.atlas-doc-sign-empty{height:80px;border:2px dashed #cddced;background:#f8fbff;border-radius:9px;display:flex;align-items:center;justify-content:center;color:#7c8da2;font-size:13px}
      .atlas-doc-sign-buttons{display:flex;gap:10px;margin:18px 0 12px;flex-wrap:wrap}.atlas-doc-sign-note,.atlas-doc-warning{background:#edf5ff;padding:15px;border-radius:9px;color:#45627e;font-size:13px;line-height:1.5}.atlas-doc-warning{margin:13px 0;background:#fff7e5;color:#825510}.atlas-doc-driver-link{display:flex;align-items:center;flex-wrap:wrap;gap:15px;border:1px solid #b9d8f8;border-radius:10px;padding:16px;margin:16px 0}.atlas-doc-driver-link[hidden]{display:none}.atlas-doc-driver-link p{width:100%;margin:0}.atlas-doc-driver-link img{width:148px;height:148px}.atlas-doc-driver-link small{color:#64748b}
      .atlas-doc-pad-overlay{position:fixed;inset:0;z-index:2147483600;background:#0c1a32ba;display:flex;align-items:center;justify-content:center;padding:20px}.atlas-doc-pad-box{width:min(780px,100%);padding:24px;border-radius:16px;background:white;color:#17385e}.atlas-doc-pad-box h2{margin:0 0 10px}.atlas-doc-pad-box p{font-size:13px;color:#506a87}.atlas-doc-pad-box canvas{touch-action:none;width:100%;height:180px;border:2px dashed #b9cee6;border-radius:10px;background:white}.atlas-doc-pad-buttons{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:9px;margin-top:16px}
      .atlas-doc-sign-details{margin:14px auto 0;max-width:1060px}
      .atlas-doc-sign-details .atlas-doc-sign-area{border-radius:12px}
      .atlas-doc-driver-ready{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:12px;font-size:12px;background:#ebf5ff;padding:9px 11px;border-radius:9px}
      .atlas-doc-pad-field{display:block;font-weight:800;font-size:12px;margin:12px 0 7px}
      .atlas-doc-pad-input{width:100%;box-sizing:border-box;border:1px solid #bdcee2;border-radius:9px;padding:11px 12px;font-size:15px;color:#17385e}
      .atlas-doc-pad-confirmacao{font-size:12px!important;line-height:1.5;margin:12px 0 0;color:#476080!important}
      .atlas-doc-pad-audit{background:#f0f6fe;border:1px solid #d5e4f5;border-radius:9px;padding:10px;margin-top:12px;font-size:12px;color:#476080}
      @media(max-width:760px){.atlas-doc-pad-overlay{padding:8px}.atlas-doc-pad-box{max-height:95dvh;overflow:auto;padding:15px}.atlas-doc-pad-box canvas{height:150px}.atlas-doc-pad-buttons .atlas-doc-button{flex:1 1 130px}}
      @media(max-width:760px){.atlas-doc-toolbar{padding:14px;flex-wrap:wrap}.atlas-doc-toolbar h1{font-size:18px}.atlas-doc-toolbar-actions{width:auto;flex-wrap:nowrap;gap:6px}.atlas-doc-subtabs{padding:12px 12px 0}.atlas-doc-content{padding:0 6px 18px}.atlas-doc-sign-area{padding:12px}.atlas-doc-sign-grid{grid-template-columns:1fr}}
    `; document.head.appendChild(s);
  }

  function tabelaHTML(r){
    return `<table class="bdr-rom-table"><thead><tr><th>ITEM</th><th>CÓDIGO</th><th>CUSTO DIRETO</th><th>DESCRIÇÃO</th><th>QTD</th><th>NCM</th><th>UN</th><th>VALOR BDR</th><th>VALOR ROMANEIO</th><th>VALOR TOTAL REVISADO</th><th>NF DE ENTRADA</th></tr></thead><tbody>${r.linhas.map((l,idx)=>`<tr><td>${idx+1}</td><td>${esc(l.codigo)||"—"}</td><td>${esc(l.custo_direto)}</td><td>${esc(l.descricao)}${l.patrimonios?.length?`<div style="font-size:11px;color:#64748b;margin-top:4px">${esc(l.patrimonios.join(", "))}</div>`:""}</td><td class="num">${l.qtd.toLocaleString("pt-BR")}</td><td>${esc(l.ncm)||'<b style="color:#b45309">PENDENTE</b>'}</td><td>${esc(l.un)}</td><td class="num">${dinheiro(l.valor_bdr)}</td><td class="num">${dinheiro(l.valor_romaneio)}</td><td class="num"><b>${dinheiro(l.total)}</b></td><td>${esc(l.nf_entrada)||"—"}</td></tr>`).join("")}</tbody></table>`;
  }

  // Versão de leitura/impressão em A4 retrato. Os campos fiscais continuam
  // disponíveis na tabela original usada nas exportações Excel/Word.
  function tabelaVertical(r){
    return `<table class="bdr-rom-table bdr-rom-table-vertical"><thead><tr>
      <th>Nº</th><th>Patrimônio / código</th><th>Descrição / dados fiscais</th>
      <th>Qtd.</th><th>UN</th><th>Valores unitários</th><th>Total</th>
    </tr></thead><tbody>${r.linhas.map((l,idx)=>`<tr>
      <td>${idx+1}</td><td><b>${esc(l.codigo)||"—"}</b>${l.patrimonios?.length?`<small>Pat.: ${esc(l.patrimonios.join(', '))}</small>`:''}</td>
      <td><b>${esc(l.descricao)}</b><small>NCM: ${esc(l.ncm)||'Pendente'} · NF entrada: ${esc(l.nf_entrada)||'—'}</small></td>
      <td class="num">${l.qtd.toLocaleString('pt-BR')}</td><td>${esc(l.un)||'UN'}</td>
      <td class="num"><b>${dinheiro(l.valor_bdr)}</b><small>Romaneio: ${dinheiro(l.valor_romaneio)}</small></td>
      <td class="num"><b>${dinheiro(l.total)}</b></td></tr>`).join('')}</tbody></table>`;
  }

  function pedidoValoresEncerrados(p,snapshot){
    return Boolean(snapshot?.fechado_em||texto(p?.numero_nfe)||texto(p?.chave_nfe)||texto(snapshot?.numero_nfe)||texto(snapshot?.chave_nfe)||upper(p?.status_fiscal)==='NFE_EMITIDA'||
      ['RECEBIDA','RECEBIDO','RECEBIDA_COM_DIVERGENCIA','RECEBIDO_COM_DIVERGENCIA','RECEBIDA_DIVERGENCIA','RECEBIDO_DIVERGENCIA','CANCELADA','CANCELADO','RECUSADA','RECUSADO','NEGADO','ENTREGUE','FINALIZADA','FINALIZADO','ENCERRADA','ENCERRADO'].includes(upper(p?.status)));
  }
  async function abrir(pedidoId){
    estilos();
    const antigo=document.getElementById("bdrRomaneioFiscal"); if(antigo) antigo.remove();
    const fundo=document.createElement("div"); fundo.id="bdrRomaneioFiscal"; fundo.className="bdr-rom-bg";
    fundo.innerHTML='<div class="bdr-rom" style="padding:30px;text-align:center"><b>Montando Romaneio Fiscal...</b></div>';
    document.body.appendChild(fundo);
    try{
      const pAcesso=await pedido(pedidoId);
      if(!await podeConsultarDocumentoObras(pAcesso.obra_origem_id,pAcesso.obra_destino_id||pAcesso.obra_id)){
        throw new Error('O romaneio pertence a obras fora do seu escopo de consulta.');
      }
      const r=await obterRomaneio(pedidoId);
      r.fiscalBloqueio=pedidoValoresEncerrados(pAcesso,r.snapshot)?'Documento encerrado. Valores somente para consulta.':'';
      const partesEndereco=await consultarPartesRomaneio('PED',pedidoId);
      const enderecos=await enderecosDocumento(pAcesso.obra_origem_id,pAcesso.obra_destino_id||pAcesso.obra_id,partesEndereco);
      // A versão fiscal nova usa decisões por ITEM; a escolha global 70/100
      // fica disponível somente até a instalação da migração. Sem decisão,
      // nunca presumir desconto em novos documentos.
      try{
        const {data:decisoes,error:erroFiscal}=await db().rpc('atlas_romaneio_valores_fiscais_ler',{
          p_tipo:'PED',p_id:Number(pedidoId)
        });
        if(erroFiscal)throw erroFiscal;
        if(Array.isArray(decisoes?.itens)){
          r.fiscalNovo=true;r.fiscalConferido=decisoes.conferido===true;r.fiscalBloqueio=texto(decisoes.motivo_bloqueio)||r.fiscalBloqueio;
          r.fiscalAutor=decisoes.fiscal_nome||'';
          const m=new Map(decisoes.itens.map(i=>[Number(i.id),i]));
          r.linhas.forEach(l=>{
            const d=m.get(Number(l.item_id));
            if(!d)return;
            l.valor_romaneio=r.fiscalConferido?num(d.valor_unitario_fiscal):num(d.valor_original);
            l.total=Math.round(l.valor_romaneio*num(l.qtd)*100)/100;
          });
          r.total=r.linhas.reduce((s,l)=>s+l.total,0);
        }
      }catch(e){console.info('Romaneio fiscal: modo legado mantido até instalação da valorização por item:',e?.message||e);}
      global.__bdrRomaneioAtual=r;
      const p=r.pedido;
      const pendencias=[];
      if(r.linhas.some(l=>!l.ncm)) pendencias.push("Existem itens sem NCM cadastrado.");
      if(r.linhas.some(l=>!l.valor_bdr)) pendencias.push("Existem itens sem valor de referência.");
      if(r.linhas.some(l=>!l.nf_entrada)) pendencias.push("Há itens sem referência inequívoca de NF de entrada.");
      fundo.innerHTML=`<div class="bdr-rom">
        <div class="bdr-rom-top"><div class="bdr-rom-brand">BDR</div><div class="bdr-rom-title"><h2>ROMANEIO FISCAL DE SAÍDA</h2><small>COMPOSIÇÃO PARA EMISSÃO DE NF-e</small></div><div class="bdr-rom-status${upper(p.status_fiscal)==="NFE_EMITIDA"?"":" aguardando-nfe"}">${upper(p.status_fiscal)==="NFE_EMITIDA"?"✓ NF-e REGISTRADA":"● AGUARDANDO NF-e"}</div></div>
        <div class="bdr-rom-grid"><div class="bdr-rom-kpi">ROMANEIO<b>${esc("PED-"+p.id)}</b></div><div class="bdr-rom-kpi">DATA<b>${dataHoraBR(p.data_finalizacao_separacao||p.data_criacao||p.criado_em)}</b></div><div class="bdr-rom-kpi">PLACA<b>${esc(p.veiculo_placa)||"—"}</b></div><div class="bdr-rom-kpi">MOTORISTA<b>${esc(p.motorista_nome)||"—"}</b></div></div>
        <div class="bdr-rom-partes"><div class="bdr-rom-card"><h3>↗ ORIGEM (SAÍDA)</h3><p><b>Empresa:</b> ${esc(r.empresaOrigem?.nome)||"—"}</p><p><b>Obra / Local:</b> ${esc(fmtObra(r.origem))}</p><p><b>CNPJ:</b> ${esc(r.empresaOrigem?.cnpj)||"—"}</p><p><b>Endereço:</b> ${esc(enderecoObraCompleto(enderecos.origem))}</p></div><div class="bdr-rom-card"><h3>📍 DESTINO</h3><p><b>Empresa:</b> ${esc(r.empresaDestino?.nome)||"—"}</p><p><b>Obra / Local:</b> ${esc(fmtObra(r.destino))}</p><p><b>CNPJ:</b> ${esc(r.empresaDestino?.cnpj)||"—"}</p><p><b>Endereço:</b> ${esc(enderecoObraCompleto(enderecos.destino))}</p></div></div>
        <div class="bdr-rom-grid" style="grid-template-columns:repeat(2,minmax(0,1fr))"><div class="bdr-rom-kpi">TRANSPORTADORA<b>${esc(p.transportadora)||"PENDENTE"}</b></div><div class="bdr-rom-kpi">NF-e SAÍDA<b>${esc(p.numero_nfe)||"PENDENTE"}</b></div><div class="bdr-rom-kpi">MOVIMENTAÇÃO<b>${mesmoMunicipioOperacional(enderecos.origem,enderecos.destino)===true?"MESMO MUNICÍPIO":mesmoMunicipioOperacional(enderecos.origem,enderecos.destino)===false?"INTERMUNICIPAL":"A CONFERIR"}</b></div><div class="bdr-rom-kpi">SOLICITANTE DO PEDIDO<b>${esc(p.solicitante||p.usuario_criacao)||"—"}</b></div></div>
        <div class="bdr-rom-table-wrap">${tabelaVertical(r)}</div>
        ${r.fiscalBloqueio?`<div class="bdr-rom-valor"><strong>Valores bloqueados</strong><span>${esc(r.fiscalBloqueio)}</span></div>`:r.fiscalNovo?`<div class="bdr-rom-valor"><strong>Valorização fiscal por item:</strong><span>${r.fiscalConferido?`✓ Conferida por ${esc(r.fiscalAutor||'Fiscal')} · Total ${dinheiro(r.total)}`:'Aguardando seleção do Fiscal (sem desconto até conferência)'}</span><button class="bdr-rom-btn primary" onclick="AtlasRomaneio.abrirDocumentoPedido(${Number(p.id)})">Conferir itens / descontos</button></div>`:`<div class="bdr-rom-valor"><strong>Valor para emissão da NF-e (legado):</strong><label class="bdr-rom-opcao"><input type="radio" name="bdrValorFiscal" value="70" ${r.percentual===70?"checked":""} onchange="AtlasRomaneio.selecionarValor(70)"> Romaneio 70% (${dinheiro(r.linhas.reduce((s,l)=>s+l.qtd*l.valor_romaneio,0))})</label><label class="bdr-rom-opcao"><input type="radio" name="bdrValorFiscal" value="100" ${r.percentual===100?"checked":""} onchange="AtlasRomaneio.selecionarValor(100)"> BDR 100% (${dinheiro(r.linhas.reduce((s,l)=>s+l.qtd*l.valor_bdr,0))})</label></div>`}
        <div class="bdr-rom-total">TOTAL GERAL DO ROMANEIO: ${dinheiro(r.total)}</div>
        ${pendencias.length?`<div class="bdr-rom-alert"><b>⚠ Pendências para conferência fiscal:</b> ${pendencias.map(esc).join(" • ")}</div>`:""}
        <div class="bdr-rom-actions"><button class="bdr-rom-btn primary" onclick="AtlasRomaneio.abrirDocumentoPedido(${Number(p.id)})">▤ Documento de transporte</button><button class="bdr-rom-btn gray" onclick="AtlasRomaneio.abrirTransporte()">🚚 Dados do transporte</button><button class="bdr-rom-btn gray" onclick="AtlasRomaneio.imprimir()">🖨 Imprimir</button><div class="bdr-export"><button class="bdr-rom-btn primary" onclick="AtlasRomaneio.toggleExportar(event)">⇩ Exportar ▾</button><div class="bdr-export-menu" id="bdrExportMenu"><button onclick="AtlasRomaneio.exportarExcel()">Exportar para Excel</button><button onclick="AtlasRomaneio.exportarWord()">Exportar para Word</button></div></div>${p.exige_nfe===true && upper(p.status_fiscal)!=="NFE_EMITIDA" && (!r.fiscalNovo||r.fiscalConferido)?`<button class="bdr-rom-btn ok" onclick="AtlasRomaneio.registrarNfe(${Number(p.id)})">✓ Registrar NF-e</button>`:""}<button class="bdr-rom-btn gray" onclick="AtlasRomaneio.fechar()">← Voltar</button></div>
      </div>`;
    }catch(e){ fundo.innerHTML=`<div class="bdr-rom" style="padding:30px"><h3>Não foi possível montar o Romaneio</h3><p>${esc(e?.message||e)}</p><button class="bdr-rom-btn gray" onclick="AtlasRomaneio.fechar()">Voltar</button></div>`; }
  }

  // Consultar a vinculação efetiva, sem confiar em obras_liberadas no navegador.
  // O vínculo é para CONSULTA/IMPRESSÃO, nunca autorização de recebimento ou fiscal.
  async function podeConsultarDocumentoObras(origemId,destinoId){
    const u=usuarioAtual();
    const uid=Number(u?.id||u?.usuario_id||0);
    if(!Number.isSafeInteger(uid)||uid<=0)return false;
    if(uid===1 && u?.owner_sistema===true)return true;
    const ids=[origemId,destinoId].map(Number).filter(n=>Number.isSafeInteger(n)&&n>0);
    if(!ids.length)return false;
    const {data,error}=await db().from('usuario_obras')
      .select('obra_id').eq('usuario_id',uid).in('obra_id',ids);
    if(error)throw new Error('Não foi possível validar as obras autorizadas para o romaneio.');
    return (data||[]).some(v=>ids.includes(Number(v.obra_id)));
  }

  // DOCUMENTO DE TRANSPORTE: RP e PED utilizam a mesma apresentação.
  // A análise fiscal existente continua na tela original de PED.
  let documentoAtual=null;
  let assinaturasAtivas=false;
  let assinaturaPresencialDisponivel=false;
  let assinaturaMotoristaPreparando=false;
  let assinaturasDocumento=[];
  let linkMotoristaGerado='';
  let assinaturaPerfil='';
  let pad=null;

  function aviso(mensagem){
    avisoSucesso(mensagem,true);
  }
  // Reaproveita o componente oficial, acima da camada do romaneio.
  let docConfirmando=false;
  async function confirmarRomaneio(titulo,mensagem,textoConfirmar){
    if(docConfirmando)return false;
    if(typeof global.AtlasModal?.confirmar!=='function'){
      aviso('Confirmação do Atlas indisponível. Reabra o romaneio.');return false;
    }
    docConfirmando=true;
    const antes=new Set(document.querySelectorAll('.atlas-modal-bg'));
    try{
      const resposta=global.AtlasModal.confirmar({titulo,subtitulo:'Romaneio patrimonial',mensagem,textoConfirmar});
      const modal=[...document.querySelectorAll('.atlas-modal-bg')].find(x=>!antes.has(x));
      if(modal)modal.style.zIndex='2147483646';
      return (await resposta)===true;
    }catch(e){aviso('Não foi possível abrir a confirmação: '+(e.message||e));return false;}
    finally{docConfirmando=false;}
  }
  // Sucesso visual local: não altera as notificações globais do Atlas.
  function avisoSucesso(mensagem,warning=false,erro=false){
    document.getElementById('atlasDocSucessoToast')?.remove();
    const toast=document.createElement('div');
    toast.id='atlasDocSucessoToast';
    toast.setAttribute('role','status');
    toast.style.cssText='position:fixed;z-index:2147483601;top:16px;left:50%;transform:translateX(-50%);max-width:min(90vw,620px);padding:13px 20px;border:1px solid #86d5a5;border-left:5px solid #16834b;border-radius:11px;background:#e7f8ee;color:#12623a;box-shadow:0 8px 26px #102b2030;font-size:14px;font-weight:700;text-align:center;pointer-events:none';
    if(warning){toast.setAttribute('role','alert');toast.style.background='#fff7ed';toast.style.color='#92400e';toast.style.borderColor='#fdba74';toast.style.borderLeftColor='#d97706';}
    if(erro){toast.setAttribute('role','alert');toast.style.background='#fff1f0';toast.style.color='#9d2422';toast.style.borderColor='#f2c3c0';toast.style.borderLeftColor='#b91c1c';}
    toast.textContent=(warning||erro?'⚠ ':'✓ ')+mensagem;
    document.body.appendChild(toast);
    setTimeout(()=>{if(toast.isConnected)toast.remove();},5000);
  }
  function formatoStatus(v){
    const t=upper(v);
    return ({ANALISE_FISCAL:'Análise Fiscal',AGUARDANDO_EXPEDICAO:'Liberado',EM_TRANSITO:'Em trânsito',RECEBIDA:'Recebida',RECEBIDO:'Recebido',CANCELADO:'Cancelado',RECUSADO:'Recusado',AGUARDANDO_NFE:'Aguardando NF-e'}[t]||texto(v)||'Em preparação');
  }
  function documentoUrl(doc){
    const u=new URL('./atlas.html',global.location.href);
    u.searchParams.set('m','expedicao');
    u.searchParams.set('acao',doc.tipo==='RP'?'romaneio-rp':'romaneio');
    u.searchParams.set(doc.tipo==='RP'?'remessa':'pedido',String(doc.id));
    return u.href;
  }
  function itemIdentificacao(p){
    const pares=[['Marca',p.marca],['Modelo',p.modelo],['Série',p.numero_serie||p.serie],['Chassi',p.chassi],['Placa',p.placa],['RENAVAM',p.renavam],['Insumo',p.codigo_insumo]];
    return pares.filter(([,v])=>texto(v)).map(([k,v])=>`${k}: ${texto(v)}`).join(' · ');
  }
  // Busca apenas o responsável registrado no envio, com as permissões existentes.
  async function emailResponsavelRP(rp){
    const id=Number(rp?.enviado_por_id),nome=upper(rp?.enviado_por_nome);
    if(!Number.isSafeInteger(id)||id<=0||!nome)return '';
    try{
      const {data,error}=await db().from('usuarios_sistema').select('id,nome,email').eq('id',id).maybeSingle();
      if(error||Number(data?.id)!==id||upper(data?.nome)!==nome)return '';
      return texto(data.email);
    }catch(_){return '';}
  }
  function nomeResponsavel(doc){
    const nome=texto(doc?.responsavel);
    return doc?.responsavelEmail?nome.split(/\s+/).slice(0,2).join(' '):nome;
  }
  async function carregarDocumentoRP(id){
    const banco=db();
    if(!banco)throw new Error('Supabase indisponível.');
    // A autorização fiscal ocorre primeiro no banco, não nas obras do catálogo.
    const fiscal=await banco.rpc('atlas_rp_piloto_ler',{p_id:id});
    if(fiscal.error)throw fiscal.error;
    const rpFiscal=fiscal.data||null;
    let rp=rpFiscal?.remessa||null,itens=rpFiscal?.itens_remessa||null;
    if(!rpFiscal){
      const res=await banco.from('atlas_patrimonio_remessas').select('*').eq('id',id).maybeSingle();
      if(res.error)throw res.error;
      rp=res.data;
      if(!rp)throw new Error('Remessa patrimonial não encontrada.');
      if(!await podeConsultarDocumentoObras(rp.obra_origem_id,rp.obra_destino_id))throw new Error('Esta remessa não pertence ao seu escopo autorizado.');
      const resItens=await banco.from('atlas_patrimonio_remessa_itens').select('*').eq('remessa_id',id).order('id',{ascending:true});
      if(resItens.error)throw resItens.error;
      itens=resItens.data||[];
    }
    if(!rp||!Array.isArray(itens))throw new Error('Documento fiscal incompleto. Atualize o Atlas.');
    const partes=await consultarPartesRomaneio('RP',id);
    const enderecos=await enderecosDocumento(rp.obra_origem_id,rp.obra_destino_id,partes);
    if(rpFiscal&&(!partes?.origem||!partes?.destino))throw new Error('Não foi possível consultar os dados autorizados do romaneio.');
    const [orig,dest]=await Promise.all([partes?.origem?Promise.resolve(null):obra(rp.obra_origem_id),partes?.destino?Promise.resolve(null):obra(rp.obra_destino_id)]);
    const [empOrigLeg,empDestLeg]=await Promise.all([
      partes?.origem?.empresa?Promise.resolve(null):empresa(orig?.empresa_id||rp.empresa_id),
      partes?.destino?.empresa?Promise.resolve(null):empresa(dest?.empresa_id||rp.empresa_id)
    ]);
    const empOrig=partes?.origem?.empresa||empOrigLeg;
    const empDest=partes?.destino?.empresa||empDestLeg;
    const ids=[...new Set((itens||[]).map(i=>Number(i.patrimonio_id)).filter(n=>Number.isSafeInteger(n)&&n>0))];
    const pats=Array.isArray(rpFiscal?.dados_itens)?rpFiscal.dados_itens:[];
    if(!Array.isArray(rpFiscal?.dados_itens))for(let n=0;n<ids.length;n+=100)pats.push(...await patrimonios(ids.slice(n,n+100)));
    const porId=new Map(pats.map(x=>[Number(x.id),x]));
    return {
      tipo:'RP',id,numero:rp.codigo||'RP-'+id,rpFiscal,
      data:rp.enviado_em||rp.created_at||rp.criado_em,status:rp.status||'',
      origem:partes?.origem?.nome_obra||rp.obra_origem_nome||fmtObra(orig),
      destino:partes?.destino?.nome_obra||rp.obra_destino_nome||fmtObra(dest),
      dadosOrigem:partes?.origem||null,dadosDestino:partes?.destino||null,
      enderecoOrigem:enderecos.origem,enderecoDestino:enderecos.destino,
      empOrig,empDest,responsavel:rp.enviado_por_nome||'—',responsavelEmail:await emailResponsavelRP(rp),
      motorista:rp.motorista||rp.motorista_nome||'',transportadora:rp.transportadora||rp.veiculo||'',placa:rp.placa||rp.veiculo_placa||'',
      items:(itens||[]).map((i,index)=>{
        const x=porId.get(Number(i.patrimonio_id))||{};
        return {n:index+1,itemId:Number(i.id),codigo:i.codigo_qr||x.codigo_qr||String(i.patrimonio_id),
          descricao:i.nome_bem||x.nome_bem||x.descricao||'Patrimônio',detalhes:itemIdentificacao(x),
          unidade:'UN',qtd:1,ncm:x.ncm||'',nf:x.numero_nfe||'',valor:x.valor_bem??x.valor_aquisicao??null};
      })
    };
  }
  async function carregarDocumentoPED(id){
    const p=await pedido(id);
    if(!await podeConsultarDocumentoObras(p.obra_origem_id,p.obra_destino_id||p.obra_id))
      throw new Error('Este pedido não pertence ao seu escopo autorizado.');
    const r=await obterRomaneio(id);
    const partes=await consultarPartesRomaneio('PED',id);
    const enderecos=await enderecosDocumento(p.obra_origem_id,p.obra_destino_id||p.obra_id,partes);
    const itensDocumento=[];
    for(const linha of r.linhas){
      // Cada patrimônio precisa ser identificável, sem ocultar um PAT dentro de um agrupamento.
      if(linha.patrimonios?.length){
        for(const pat of linha.patrimonios){
          itensDocumento.push({n:itensDocumento.length+1,itemId:Number(linha.item_id),codigo:pat,descricao:linha.descricao,detalhes:linha.codigo&&linha.codigo!==pat?'Referência: '+linha.codigo:'',qtd:1,unidade:'UN',ncm:linha.ncm,nf:linha.nf_entrada,valor:linha.valor_bdr});
        }
      }else{
        itensDocumento.push({n:itensDocumento.length+1,itemId:Number(linha.item_id),codigo:linha.codigo,descricao:linha.descricao,detalhes:linha.custo_direto&&linha.custo_direto!=='—'?linha.custo_direto:'',qtd:linha.qtd,unidade:linha.un,ncm:linha.ncm,nf:linha.nf_entrada,valor:linha.valor_bdr});
      }
    }
    return {
      tipo:'PED',id,numero:p.codigo||'PED-'+id,data:p.data_saida_cd||p.data_envio||p.data_finalizacao_separacao||p.data_criacao,
      status:p.status,exigeNfe:p.exige_nfe===true,statusFiscal:upper(p.status_fiscal),numeroNfe:texto(p.numero_nfe),origem:partes?.origem?.nome_obra||fmtObra(r.origem),destino:partes?.destino?.nome_obra||fmtObra(r.destino),
      dadosOrigem:partes?.origem||null,dadosDestino:partes?.destino||null,
      enderecoOrigem:enderecos.origem,enderecoDestino:enderecos.destino,
      empOrig:partes?.origem?.empresa||r.empresaOrigem,empDest:partes?.destino?.empresa||r.empresaDestino,
      responsavel:p.usuario_saida_cd||p.usuario_finalizacao_separacao||p.solicitante||p.usuario_criacao||'—',
      motorista:p.motorista_nome||'',transportadora:p.transportadora||'',placa:p.veiculo_placa||'',items:itensDocumento
    };
  }
  async function obterAssinaturas(doc){
    // A listagem antiga não significa que o serviço PRESENCIAL foi instalado.
    assinaturaPresencialDisponivel=false;
    const {data,error}=await db().rpc('atlas_romaneio_assinaturas_listar',{p_tipo:doc.tipo,p_id:doc.id});
    if(error){
      assinaturasAtivas=false;
      assinaturasDocumento=[];
      assinaturaPerfil='';
      console.info('Atlas Romaneio: assinaturas dependem da migração segura do Supabase:',error.message);
      return;
    }
    assinaturasAtivas=true;
    assinaturasDocumento=Array.isArray(data)?data:(data?.assinaturas||[]);
    // Consulta autorizada, sem liberar a função de hash diretamente ao navegador.
    // A resposta também confirma que a RPC presencial existe e pode ser usada.
    if(prontidaoDocumento(doc).podeAssinar){
      const {data:hash,error:erroHash}=await db().rpc('atlas_romaneio_preparar_motorista_presencial',
        {p_tipo:doc.tipo,p_id:doc.id});
      assinaturaPresencialDisponivel=!erroHash && /^[a-f0-9]{64}$/i.test(String(hash||''));
      if(erroHash)console.info('Atlas Romaneio: assinatura presencial indisponível:',erroHash.message);
    }
    const {data:perfil,error:erroPerfil}=await db().rpc('atlas_romaneio_assinatura_pessoal');
    assinaturaPerfil=erroPerfil?'':(typeof perfil==='string'?perfil:'');
  }
  function assinaturaDo(papel){ return assinaturasDocumento.find(x=>x.papel===papel&&x.valida===true)||null; }
  function assinaturaCard(papel,titulo,descricao){
    const a=assinaturaDo(papel);
    return `<article class="atlas-doc-sign-card ${a?'atlas-doc-assinado':''}">
      <div class="atlas-doc-sign-head"><div><strong>${esc(titulo)}</strong><small>${esc(descricao)}</small></div><span class="atlas-doc-sign-state ${a?'ok':''}">${a?'✓ Assinado':'◷ Pendente'}</span></div>
      <div class="atlas-doc-sign-content">${a?`<img class="atlas-doc-sign-img" src="${esc(a.assinatura_png)}" alt="Assinatura registrada de ${esc(a.nome)}">
      <strong>${esc(a.nome)}</strong><small>${dataHoraBR(a.assinado_em)} · ${a.registrado_por_nome?`Presencial · aparelho de ${esc(a.registrado_por_nome)}`:a.metodo==='TOKEN_UNICO'?'Link seguro do motorista':'Confirmação eletrônica'}</small>`:
      `<div class="atlas-doc-sign-empty">Aguardando assinatura</div><small>${papel==='SAIDA'?'O responsável pela saída confirma os bens entregues.':'O motorista confere e confirma a retirada.'}</small>`}</div>
      </article>`;
  }
  function assinaturaImpressao(papel,titulo){
    const a=assinaturaDo(papel),motorista=papel==='MOTORISTA';
    const pronto=prontidaoDocumento(documentoAtual);
    const habilitado=!a&&assinaturasAtivas&&pronto.podeAssinar&&(!motorista||(assinaturaDo('SAIDA')&&assinaturaPresencialDisponivel));
    let acao='';
    if(habilitado&&motorista){
      acao=`<button type="button" class="atlas-doc-screen-sign atlas-doc-only-screen" onclick="AtlasRomaneio.assinarMotoristaNesteAparelho()"><i class="fa-solid fa-pen-nib" aria-hidden="true"></i> Assinar</button>`;
    }else if(habilitado){
      acao=`<details class="atlas-doc-menu atlas-doc-sign-choice atlas-doc-screen-sign atlas-doc-only-screen"><summary><i class="fa-solid fa-pen-nib" aria-hidden="true"></i> Assinar <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></summary><div class="atlas-doc-menu-list"><button type="button" onclick="AtlasRomaneio.assinarSaida()"><i class="fa-solid fa-pen" aria-hidden="true"></i> Desenhar assinatura</button>${assinaturaPerfil?`<button type="button" onclick="AtlasRomaneio.usarAssinaturaPessoal()"><i class="fa-solid fa-file-signature" aria-hidden="true"></i> Usar assinatura salva</button>`:''}</div></details>`;
    }
    const pendente=!a&&motorista&&pronto.podeAssinar&&!assinaturaDo('SAIDA')?'Aguardando assinatura da saída':'Não assinado';
    return `<div class="atlas-doc-print-sign"><div class="atlas-doc-print-sign-title">${esc(titulo)}</div>
      <div class="atlas-doc-print-sign-image">${a?`<img src="${esc(a.assinatura_png)}" alt="Assinatura">`:`${acao}<span class="atlas-doc-print-sign-pending">Assinatura pendente</span>`}</div>
      <div class="atlas-doc-print-sign-line"></div>${a?`<b>${esc(a.nome)}</b><small>${dataHoraBR(a.assinado_em)}</small>`:`<small>${esc(pendente)}</small>`}${a?.registrado_por_nome?`<small>Coleta presencial: ${esc(a.registrado_por_nome)}</small>`:''}</div>`;
  }
  // Valorização fiscal independente: nunca altera o patrimônio nem o hash das assinaturas.
  // A seleção é validada e auditada pelo Supabase RPC, não pelo checkbox no navegador.
  let fiscalAtual=null;
  let fiscalErro='';
  let fiscalSelecao=new Map();
  function docFiscalCorreto(doc){
    return documentoAtual && doc && documentoAtual.tipo===doc.tipo && Number(documentoAtual.id)===Number(doc.id);
  }
  async function carregarFiscal(doc){
    fiscalAtual=null;fiscalErro='';fiscalSelecao=new Map();
    try{
      const {data,error}=await db().rpc('atlas_romaneio_valores_fiscais_ler',{
        p_tipo:doc.tipo,p_id:doc.id
      });
      if(error)throw error;
      if(!data||!Array.isArray(data.itens))throw new Error('Consulta fiscal retornou dados inválidos.');
      fiscalAtual=doc.rpFiscal ? {...data,pode_editar:data.pode_editar===true && doc.rpFiscal.pode_decidir===true} : data;
      fiscalSelecao=new Map(data.itens.map(x=>[Number(x.id),x.desconto===true]));
    }catch(e){
      // A instalação é incremental. Nunca prejudicar o documento nem as assinaturas.
      fiscalErro=/(Could not find the function|PGRST202|does not exist)/i.test(String(e?.message||''))
        ?'Controle de descontos ainda não instalado no Supabase. O Romaneio continua funcionando sem descontos.'
        :'Não foi possível carregar a conferência fiscal: '+(e?.message||e);
      console.info('Atlas: valorização fiscal indisponível:',e?.message||e);
    }
  }
  // A valorização fiscal faz parte da própria tabela do Romaneio.
  // Edição é autorizada no Supabase; marcações locais são só uma prévia até salvar.
  function fiscalMudou(){
    return fiscalAtual?.pode_editar===true && fiscalAtual.itens.some(i =>
      (fiscalSelecao.get(Number(i.id))===true)!==(i.desconto===true));
  }
  function calculoFiscalItem(item){
    const itemFiscal=docFiscalCorreto(documentoAtual)
      ? fiscalAtual?.itens.find(i=>Number(i.id)===Number(item.itemId)) : null;
    const qtd=num(item.qtd)||1;
    const base=itemFiscal ? num(itemFiscal.valor_original) : num(item.valor);
    const aplicar=itemFiscal ? (fiscalAtual?.pode_editar===true
      ? fiscalSelecao.get(Number(itemFiscal.id))===true : itemFiscal.desconto===true) : false;
    // O banco calcula por unidade e arredonda em centavos, antes de multiplicar.
    const unitario=Math.round(Math.round(base*100)*(aplicar?.7:1))/100;
    const total=Math.round(unitario*qtd*100)/100;
    return {itemFiscal,base,aplicar,unitario,total,qtd};
  }
  function totaisFiscais(doc){
    let origCent=0,finalCent=0;
    if(docFiscalCorreto(doc) && fiscalAtual?.itens?.length){
      for(const item of fiscalAtual.itens){
        const qtd=num(item.qtd)||1;
        const unidadeBase=Math.round(num(item.valor_original)*100);
        const desconto=fiscalAtual.pode_editar===true
          ? fiscalSelecao.get(Number(item.id))===true : item.desconto===true;
        origCent+=Math.round(unidadeBase*qtd);
        finalCent+=Math.round(Math.round(unidadeBase*(desconto?.7:1))*qtd);
      }
    } else for(const item of doc.items){
      const qtd=num(item.qtd)||1;
      const valor=Math.round(num(item.valor)*100);
      origCent+=Math.round(valor*qtd);finalCent+=Math.round(valor*qtd);
    }
    return {original:origCent/100,final:finalCent/100,desconto:(origCent-finalCent)/100};
  }
  function controleFiscalNaTabela(doc){
    if(!docFiscalCorreto(doc))return '';
    if(!fiscalAtual){
      // A mensagem de indisponibilidade fica imediatamente antes da tabela,
      // não como outro painel ou documento de valores.
      return temPermissaoFiscal(usuarioAtual())
        ? `<div class="atlas-doc-fiscal-inline atlas-doc-only-screen atlas-doc-fiscal-erro">⚠ ${esc(fiscalErro||'Controle fiscal indisponível.')}</div>` : '';
    }
    const editar=fiscalAtual.pode_editar===true;
    if(fiscalAtual.motivo_bloqueio){
      return `<div class="atlas-doc-fiscal-inline atlas-doc-fiscal-encerrado atlas-doc-only-screen" role="status"><i class="fa-solid fa-lock" aria-hidden="true"></i><div><b>Valores bloqueados</b> · ${esc(fiscalAtual.motivo_bloqueio)}${fiscalAtual.conferido?'':' <span class="atlas-doc-fiscal-historico">Sem conferência fiscal histórica completa; valores de referência.</span>'}</div></div>`;
    }
    const todos=fiscalAtual.itens.length>0 && fiscalAtual.itens.every(i=>fiscalSelecao.get(Number(i.id))===true);
    const alterado=fiscalMudou();
    const situacao=alterado?'● Alterações não salvas':fiscalAtual.conferido?'✓ Conferência fiscal salva':'◷ Aguardando conferência fiscal';
    return `<div class="atlas-doc-fiscal-inline atlas-doc-only-screen" id="atlasRomFiscalControle">
      <div class="atlas-doc-fiscal-inline-text"><b>Valores do romaneio</b>
        <small>${editar?'Marque os itens com desconto de 30%.':'Valores definidos pelo Fiscal; edição restrita a EXPEDICAO_FISCAL.'}</small>
        <span class="atlas-doc-fiscal-inline-status ${alterado||!fiscalAtual.conferido?'pendente':''}">${esc(situacao)}</span>
      </div>
      ${editar?`<div class="atlas-doc-fiscal-inline-actions">
        <label><input type="checkbox" ${todos?'checked':''} onchange="AtlasRomaneio.marcarTodosFiscal(this.checked)"> Desconto de 30% em todos</label>
        <button type="button" class="atlas-doc-button main atlas-doc-fiscal-salvar" onclick="AtlasRomaneio.salvarValoresFiscais()">Salvar valores fiscais</button>
      </div>`:''}
    </div>`;
  }
  function atualizarTabelaFiscal(){
    const wrap=document.getElementById('atlasDocTabelaValores');
    if(!wrap||!documentoAtual)return;
    const anterior=wrap.querySelector('.atlas-doc-table-wrap')?.scrollLeft||0;
    wrap.outerHTML=docTabela(documentoAtual);
    const novo=document.querySelector('#atlasDocTabelaValores .atlas-doc-table-wrap');
    if(novo)novo.scrollLeft=anterior;
  }
  function marcarItemFiscal(id,aplicar){
    if(rpFiscalBusy)return;
    if(!fiscalAtual?.pode_editar)return;
    id=Number(id);
    if(!fiscalAtual.itens.some(x=>Number(x.id)===id))return;
    fiscalSelecao.set(id,aplicar===true);
    atualizarTabelaFiscal();
  }
  function marcarTodosFiscal(aplicar){
    if(rpFiscalBusy)return;
    if(!fiscalAtual?.pode_editar)return;
    fiscalAtual.itens.forEach(i=>fiscalSelecao.set(Number(i.id),aplicar===true));
    atualizarTabelaFiscal();
  }
  async function salvarValoresFiscais(){
    if(rpFiscalBusy)return aviso('Aguarde a confirmação da operação fiscal.');
    if(!documentoAtual||!fiscalAtual?.pode_editar)return aviso(fiscalAtual?.motivo_bloqueio||'Somente o Fiscal autorizado pode registrar os descontos.');
    const doc=documentoAtual;
    const itens=fiscalAtual.itens.map(i=>({id:Number(i.id),desconto:fiscalSelecao.get(Number(i.id))===true}));
    const botao=document.querySelector('#atlasRomFiscalControle .atlas-doc-fiscal-salvar');
    if(botao){botao.disabled=true;botao.textContent='Salvando...';}
    try{
      const {error}=await db().rpc('atlas_romaneio_valores_fiscais_salvar',{
        p_tipo:doc.tipo,p_id:doc.id,p_itens:itens
      });
      if(error)throw error;
      if(!docFiscalCorreto(doc))return;
      await carregarFiscal(doc);
      if(fiscalErro)throw new Error(fiscalErro);
      atualizarTabelaFiscal();
      avisoSucesso('Valores fiscais do Romaneio salvos com sucesso!');
    }catch(e){
      if(docFiscalCorreto(doc)){
        const anterior=fiscalSelecao,base=JSON.stringify(fiscalAtual?.itens||[]);
        await carregarFiscal(doc);
        if(fiscalAtual?.pode_editar&&JSON.stringify(fiscalAtual.itens)===base)fiscalSelecao=anterior;
        atualizarTabelaFiscal();
      }
      aviso('Falha ao salvar valores fiscais: '+(e?.message||e));
    }
    finally{if(botao?.isConnected){botao.disabled=false;botao.textContent='Salvar valores fiscais';}}
  }
  function docTabela(doc){
    const fiscal=docFiscalCorreto(doc)?fiscalAtual:null;
    const editavel=fiscal?.pode_editar===true;
    const valores=totaisFiscais(doc);
    const alterado=fiscalMudou();
    const linhas=doc.items.map(l=>{
      const v=calculoFiscalItem(l);
      const id=Number(l.itemId);
      const mostraControle=editavel && v.itemFiscal && Number.isSafeInteger(id) && id>0;
      const desconto=v.itemFiscal?(v.aplicar?'30%':'0%'):'—';
      const textoPreco=(l.valor==null||l.valor==='') && !v.itemFiscal?'A conferir':dinheiro(v.base);
      const ncm=esc(l.ncm)||'<span class="atlas-doc-ncm-pendente">A conferir</span>';
      return `<tr><td class="atlas-doc-td-num">${esc(l.n)}</td><td class="atlas-doc-code">${esc(l.codigo)}</td>
        <td><b>${esc(l.descricao)}</b>${l.detalhes||l.nf?`<small>${[esc(l.detalhes),l.nf?'NF entrada: '+esc(l.nf):''].filter(Boolean).join(' · ')}</small>`:''}</td>
        <td class="atlas-doc-ncm">${ncm}</td>
        <td class="atlas-doc-td-num">${esc(l.qtd)} ${esc(l.unidade||'UN')}</td>
        <td class="atlas-doc-price">${textoPreco}</td>
        <td class="atlas-doc-fiscal-col">${mostraControle?`<label class="atlas-doc-fiscal-check atlas-doc-only-screen"><input type="checkbox" ${v.aplicar?'checked':''} onchange="AtlasRomaneio.marcarItemFiscal(${id},this.checked)" aria-label="Aplicar desconto de 30% ao item ${esc(l.codigo)}"> ${desconto}</label><span class="atlas-doc-print-only">${desconto}</span>`:desconto}</td>
        <td class="atlas-doc-price"><b>${dinheiro(v.total)}</b>${v.qtd!==1?`<small>${dinheiro(v.unitario)} / un.</small>`:""}</td></tr>`;
    }).join('');
    const situacao=fiscal ? (fiscal.motivo_bloqueio?(fiscal.conferido?'Valores fiscais encerrados · conferência preservada':'Documento encerrado · sem conferência histórica completa; valores de referência'):alterado?'Prévia, não salva':fiscal.conferido?'Conferido pelo Fiscal':'Aguardando conferência fiscal'):'Sem conferência fiscal';
    const auditoria=fiscal?.conferido && fiscal.fiscal_nome
      ? `<div class="atlas-doc-fiscal-auditoria">Conferência: ${esc(fiscal.fiscal_nome)} · ${dataHoraBR(fiscal.decidido_em)}. Assinaturas confirmam a transferência dos bens; a valorização é registrada pelo Fiscal.</div>` : '';
    return `<div id="atlasDocTabelaValores">${controleFiscalNaTabela(doc)}
      <div class="atlas-doc-table-wrap"><table class="atlas-doc-table atlas-doc-table-fiscal">
      <thead><tr><th>#</th><th>Patrimônio</th><th>Descrição / identificação</th><th>NCM</th><th>Qtd.</th><th>Valor original</th><th>Desc.</th><th>Valor total</th></tr></thead>
      <tbody>${linhas||'<tr><td colspan="8">Nenhum patrimônio encontrado</td></tr>'}</tbody>
      </table></div><div class="atlas-doc-totais"><div class="atlas-doc-totais-fiscais"><span class="atlas-doc-quantidade">Total de itens<b>${numeroItens(doc).toLocaleString("pt-BR")}</b></span><span>Valor original<b>${dinheiro(valores.original)}</b></span><span>Desconto fiscal<b>${dinheiro(valores.desconto)}</b></span><span class="atlas-doc-total-destaque">Valor total<b>${dinheiro(valores.final)}</b></span></div><small class="atlas-doc-fiscal-situacao">${situacao}</small>${auditoria}</div></div>`;
  }
  function htmlDadosParte(empresa,dadosObra,nomeObra,enderecoObra){
    const codigo=texto(dadosObra?.codigo_obra),nome=texto(nomeObra);
    const obraExibida=codigo&&!nome.startsWith(codigo)?[codigo,nome].filter(Boolean).join(' — '):nome;
    return `<b class="atlas-doc-obra">${esc(obraExibida)||'—'}</b>
      <p>${esc(empresa?.nome)||'—'} · CNPJ: ${esc(cnpjFormatado(empresa?.cnpj))||'—'}</p>
      <p><b>Endereço:</b> ${esc(logradouroObra(enderecoObra))||(enderecoObra==null?'Indisponível':'Não cadastrado')}</p>
      <p>${esc([texto(enderecoObra?.municipio),texto(enderecoObra?.uf)].filter(Boolean).join(' / '))||'—'}${cepObra(enderecoObra)?' · CEP '+esc(cepObra(enderecoObra)):''}</p>
      ${empresa?.telefone?`<p><b>Telefone:</b> ${esc(empresa.telefone)}</p>`:''}`;
  }
  function iconeDocumento(tipo){
    const desenhos={remessa:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h6"/>',data:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M8 14h2m4 0h2m-8 3h2"/>',situacao:'<path d="M2 5h12v12H2zM14 9h4l4 4v4h-8"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',local:'<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.5"/>',pessoa:'<circle cx="12" cy="7" r="4"/><path d="M3 22v-3a9 9 0 0 1 18 0v3z"/>'};
    return `<svg class="atlas-doc-pict" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${desenhos[tipo]||''}</svg>`;
  }
  // Referência de apresentação: o código original continua no documento e no banco.
  function referenciaRomaneio(doc){
    const id=Number(doc?.id);
    return ["RP","PED"].includes(doc?.tipo) && Number.isSafeInteger(id) && id>0
      ? `${doc.tipo}-${id}` : "";
  }
  function cabecalhoDocumento(doc){
    return `<header class="atlas-doc-brandbar"><div class="atlas-doc-mark"><strong>BDR</strong><small>LOGÍSTICA PATRIMONIAL</small></div>
      <div class="atlas-doc-name"><b>ROMANEIO DE</b><strong>TRANSFERÊNCIA PATRIMONIAL</strong></div></header>
      <div class="atlas-doc-stats"><div>${iconeDocumento('remessa')}<div><small>Remessa</small><b>${esc(referenciaRomaneio(doc))}</b></div></div><div>${iconeDocumento('data')}<div><small>Data / Hora</small><b>${dataHoraBR(doc.data)}</b></div></div>
      <div>${iconeDocumento('situacao')}<div><small>Situação</small><b>${esc(formatoStatus(doc.status))}</b></div></div></div>
      <div class="atlas-doc-partes"><section><h3>${iconeDocumento('local')} Origem</h3>${htmlDadosParte(doc.empOrig,doc.dadosOrigem,doc.origem,doc.enderecoOrigem)}</section>
      <section><h3>${iconeDocumento('local')} Destino</h3>${htmlDadosParte(doc.empDest,doc.dadosDestino,doc.destino,doc.enderecoDestino)}</section>
      <section class="atlas-doc-responsavel"><h3>${iconeDocumento('pessoa')} Responsável pela saída</h3><b title="${esc(doc.responsavel)}">${esc(nomeResponsavel(doc))||'—'}</b>${doc.responsavelEmail?`<small class="atlas-doc-email">${esc(doc.responsavelEmail)}</small>`:''}</section></div>
      <div class="atlas-doc-transport"><div><small>Motorista</small><b>${esc(doc.motorista)||'Não informado'}</b></div><div><small>Placa</small><b>${esc(doc.placa)||'—'}</b></div><div><small>Transportadora / veículo</small><b>${esc(doc.transportadora)||'Não informado'}</b></div><div><small>Tipo</small><b>Transferência patrimonial</b></div></div>`;
  }
  function numeroItens(doc){return doc.items.reduce((n,x)=>n+num(x.qtd),0);}

  // RP piloto: decisão do Fiscal e documentação dentro do próprio romaneio.
  // O banco valida a identidade, a obra, a empresa e cada transição.
  let rpFiscalBusy=false, rpFiscalRevisar=false;
  function rpFiscalPainel(doc){
    const f=doc?.rpFiscal;if(!f)return '';
    const pendente=f.pode_decidir===true&&['ANALISE_FISCAL','AGUARDANDO_NFE'].includes(upper(doc.status));
    const anexado=f.tem_pdf===true&&['NFE_EMITIDA','PDF_TESTE'].includes(f.decisao),teste=f.decisao==='PDF_TESTE';
    if(!pendente&&!anexado&&!f.pode_saida)return '';
    const btn=(icone,rotulo,acao,classe='atlas-rp-secondary')=>`<button class="${classe}" type="button" onclick="${acao}"><i class="fa-solid ${icone}" aria-hidden="true"></i> ${rotulo}</button>`;
    const emAnalise=pendente&&upper(doc.status)==='ANALISE_FISCAL';
    const abrir=pendente||anexado;
    let html='<div class="atlas-rp-tools">';
    if(abrir)html+=`<button class="atlas-rp-trigger${emAnalise?' atlas-rp-trigger-analise':''}" id="atlasRPTrigger" type="button" data-state="${anexado?(teste?'test':'attached'):'pending'}" aria-expanded="false" aria-controls="atlasRPPanel" onclick="AtlasRomaneio.rpFiscalToggle()"><i class="fa-solid ${anexado?'fa-file-pdf':(emAnalise?'fa-file-circle-check':'fa-paperclip')}" aria-hidden="true"></i> ${anexado?(teste?'PDF anexado':'NF-e anexada'):(emAnalise?'Análise Fiscal':'Anexar NF-e')}${(anexado||emAnalise)?' <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>':''}</button>`;
    if(f.pode_saida===true)html+=btn('fa-truck','Confirmar saída','AtlasRomaneio.rpFiscalSaida()','atlas-rp-dispatch');
    html+='</div>';
    if(!abrir)return html;
    const arquivo=(tipo,rotulo,accept,icone,placeholder)=>`<div class="atlas-rp-file">
      <strong>${rotulo}</strong><label class="atlas-rp-file-picker"><i class="fa-solid ${icone}" aria-hidden="true"></i><span id="atlasRP${tipo}Nome">${placeholder}</span><input id="atlasRP${tipo}" aria-label="${tipo==='Pdf'?'DANFE PDF obrigatório':'XML opcional'}" type="file" accept="${accept}" onchange="AtlasRomaneio.rpFiscalArquivoMudou(this,'${tipo}')"></label>
      ${tipo==='Pdf'?'<button id="atlasRPPrevia" type="button" class="atlas-rp-file-preview" aria-label="Visualizar PDF selecionado" title="Visualizar PDF selecionado" onclick="AtlasRomaneio.rpFiscalPrevia()" hidden><i class="fa-solid fa-eye" aria-hidden="true"></i></button>':''}
      <button id="atlasRP${tipo}Limpar" type="button" class="atlas-rp-file-clear" aria-label="Remover ${tipo==='Pdf'?'PDF':'XML'}" title="Remover arquivo" onclick="AtlasRomaneio.rpFiscalLimpar('${tipo}')" hidden><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    </div>`;
    html+=`<section id="atlasRPPanel" class="atlas-rp-panel${emAnalise?' atlas-rp-compact':''}" role="dialog" aria-labelledby="atlasRPPanelTitle" hidden>
      <header class="atlas-rp-panel-head"><div><h2 id="atlasRPPanelTitle">${anexado?'Documentação anexada':(emAnalise?'Análise Fiscal':'Anexar NF-e')}</h2><small>${esc(referenciaRomaneio(doc))}</small></div><button type="button" class="atlas-doc-close" aria-label="Fechar documentação" onclick="AtlasRomaneio.rpFiscalToggle(false)"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></header>
      <div class="atlas-rp-panel-body">`;
    if(anexado){
      html+=`<div class="atlas-rp-panel-doc"><i class="fa-solid fa-file-pdf" aria-hidden="true"></i><div><b>${teste?'PDF anexado':('DANFE · NF-e '+esc(f.numero_nfe||'—'))}</b><small>${f.tem_xml&&!teste?'PDF e XML':'PDF'}</small></div></div>`;
      html+=btn('fa-eye',teste?'Visualizar / imprimir PDF':'Visualizar / imprimir DANFE','AtlasRomaneio.visualizarFiscalAtual()');
      html+=btn('fa-download','Baixar PDF',"AtlasRomaneio.rpFiscalBaixar('PDF')");
      if(!teste&&f.tem_xml)html+=btn('fa-file-code','Baixar XML',"AtlasRomaneio.rpFiscalBaixar('XML')");
      if(teste)html+='<p class="atlas-rp-panel-disclaimer">Documento de teste, sem validade fiscal.</p>';
      else if(f.conferencia_manual)html+='<p class="atlas-rp-panel-note">Conferência manual, sem validação oficial na SEFAZ.</p>';
    }else if(emAnalise){
      html+=`<div class="atlas-rp-fiscal-opcoes"><button type="button" class="atlas-rp-fiscal-card" onclick="AtlasRomaneio.rpFiscalAcao('EXIGIR')"><i class="fa-solid fa-file-lines" aria-hidden="true"></i><b>Necessita NF-e</b><small>Encaminhar para emissão da nota fiscal.</small></button><button type="button" class="atlas-rp-fiscal-card" onclick="AtlasRomaneio.rpFiscalAcao('DISPENSAR')"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><b>Não necessita NF-e</b><small>Registrar a dispensa e liberar para expedição.</small></button></div><p id="atlasRPFeedback" class="atlas-rp-feedback" role="status" aria-live="polite" hidden></p><button id="atlasRPAtualizar" class="atlas-rp-secondary" type="button" onclick="AtlasRomaneio.atualizarAssinaturas()" hidden>Atualizar documento</button>`;
    }else if(f.central_fiscal_habilitada===true){
      html+=arquivo('Pdf','DANFE (PDF) *','.pdf,application/pdf','fa-file-pdf','Selecionar PDF')
        +arquivo('Xml','XML da NF-e <small>(opcional)</small>','.xml,application/xml,text/xml','fa-file-code','Selecionar XML');
      if(f.permite_pdf_teste===true)html+='<p class="atlas-rp-panel-note">Sem XML e sem dados fiscais, Anexar e liberar confirma um PDF fictício, sem validade fiscal, exclusivamente para teste. Para nota real, informe os dados abaixo ou selecione o XML.</p>';
      html+=`<details class="atlas-rp-details" id="atlasRPDados"><summary>Dados da NF-e <small>(sem XML)</small></summary><div class="atlas-rp-fiscal-dados">
       <label>Número<input id="atlasRPNfeNumero" inputmode="numeric" maxlength="9"></label>
       <label>Série<input id="atlasRPNfeSerie" inputmode="numeric" maxlength="3"></label>
       <label class="atlas-rp-fiscal-chave">Chave de acesso<input id="atlasRPNfeChave" inputmode="numeric" maxlength="44"></label></div><p class="atlas-rp-panel-note">O PDF ou XML preenche os dados automaticamente quando possível. Confira os dados antes de liberar.</p></details>
       <p id="atlasRPFeedback" class="atlas-rp-feedback" role="status" aria-live="polite" hidden></p><button id="atlasRPAtualizar" class="atlas-rp-secondary" type="button" onclick="AtlasRomaneio.atualizarAssinaturas()" hidden>Atualizar documento</button>`;
    }else html+='<p class="atlas-rp-panel-disclaimer">A Central de Arquivos ainda não está habilitada para esta remessa.</p>';
    html+='</div>';
    if(pendente&&!emAnalise){
      html+='<footer class="atlas-rp-panel-footer">';
      if(f.central_fiscal_habilitada===true)html+='<p class="atlas-rp-panel-note">Ao anexar e liberar, você confirma que o documento corresponde ao romaneio e que os dados fiscais informados foram conferidos. Sem validação oficial na SEFAZ.</p>';
      if(f.central_fiscal_habilitada===true)html+=`<button id="atlasRPSubmit" class="atlas-rp-primary" type="button" onclick="AtlasRomaneio.rpFiscalAcao('ANEXAR')"><i class="fa-solid fa-paperclip" aria-hidden="true"></i> Anexar e liberar</button>`;
      html+=`<button id="atlasRPDispensar" class="atlas-rp-secondary" type="button" onclick="AtlasRomaneio.rpFiscalAcao('DISPENSAR')"><i class="fa-solid fa-check" aria-hidden="true"></i> Dispensar NF-e</button></footer>`;
    }
    return html+'</section>';
  }
  function rpFiscalToggle(forcar,restaurarFoco=true){
    const painel=document.getElementById('atlasRPPanel'),botao=document.getElementById('atlasRPTrigger');
    if(!painel||!botao||rpFiscalBusy)return;
    const abrir=typeof forcar==='boolean'?forcar:painel.hidden;
    if(abrir){
      const topo=Math.max(8,Math.min(botao.getBoundingClientRect().bottom+8,global.innerHeight-290));
      const rect=botao.getBoundingClientRect();
      const compacto=painel.classList.contains('atlas-rp-compact');
      painel.style.setProperty('--atlas-rp-top',(compacto?Math.max(8,Math.min(rect.bottom+4,global.innerHeight-90)):topo)+'px');
      if(compacto){painel.style.setProperty('--atlas-rp-width',rect.width+'px');painel.style.setProperty('--atlas-rp-right',Math.max(0,global.innerWidth-rect.right)+'px');}
      document.querySelectorAll('.atlas-doc-toolbar-menu[open]').forEach(x=>x.open=false);
    }
    painel.hidden=!abrir;botao.setAttribute('aria-expanded',String(abrir));
    if(abrir)painel.querySelector(painel.classList.contains('atlas-rp-compact')?'.atlas-rp-fiscal-card':'button')?.focus();else if(restaurarFoco)botao.focus();
  }
  function rpFiscalFeedback(msg='',kind='warning'){
    const el=document.getElementById('atlasRPFeedback');if(!el)return;
    el.textContent=msg;el.dataset.kind=kind;el.hidden=!msg;
  }
  function rpFiscalStatus(doc){
    if(!doc?.rpFiscal)return '';
    const estado=upper(doc.status);
    return `<strong class="atlas-rp-fiscal-status" data-etapa="${esc(estado)}">${esc(({AGUARDANDO_EXPEDICAO:'LIBERADO',AGUARDANDO_NFE:'AGUARDANDO NF-E',ANALISE_FISCAL:'ANÁLISE FISCAL',EM_TRANSITO:'EM TRÂNSITO'})[estado]||formatoStatus(estado).toUpperCase())}</strong>`;
  }
  function rpFiscalResumoImpresso(doc){
    const f=doc?.rpFiscal;
    if(!f)return '';
    const aprovado=['DISPENSADA','NFE_EMITIDA','PDF_TESTE'].includes(f.decisao);
    if(!aprovado)return '<section class="atlas-rp-fiscal-print atlas-rp-fiscal-pendente"><b>NÃO LIBERADO PARA TRANSPORTE</b><p>'+esc(formatoStatus(doc.status))+' · Documentação fiscal pendente.</p></section>';
    if(f.decisao==='PDF_TESTE')return '<section class="atlas-rp-fiscal-print"><b>OPERAÇÃO DE TESTE — SEM VALIDADE FISCAL</b><p>PDF anexado sem validação de NF-e. Liberação de teste por '+esc(f.fiscal_nome||'—')+' · '+esc(dataHoraBR(f.decidido_em))+'</p></section>';
    return '<section class="atlas-rp-fiscal-print"><b>Liberação fiscal · '+(f.decisao==='DISPENSADA'?'NF-e dispensada':'NF-e vinculada')+'</b><p>Aprovação autenticada: '+esc(f.fiscal_nome||'—')+' · '+esc(dataHoraBR(f.decidido_em))+'</p>'
      +(f.decisao==='NFE_EMITIDA'?'<p>NF-e '+esc(f.numero_nfe)+' · Série '+esc(f.serie_nfe)+' · Chave '+esc(f.chave_nfe)+'</p>':'')+(f.conferencia_manual?'<p>Conferência manual do fiscal; XML não anexado.</p>':'')+'</section>';
  }
  function rpFiscalBotoes(desabilitar){
    document.querySelectorAll('#atlasRPFiscalPainel button,#atlasRPFiscalPainel input,#bdrRomaneioFiscal .atlas-doc-toolbar-actions > button').forEach(b=>{
      if(desabilitar){b.dataset.rpFiscalDisabled=b.disabled?'1':'0';b.disabled=true;}
      else if(b.dataset.rpFiscalDisabled!==undefined){b.disabled=b.dataset.rpFiscalDisabled==='1';delete b.dataset.rpFiscalDisabled;}
    });
    const revisar=document.getElementById('atlasRPAtualizar'),dispensar=document.getElementById('atlasRPDispensar');
    if(revisar)revisar.hidden=!rpFiscalRevisar;
    if(dispensar)dispensar.disabled=desabilitar||rpFiscalRevisar;
    const submit=document.getElementById('atlasRPSubmit');
    if(submit){submit.disabled=desabilitar||rpFiscalRevisar;submit.textContent=desabilitar?'Anexando…':rpFiscalRevisar?'Atualize o documento':'Anexar e liberar';submit.setAttribute('aria-busy',String(desabilitar));}
  }
  const RP_API='https://arquivos.sathtech.com.br/api/fiscal/rp';
  const RP_MAX_PDF=10*1024*1024,RP_MAX_XML=2*1024*1024;
  async function rpFiscalCacheSeguro(){
    // Versões antigas do SW armazenavam GET autenticado. Não buscar documentos
    // enquanto a proteção do novo SW não estiver ativa.
    const controller=global.navigator?.serviceWorker?.controller;
    if(!controller)return;
    const seguro=await new Promise(resolve=>{
      const ch=new MessageChannel();
      const fim=v=>{clearTimeout(timer);ch.port1.close();resolve(v);};
      const timer=setTimeout(()=>fim(false),1500);
      ch.port1.onmessage=e=>fim(e.data?.fiscalCacheSeguro===true);
      try{controller.postMessage({type:'BDR_FISCAL_CACHE_SEGURO'},[ch.port2]);}catch(_){fim(false);}
    });
    if(!seguro)throw new Error('Atualize o aplicativo e recarregue a página antes de acessar os documentos fiscais.');
  }
  async function rpFiscalApi(id,metodo,body,tipo){
    await rpFiscalCacheSeguro();
    const {data,error}=await db().auth.getSession();
    const token=data?.session?.access_token;
    if(error||!token)throw new Error('Entre novamente com acesso seguro.');
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),120000);
    try{
      const resp=await fetch(RP_API+'/'+id+(tipo?'/'+tipo:''),{
        method:metodo,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/octet-stream'}:{})},
        body,cache:'no-store',credentials:'omit',redirect:'error',signal:ctrl.signal
      });
      if(!resp.ok){
        const msg=await resp.json().catch(()=>null);
        throw new Error(msg?.error||'Central fiscal indisponível. Confira o status da remessa e tente novamente.');
      }
      if(metodo==='GET'){
        const bytes=await resp.arrayBuffer();
        return new Blob([bytes],{type:tipo==='PDF'?'application/pdf':'application/xml'});
      }
      const resultado=await resp.json();
      if(resultado?.ok!==true)throw new Error('Confirmação da Central não recebida. Reabra a remessa.');
      return resultado;
    }catch(e){
      if(e.name==='AbortError'||e instanceof TypeError)throw new Error('Não foi possível comunicar com o servidor. Reabra a remessa antes de repetir.');
      throw e;
    }finally{clearTimeout(timer);}
  }
  function rpFiscalPacote(dados,pdf,xml){
    const header=new TextEncoder().encode(JSON.stringify({...dados,pdfBytes:pdf.size,xmlBytes:xml?.size||0}));
    const n=new Uint8Array(4);new DataView(n.buffer).setUint32(0,header.length);
    return new Blob([n,header,pdf,...(xml?[xml]:[])],{type:'application/octet-stream'});
  }
  function rpFiscalCampos(){
    return {numero:document.getElementById('atlasRPNfeNumero')?.value.trim()||'',
      serie:document.getElementById('atlasRPNfeSerie')?.value.trim()||'',
      chave:document.getElementById('atlasRPNfeChave')?.value.trim()||''};
  }
  function rpFiscalValidarCampos(campos){
    const {numero,serie,chave}=campos;
    if(!/^[0-9]{1,9}$/.test(numero)||Number(numero)<1||!/^[0-9]{1,3}$/.test(serie)||!/^[0-9]{44}$/.test(chave))
      throw new Error('Informe número, série e chave de acesso com 44 dígitos.');
    if(chave.slice(20,22)!=='55'||Number(chave.slice(22,25))!==Number(serie)||Number(chave.slice(25,34))!==Number(numero))
      throw new Error('Número, série e chave de NF-e não correspondem.');
    let soma=0,peso=2;
    for(let i=42;i>=0;i--){soma+=Number(chave[i])*peso;peso=peso===9?2:peso+1;}
    const dv=11-soma%11;
    if(Number(chave[43])!==(dv>=10?0:dv))throw new Error('Dígito verificador da chave de NF-e inválido.');
    return campos;
  }
  async function rpFiscalLerXml(arquivo){
    if(!arquivo?.size||arquivo.size>RP_MAX_XML)throw new Error('Selecione um XML de até 2 MiB.');
    const texto=await arquivo.text();
    if(/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(texto)||texto.includes('\0'))throw new Error('XML contém declaração não permitida.');
    const xml=new DOMParser().parseFromString(texto,'application/xml');
    if(xml.querySelector('parsererror'))throw new Error('XML inválido.');
    const ns='http://www.portalfiscal.inf.br/nfe';
    const filho=(el,n)=>{const a=[...(el?.children||[])].filter(x=>x.namespaceURI===ns&&x.localName===n);if(a.length!==1)throw new Error('XML não contém uma NF-e processada coerente.');return a[0];};
    const raiz=xml.documentElement;
    if(raiz.localName!=='nfeProc'||raiz.namespaceURI!==ns)throw new Error('Selecione o XML processado da NF-e.');
    const inf=filho(filho(raiz,'NFe'),'infNFe'),ide=filho(inf,'ide'),prot=filho(filho(raiz,'protNFe'),'infProt');
    const dado=(el,n)=>filho(el,n).textContent.trim();
    const campos=rpFiscalValidarCampos({numero:dado(ide,'nNF'),serie:dado(ide,'serie'),chave:dado(prot,'chNFe')});
    if(inf.getAttribute('Id')!=='NFe'+campos.chave||!['100','150'].includes(dado(prot,'cStat')))throw new Error('XML sem protocolo de autorização coerente.');
    return campos;
  }
  function rpFiscalPreencherCampos(campos={}){
    for(const [id,chave] of [['atlasRPNfeNumero','numero'],['atlasRPNfeSerie','serie'],['atlasRPNfeChave','chave']]){
      const el=document.getElementById(id);if(el)el.value=campos[chave]||'';
    }
  }
  async function rpFiscalImportarXml(input){
    const arquivo=input?.files?.[0];if(!arquivo)return;
    try{
      const campos=await rpFiscalLerXml(arquivo);
      if(input.files?.[0]!==arquivo||!input.isConnected||rpFiscalBusy)return;
      rpFiscalPreencherCampos(campos);
      rpFiscalFeedback();
    }catch(e){if(input.files?.[0]===arquivo&&input.isConnected&&!rpFiscalBusy)rpFiscalFeedback('XML: '+e.message,'error');}
  }
  let rpLeituraPdf = null;
  async function rpFiscalImportarPdf(input){
    const arquivo=input?.files?.[0];if(!arquivo)return;
    const xml=()=>document.getElementById('atlasRPXml')?.files?.[0];
    const atual=()=>input.isConnected&&input.files?.[0]===arquivo&&!xml();
    rpFiscalFeedback('Lendo dados da NF-e…','busy');
    try{
      await rpFiscalValidarPdf(arquivo);
      const leitor=await import('./fiscal/danfeLeitor.mjs?v=1');
      const campos=rpFiscalValidarCampos(await leitor.lerDanfe(arquivo));
      if(!atual())return;
      rpFiscalPreencherCampos(campos);
      rpFiscalFeedback('Dados extraídos do PDF. Confira antes de liberar.','success');
    }catch(e){if(atual()){
      const dados=document.getElementById('atlasRPDados');if(dados)dados.open=true;
      rpFiscalFeedback('Não foi possível identificar a chave automaticamente. Confira os dados manualmente ou selecione o XML.');
    }}
  }
  function rpFiscalIniciarPdf(input){
    const promessa=rpFiscalImportarPdf(input);
    rpLeituraPdf=promessa;
    promessa.finally(()=>{if(rpLeituraPdf===promessa)rpLeituraPdf=null;});
  }
  function rpFiscalArquivoMudou(input,tipo){
    if(!['Pdf','Xml'].includes(tipo)||rpFiscalBusy)return;
    const arquivo=input?.files?.[0];
    const nome=document.getElementById('atlasRP'+tipo+'Nome'),limpar=document.getElementById('atlasRP'+tipo+'Limpar');
    if(nome)nome.textContent=arquivo?.name||(tipo==='Pdf'?'Selecionar PDF':'Selecionar XML');
    if(limpar)limpar.hidden=!arquivo;
    if(tipo==='Pdf'){const previa=document.getElementById('atlasRPPrevia');if(previa)previa.hidden=!arquivo;}
    rpFiscalFeedback();
    if(tipo==='Xml'){
      rpFiscalPreencherCampos();
      if(arquivo)void rpFiscalImportarXml(input);
      else if(document.getElementById('atlasRPPdf')?.files?.[0])rpFiscalIniciarPdf(document.getElementById('atlasRPPdf'));
    }else if(!document.getElementById('atlasRPXml')?.files?.[0]){
      rpFiscalPreencherCampos();
      if(arquivo)rpFiscalIniciarPdf(input);
    }
  }
  function rpFiscalLimpar(tipo){
    if(!['Pdf','Xml'].includes(tipo)||rpFiscalBusy)return;
    const input=document.getElementById('atlasRP'+tipo);if(!input)return;
    input.value='';rpFiscalArquivoMudou(input,tipo);
  }
  async function rpFiscalValidarPdf(pdf){
    if(!pdf?.size||pdf.size>RP_MAX_PDF)throw new Error('Selecione um DANFE PDF de até 10 MiB.');
    const inicio=await pdf.slice(0,8).text(),fim=await pdf.slice(Math.max(0,pdf.size-1024)).text();
    if(!/^%PDF-\d\.\d/.test(inicio)||!/%%EOF\s*$/.test(fim))throw new Error('DANFE PDF inválido.');
  }
  function rpFiscalPrevia(){
    const ap=document.getElementById('atlasRPPdf')?.files?.[0];
    if(!ap||ap.size<1||ap.size>RP_MAX_PDF)return aviso('Selecione um DANFE PDF de até 10 MiB.');
    const aba=global.open('about:blank','_blank');if(!aba)return aviso('Permita popups para visualizar o PDF.');
    aba.opener=null;
    const url=URL.createObjectURL(new Blob([ap],{type:'application/pdf'}));
    try{aba.location.replace(url);}catch(e){URL.revokeObjectURL(url);aba.close();return aviso('Prévia indisponível.');}
    const timer=setInterval(()=>{if(aba.closed){clearInterval(timer);URL.revokeObjectURL(url);}},1000);
  }
  // A confirmação local e o aviso Realtime podem chegar em qualquer ordem.
  // O registro vive na shell (mesma origem) e vale só para a ação, usuário e RP.
  function rpConfirmacaoLocal(doc,tipo){
    const uid=Number(usuarioAtual()?.id||usuarioAtual()?.usuario_id||0),rid=Number(doc?.id);
    if(!uid||!rid)return ()=>{};
    let host=global;
    try{if(global.parent&&global.parent!==global&&global.parent.document)host=global.parent;}catch(_){}
    const mapa=host.__atlasRPConfirmacoesLocais||(host.__atlasRPConfirmacoesLocais=new Map());
    const agora=Date.now();
    for(const [k,v] of mapa)if(v.ate<=agora)mapa.delete(k);
    const chave=uid+':'+rid+':'+tipo,registro={ate:agora+60000};
    mapa.set(chave,registro);
    return sucesso=>{
      if(mapa.get(chave)!==registro)return;
      if(sucesso)registro.ate=Date.now()+30000;
      else mapa.delete(chave);
    };
  }
  async function rpFiscalAtualizar(doc,mensagem){
    try{
      if(documentoAtual===doc)await abrirRemessa(doc.id);
      if(typeof global.carregarTudo==='function')await global.carregarTudo();
    }catch(e){rpFiscalRevisar=true;aviso(mensagem+' Atualize o documento para visualizar o novo status.');return;}
    avisoSucesso(mensagem);
  }
  async function rpFiscalAcao(acao){
    const doc=documentoAtual;
    if(rpFiscalBusy||rpFiscalRevisar||!doc?.rpFiscal?.pode_decidir||!['ANEXAR','DISPENSAR','EXIGIR'].includes(acao)
      ||!['ANALISE_FISCAL','AGUARDANDO_NFE'].includes(upper(doc.status)))return;
    if(acao==='ANEXAR'&&rpLeituraPdf){rpFiscalFeedback('Aguarde a leitura do PDF e confira os dados antes de liberar.','busy');return;}
    if(fiscalMudou()){rpFiscalFeedback('Salve os valores fiscais antes de continuar.');return aviso('Salve a conferência dos valores fiscais antes de continuar.');}
    rpFiscalBusy=true;rpFiscalBotoes(true);
    let concluirAviso=null,envioIniciado=false,exigencia=false,modo=acao;
    try{
      if(acao==='EXIGIR'){
        if(upper(doc.status)!=='ANALISE_FISCAL')return;
        if(!await confirmarRomaneio('Necessita NF-e','Confirma que esta movimentação necessita de NF-e? O romaneio aguardará a emissão.','Confirmar exigência')||documentoAtual!==doc)return;
        if(fiscalMudou())throw new Error('Salve os valores fiscais antes de continuar.');
        envioIniciado=true;
        const {error}=await db().rpc('atlas_rp_piloto_decidir',{p_id:doc.id,p_acao:'EXIGIR',p_xml:null,p_pdf:null});
        if(error)throw error;
        await rpFiscalAtualizar(doc,'Exigência registrada. Aguardando NF-e.');
        return;
      }
      if(acao==='ANEXAR'){
        if(doc.rpFiscal.central_fiscal_habilitada!==true)throw new Error('Central de Arquivos não habilitada para esta remessa.');
        const ax=document.getElementById('atlasRPXml')?.files?.[0],ap=document.getElementById('atlasRPPdf')?.files?.[0];
        rpFiscalFeedback('Conferindo arquivos…','busy');
        await rpFiscalValidarPdf(ap);
        let campos=ax?await rpFiscalLerXml(ax):rpFiscalCampos();
        if(ax)rpFiscalPreencherCampos(campos);
        // Uma única ação para todos. Somente o escopo autorizado pode confirmar
        // explicitamente um PDF fictício sem XML e sem dados de NF-e.
        const semDados=!campos.numero&&!campos.serie&&!campos.chave;
        modo=doc.rpFiscal.permite_pdf_teste===true&&!ax&&semDados?'PDF_TESTE':'VINCULAR';
        if(modo==='PDF_TESTE')campos={numero:null,serie:null,chave:null};
        else{
          try{rpFiscalValidarCampos(campos);}
          catch(e){const dados=document.getElementById('atlasRPDados');if(dados)dados.open=true;throw e;}
        }
        rpFiscalFeedback();
        // O botão Anexar e liberar é a confirmação explícita, com aviso no painel.
        if(documentoAtual!==doc)return;
        if(fiscalMudou())throw new Error('Salve os valores fiscais antes de continuar.');
        // Pré-verificação do ambiente e da sessão ANTES de registrar a exigência.
        await rpFiscalCacheSeguro();
        const sessao=await db().auth.getSession();
        if(sessao.error||!sessao.data?.session?.access_token)throw new Error('Entre novamente com acesso seguro.');
        const atual=await db().rpc('atlas_rp_piloto_ler',{p_id:doc.id});
        if(atual.error)throw atual.error;
        const f=atual.data,estado=upper(f?.remessa?.status);
        if(!f?.pode_decidir||f.central_fiscal_habilitada!==true||!['ANALISE_FISCAL','AGUARDANDO_NFE'].includes(estado)
          ||(modo==='PDF_TESTE'&&f.permite_pdf_teste!==true)||documentoAtual!==doc){rpFiscalRevisar=true;throw new Error('A remessa ou autorização mudou. Atualize o documento antes de continuar.');}
        if(estado==='ANALISE_FISCAL'||f.decisao!=='EXIGE_NFE'){
          rpFiscalFeedback('Registrando a exigência fiscal…','busy');
          envioIniciado=true;
          const r=await db().rpc('atlas_rp_piloto_decidir',{p_id:doc.id,p_acao:'EXIGIR',p_xml:null,p_pdf:null});
          if(r.error)throw r.error;
          exigencia=true;
        }
        concluirAviso=rpConfirmacaoLocal(doc,'ROMANEIO_RP_LIBERADO');
        envioIniciado=true;
        rpFiscalFeedback('Enviando documentos e aguardando confirmação do servidor…','busy');
        await rpFiscalApi(doc.id,'POST',rpFiscalPacote({acao:modo,confirmado:true,...campos},ap,ax));
      }else{
        if(!await confirmarRomaneio('Dispensar NF-e','Confirma a dispensa de NF-e e a liberação fiscal deste romaneio em seu nome?','Assinar e liberar')||documentoAtual!==doc)return;
        concluirAviso=rpConfirmacaoLocal(doc,'ROMANEIO_RP_LIBERADO');
        envioIniciado=true;
        const {error}=await db().rpc('atlas_rp_piloto_decidir',{p_id:doc.id,p_acao:'DISPENSAR',p_xml:null,p_pdf:null});
        if(error)throw error;
      }
      concluirAviso?.(true);
      rpFiscalFeedback('Operação confirmada pelo servidor. Atualizando romaneio…','busy');
      await rpFiscalAtualizar(doc,modo==='PDF_TESTE'?'PDF anexado. Romaneio liberado exclusivamente para teste.':'Romaneio liberado. Solicitante notificado.');
    }catch(e){
      concluirAviso?.(false);
      // Em falha de rede a operação pode ter sido confirmada no servidor.
      // Não permita outro envio com estado antigo nem anuncie liberação.
      if(envioIniciado)rpFiscalRevisar=true;
      const mensagem=(e.message||String(e))+(envioIniciado?' Atualize o documento antes de repetir.'+(exigencia?' A exigência fiscal foi registrada; confira o status da remessa.':''):'');
      rpFiscalFeedback(mensagem,envioIniciado?'error':'warning');avisoSucesso(mensagem,true,envioIniciado);
    }finally{
      rpFiscalBusy=false;rpFiscalBotoes(false);
      const feedback=document.getElementById('atlasRPFeedback');
      if(feedback?.dataset.kind==='busy')rpFiscalFeedback();
    }
  }
  // Mesmo download autenticado para o romaneio e os detalhes da remessa.
  async function obterArquivoRPFiscal(id,f,tipo){
    id=Number(id);tipo=upper(tipo);
    if(!Number.isSafeInteger(id)||id<1||!['NFE_EMITIDA','PDF_TESTE'].includes(f?.decisao)||!['PDF','XML'].includes(tipo)||(f.decisao==='PDF_TESTE'&&tipo!=='PDF'))throw new Error('Documento fiscal não disponível.');
    if(tipo==='PDF'&&!f.tem_pdf||tipo==='XML'&&!f.tem_xml)throw new Error('Documento fiscal não disponível.');
    let blob;
    if(f.ambiente_arquivos){
      blob=await rpFiscalApi(id,'GET',undefined,tipo);
    }else{
      const {data,error}=await db().rpc('atlas_rp_piloto_arquivo',{p_id:id,p_tipo:tipo});
      if(error)throw error;
      if(!data)throw new Error('Arquivo não localizado.');
      const bytes=tipo==='PDF'?Uint8Array.from(atob(data),c=>c.charCodeAt(0)):data;
      blob=new Blob([bytes],{type:tipo==='PDF'?'application/pdf':'application/xml'});
    }
    const nome=f.decisao==='PDF_TESTE'?'RP-'+id+'-DOCUMENTO-TESTE.pdf':'RP-'+id+'-NFe-'+f.numero_nfe+(tipo==='PDF'?'-DANFE.pdf':'.xml');
    return {blob,nome};
  }
  function baixarBlobRP({blob,nome}){
    const url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=nome;
    document.body.appendChild(link);
    try{link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  }
  async function baixarArquivoRPFiscal(id,f,tipo){
    baixarBlobRP(await obterArquivoRPFiscal(id,f,tipo));
  }
  async function obterDocumentoRemessa(id,tipo){
    id=Number(id);tipo=upper(tipo);
    if(!Number.isSafeInteger(id)||id<1||!['PDF','XML'].includes(tipo))throw new Error('Documento inválido.');
    const {data,error}=await db().rpc('atlas_rp_piloto_ler',{p_id:id});
    if(error)throw error;
    if(!data||(tipo==='PDF'&&data.tem_pdf!==true)||(tipo==='XML'&&data.tem_xml!==true))throw new Error('Documento não disponível para esta remessa.');
    return obterArquivoRPFiscal(id,data,tipo);
  }
  async function baixarDocumentoRemessa(id,tipo){
    baixarBlobRP(await obterDocumentoRemessa(id,tipo));
  }
  // Aba aberta pelo clique, antes de qualquer await, para evitar o bloqueio de popups.
  async function visualizarDocumentoRemessa(id,aba){
    if(!aba||aba.closed)throw new Error('Permita a abertura de uma nova aba para visualizar o PDF.');
    const {blob}=await obterDocumentoRemessa(id,'PDF');
    if(aba.closed)return;
    const url=URL.createObjectURL(blob);
    try{aba.location.replace(url);}
    catch(e){URL.revokeObjectURL(url);throw e;}
    const timer=setInterval(()=>{if(aba.closed){clearInterval(timer);URL.revokeObjectURL(url);}},1000);
  }
  async function visualizarFiscalAtual(){
    const doc=documentoAtual;
    if(!doc||doc.tipo!=='RP')return;
    const aba=global.open('about:blank','_blank');
    if(!aba)return aviso('Permita popups para visualizar o PDF.');
    try{aba.opener=null;await visualizarDocumentoRemessa(doc.id,aba);}
    catch(e){try{aba.close();}catch(_){}aviso('Não foi possível visualizar o documento: '+(e.message||e));}
  }
  async function rpFiscalBaixar(tipo){
    const doc=documentoAtual;
    if(rpFiscalBusy||!['NFE_EMITIDA','PDF_TESTE'].includes(doc?.rpFiscal?.decisao)||!['PDF','XML'].includes(tipo)||(doc.rpFiscal.decisao==='PDF_TESTE'&&tipo!=='PDF'))return;
    rpFiscalBusy=true;rpFiscalBotoes(true);
    try{await baixarArquivoRPFiscal(doc.id,doc.rpFiscal,tipo);}
    catch(e){aviso('Não foi possível baixar a documentação: '+(e.message||e));}
    finally{rpFiscalBusy=false;rpFiscalBotoes(false);}
  }
  async function rpFiscalSaida(){
    const doc=documentoAtual;
    if(rpFiscalBusy||!doc?.rpFiscal?.pode_saida)return;
    rpFiscalBusy=true;rpFiscalBotoes(true);
    if(!await confirmarRomaneio('Confirmar saída','Confirma que o transporte está saindo da obra de origem com os patrimônios e documentos?','Confirmar saída')||documentoAtual!==doc){rpFiscalBusy=false;rpFiscalBotoes(false);return;}
    const concluirAviso=rpConfirmacaoLocal(doc,'PATRIMONIO_TRANSFERENCIA_EM_TRANSITO');
    try{
      const {error}=await db().rpc('atlas_rp_piloto_saida',{p_id:doc.id});
      if(error)throw error;
      concluirAviso(true);
      await rpFiscalAtualizar(doc,'Saída confirmada. Remessa em trânsito.');
    }catch(e){concluirAviso(false);aviso('Não foi possível confirmar a saída: '+(e.message||e));}
    finally{rpFiscalBusy=false;rpFiscalBotoes(false);}
  }

  function docImpressao(doc){
    return `<div class="atlas-doc-printable">${cabecalhoDocumento(doc)}${rpFiscalResumoImpresso(doc)}${docTabela(doc)}
      <div class="atlas-doc-print-signatures"><h3>Assinaturas da transferência</h3><div class="atlas-doc-print-sign-grid">${assinaturaImpressao('SAIDA','Responsável pela saída')}${assinaturaImpressao('MOTORISTA','Motorista / transportador')}<div class="atlas-doc-qr-place"><img id="atlasDocQr" alt="QR Code para consultar a remessa" style="display:none"><small>Consulte a remessa</small></div></div>${assinaturaContexto(doc)}</div>
    </div>`;
  }
  function docAssinaturas(doc){
    const a=assinaturaDo('SAIDA'),m=assinaturaDo('MOTORISTA');
    return `<div class="atlas-doc-sign-area"><div class="atlas-doc-sign-title"><h2>✎ Assinaturas da transferência</h2><span>${Number(Boolean(a))+Number(Boolean(m))} de 2 assinaturas</span></div>
    <div class="atlas-doc-sign-grid">${assinaturaCard('SAIDA','Responsável pela saída','Confirma os bens entregues ao transporte.')}
      ${assinaturaCard('MOTORISTA','Motorista','Confirma a retirada dos patrimônios.')}</div>
    <div class="atlas-doc-sign-buttons"><button class="atlas-doc-button" onclick="AtlasRomaneio.atualizarAssinaturas()">↻ Atualizar assinaturas</button></div>
    ${!assinaturasAtivas?'<div class="atlas-doc-warning">Assinatura eletrônica indisponível: é necessário instalar e validar a migração segura do Supabase. O documento permanece imprimível, com assinaturas pendentes claramente identificadas.</div>':''}
    <div class="atlas-doc-sign-note">O destino confirma o recebimento exclusivamente em <b>Expedição → A receber</b>, sem assinar o romaneio. A análise e os documentos fiscais permanecem no fluxo interno do Atlas.</div></div>`;
  }
  async function garantirQR(){
    if(global.AtlasQRCode?.gerarDataURL)return;
    for(const src of ['./JS/atlasQRCode/qrcode.min.js','./JS/atlasQRCode.js']){
      if(src.endsWith('qrcode.min.js')&&global.AtlasQRCodeCore)continue;
      if(src.endsWith('atlasQRCode.js')&&global.AtlasQRCode)continue;
      await new Promise((resolve,reject)=>{
        const script=document.createElement('script');script.src=src;
        let concluido=false;
        const timer=setTimeout(()=>{if(!concluido){concluido=true;script.remove();reject(new Error('Tempo esgotado ao carregar QR Code local.'));}},5000);
        script.onload=()=>{if(!concluido){concluido=true;clearTimeout(timer);resolve();}};
        script.onerror=()=>{if(!concluido){concluido=true;clearTimeout(timer);reject(new Error('Falha ao carregar QR Code local.'));}};
        document.head.appendChild(script);
      });
    }
  }
  async function desenharQRCode(doc){
    try{await garantirQR();const img=document.getElementById('atlasDocQr');if(img){img.src=global.AtlasQRCode.gerarDataURL(documentoUrl(doc),{tamanho:112});img.style.display='block';}}
    catch(e){console.warn('Romaneio: QR Code indisponível',e);}
    if(linkMotoristaGerado){
      const img=document.getElementById('atlasDocQrMotorista');
      if(img&&global.AtlasQRCode){img.src=global.AtlasQRCode.gerarDataURL(linkMotoristaGerado,{tamanho:148});}
    }
  }
  // Mantido como atalho para integrações antigas; não existem mais abas obrigatórias.
  function abaDocumento(nome){
    if(nome==='assinaturas')mostrarDetalhesAssinaturas(true);
  }
  // Controle visual preventivo. O Supabase valida novamente cada operacao:
  // o frontend nao concede permissao nem muda o status da remessa.
  function prontidaoDocumento(doc){
    if(!doc)return {podeAssinar:false,tipo:'erro',mensagem:'Documento indisponível.'};
    const st=upper(doc.status).replace(/\s+/g,'_');
    if(doc.tipo==='RP'){
      if(doc.rpFiscal && ['ANALISE_FISCAL','AGUARDANDO_NFE'].includes(st))return {
        podeAssinar:false,tipo:'fiscal',mensagem:'Transporte bloqueado até a liberação fiscal do romaneio.'};
      if(doc.rpFiscal && st==='AGUARDANDO_EXPEDICAO')return {
        podeAssinar:true,tipo:'ok',mensagem:'Fiscal liberou a remessa. Imprima os documentos e confirme a saída quando o veículo partir. Assinaturas opcionais.'};
      if(doc.rpFiscal && st==='EM_TRANSITO')return {
        podeAssinar:false,tipo:'ok',mensagem:'Saída confirmada. Remessa em trânsito; assinaturas preservadas.'};
      if(st==='AGUARDANDO_EXPEDICAO')return {
        podeAssinar:true,tipo:'preparo',
        mensagem:'Remessa aguardando expedição. As duas assinaturas podem ser coletadas agora; isso NÃO envia os patrimônios nem substitui a liberação da Expedição.'};
      if(st==='EM_TRANSITO')return {podeAssinar:true,tipo:'ok',mensagem:'Remessa em trânsito. Assinaturas permitidas.'};
      return {podeAssinar:false,tipo:'erro',mensagem:`Esta RP está em ${st.replaceAll('_',' ')||'status indefinido'}. Assinaturas novas não são permitidas nessa situação. Confira o andamento na Expedição.`};
    }
    if(doc.tipo==='PED'){
      if(doc.exigeNfe===true && upper(doc.statusFiscal)!=='NFE_EMITIDA')return {
        podeAssinar:false,tipo:'fiscal',
        mensagem:'NF-e obrigatória ainda não registrada. O pedido não pode ser assinado nem enviado antes da regularização fiscal.'};
      if(['AGUARDANDO_RETIRADA','EM_TRANSITO'].includes(st))return {podeAssinar:true,tipo:'ok',mensagem:'Pedido apto à coleta de assinaturas.'};
      return {podeAssinar:false,tipo:'erro',mensagem:`Este PED está em ${st.replaceAll('_',' ')||'status indefinido'}. Aguarde a separação e a liberação para retirada.`};
    }
    return {podeAssinar:false,tipo:'erro',mensagem:'Tipo de documento desconhecido.'};
  }
  async function regularizarFiscalPedido(){
    const doc=documentoAtual;
    if(!doc||doc.tipo!=='PED')return;
    // O registro continua restrito ao modulo Fiscal, com suas validacoes de permissao.
    try{
      if(global.AtlasExpedicaoLoader?.modulo)await global.AtlasExpedicaoLoader.modulo('fiscal');
      if(typeof global.abrirRegistroNfeAtlas!=='function')throw new Error('O módulo de NF-e não foi carregado. Abra Expedição → Fiscal.');
      fechar();
      global.abrirRegistroNfeAtlas(doc.id);
    }catch(e){aviso('Não foi possível abrir o registro fiscal: '+(e.message||e));}
  }
  function assinaturaContexto(doc){
    const pronto=prontidaoDocumento(doc),a=assinaturaDo('SAIDA'),m=assinaturaDo('MOTORISTA');
    const fechado=['RECEBIDA','RECEBIDO','CANCELADO','RECUSADO','RECEBIDA_DIVERGENCIA'].includes(upper(doc.status));
    const local=global.location.protocol!=='https:'||['localhost','127.0.0.1'].includes(global.location.hostname);
    const podeLink=assinaturasAtivas&&pronto.podeAssinar&&a&&!m&&!local&&global.ATLAS_ROMANEIO_LINK_PUBLICO_ATIVO===true;
    const mensagem=!assinaturasAtivas?'Assinatura eletrônica indisponível.':fechado?'Documento encerrado. Novas assinaturas não permitidas.':pronto.tipo==='fiscal'?pronto.mensagem:!pronto.podeAssinar?pronto.mensagem:doc.rpFiscal?'Assinaturas opcionais.':!a?'O responsável assina antes do motorista.':!m?'O motorista deve desenhar a própria assinatura.':'';
    return `<div class="atlas-doc-sign-context atlas-doc-only-screen" role="status">${esc(mensagem)}${pronto.tipo==='fiscal'&&doc.tipo==='PED'?` <button type="button" onclick="AtlasRomaneio.regularizarFiscalPedido()">Registrar NF-e</button>`:''}${podeLink?` <button type="button" onclick="AtlasRomaneio.criarLinkMotorista()">Link para motorista</button>`:''}${linkMotoristaGerado?`<div class="atlas-doc-driver-ready"><a href="${esc(linkMotoristaGerado)}" target="_blank" rel="noopener noreferrer">Abrir link do motorista</a><button type="button" onclick="AtlasRomaneio.copiarLink()">Copiar link</button><img id="atlasDocQrMotorista" alt="QR do motorista" width="90" height="90"></div>`:''}</div>`;
  }
  function mostrarDetalhesAssinaturas(forcar=false){
    const detalhe=document.getElementById('atlasDocAssinaturasDetalhes');if(!detalhe)return;
    detalhe.hidden=forcar?false:!detalhe.hidden;
    if(!detalhe.hidden)detalhe.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function renderAssinaturas(){
    const painelFiscal=document.getElementById('atlasRPFiscalPainel');
    if(painelFiscal&&!rpFiscalBusy){rpFiscalRevisar=false;painelFiscal.innerHTML=rpFiscalPainel(documentoAtual);}
    const statusFiscal=document.getElementById("atlasRPFiscalStatus");if(statusFiscal)statusFiscal.innerHTML=rpFiscalStatus(documentoAtual);
    const sec=document.getElementById('atlasDocAssinaturasDetalhes');
    if(sec)sec.innerHTML=docAssinaturas(documentoAtual);
    const print=document.querySelector('#bdrRomaneioFiscal .atlas-doc-printable');
    if(print)print.outerHTML=docImpressao(documentoAtual);
  }
  async function atualizarAssinaturas(){
    if(!documentoAtual||rpFiscalBusy)return false;
    const anterior=documentoAtual;
    try{
      // Não reutilizar status e itens antigos na tela ou no documento impresso.
      const novo=anterior.tipo==='RP'?await carregarDocumentoRP(anterior.id):await carregarDocumentoPED(anterior.id);
      if(documentoAtual!==anterior)return false;
      const anteriorSelecao=fiscalMudou()?new Map(fiscalSelecao):null;
      const baseAnterior=JSON.stringify(fiscalAtual?.itens||[]);
      documentoAtual=novo;
      await obterAssinaturas(novo);
      await carregarFiscal(novo);
      if(anteriorSelecao&&fiscalAtual?.pode_editar&&JSON.stringify(fiscalAtual.itens)===baseAnterior)fiscalSelecao=anteriorSelecao;
      renderAssinaturas();
      await desenharQRCode(novo);
      return true;
    }catch(e){
      console.warn('Atlas Romaneio: erro ao atualizar documento e assinaturas:',e);
      aviso('Não foi possível atualizar o romaneio. Feche e abra novamente para visualizar os dados atuais.');
      return false;
    }
  }
  async function abrirDocumento(tipo,id){
    id=Number(id);if(!Number.isSafeInteger(id)||id<=0)throw new Error('Número de remessa inválido.');
    const doc=tipo==='RP'?await carregarDocumentoRP(id):await carregarDocumentoPED(id);
    documentoAtual=doc;linkMotoristaGerado='';rpFiscalRevisar=false;
    await obterAssinaturas(doc);
    await carregarFiscal(doc);
    estilos();
    document.getElementById('bdrRomaneioFiscal')?.remove();
    const fundo=document.createElement('div');fundo.id='bdrRomaneioFiscal';fundo.className='bdr-rom-bg atlas-doc-backdrop';
    fundo.innerHTML=`<div class="atlas-doc-shell"><header class="atlas-doc-toolbar"><div><h1>Romaneio Patrimonial</h1><small>Documento de transferência · ${esc(referenciaRomaneio(doc))}</small><span id="atlasRPFiscalStatus">${rpFiscalStatus(doc)}</span></div>
       <div class="atlas-doc-toolbar-actions"><div id="atlasRPFiscalPainel">${rpFiscalPainel(doc)}</div><details class="atlas-doc-menu atlas-doc-toolbar-menu"><summary><i class="fa-solid fa-ellipsis" aria-hidden="true"></i> Ações <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></summary>
       <div class="atlas-doc-menu-list"><button type="button" onclick="AtlasRomaneio.imprimir()"><i class="fa-solid fa-print" style="color:#a4161a" aria-hidden="true"></i> Imprimir / salvar PDF</button>
       <button type="button" onclick="AtlasRomaneio.copiarItensNfe()"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar itens para NF-e</button>
       <button type="button" onclick="AtlasRomaneio.copiarDocumento()"><i class="fa-solid fa-link" aria-hidden="true"></i> Copiar link</button>
       <hr>
       <button type="button" onclick="AtlasRomaneio.mostrarDetalhesAssinaturas()"><i class="fa-solid fa-file-signature" aria-hidden="true"></i> Detalhes das assinaturas</button>
       <button type="button" onclick="AtlasRomaneio.atualizarAssinaturas()"><i class="fa-solid fa-rotate" aria-hidden="true"></i> Atualizar documento</button></div></details>
       <button type="button" class="atlas-doc-close" onclick="AtlasRomaneio.fechar()" aria-label="Fechar"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div></header>
       <main class="atlas-doc-content">
       ${docImpressao(doc)}<section id="atlasDocAssinaturasDetalhes" class="atlas-doc-sign-details" hidden>${docAssinaturas(doc)}</section></main></div>`;
    document.body.appendChild(fundo);
    fundo.addEventListener('click',ev=>{
      const menu=ev.target.closest?.('.atlas-doc-menu');
      const acao=ev.target.closest?.('.atlas-doc-menu-list button');
      if(ev.target.closest?.('.atlas-doc-toolbar-menu > summary')){
        if(rpFiscalBusy){ev.preventDefault();return;}
        rpFiscalToggle(false,false);
      }
      fundo.querySelectorAll('.atlas-doc-menu[open]').forEach(x=>{if(x!==menu||acao)x.open=false;});
    });
    fundo.addEventListener('keydown',ev=>{
      if(ev.key!=='Escape')return;
      if(!document.getElementById('atlasRPPanel')?.hidden && document.getElementById('atlasRPPanel')){rpFiscalToggle(false);ev.stopPropagation();ev.preventDefault();return;}
      const menu=fundo.querySelector('.atlas-doc-menu[open]');
      if(menu){menu.open=false;menu.querySelector('summary')?.focus();ev.stopPropagation();ev.preventDefault();}
    });
    await desenharQRCode(doc);
  }
  async function abrirRemessa(id){return abrirDocumento('RP',id);}
  async function abrirDocumentoPedido(id){return abrirDocumento('PED',id);}
  // Copia dados estruturados do MESMO Romaneio exibido e já conferido; não cria outra tela.
  // TSV é adequado ao colar no Excel. Para emissores de NF-e sem colagem múltipla,
  // o texto do A4 permanece selecionável campo a campo.
  async function copiarItensNfe(){
    const doc=documentoAtual;
    if(!doc)return aviso('Abra um Romaneio antes de copiar os itens.');
    if(fiscalMudou())return aviso('Salve os descontos alterados antes de copiar os dados para a NF-e.');
    if(docFiscalCorreto(doc) && (!fiscalAtual || !fiscalAtual.conferido)){
      return aviso('Aguarde a conferência fiscal dos valores antes de copiar os dados para a NF-e.');
    }
    if(!Array.isArray(doc.items)||!doc.items.length)return aviso('O Romaneio não possui itens para copiar.');
    const seguro=(v)=>{
      const t=texto(v).replace(/[\t\r\n]+/g,' ').trim();
      // Evita fórmulas executáveis ao colar textos da base em planilhas.
      return /^[=+\-@]/.test(t)?"'"+t:t;
    };
    const numero=(v)=>num(v).toFixed(2).replace('.',',');
    const cabecalho=['Patrimônio','Descrição','NCM','Quantidade','Unidade','Desconto (%)','Valor unitário (R$)','Valor total (R$)','NF de entrada'];
    let ncmPendente=0;
    const linhas=doc.items.map(l=>{
      const v=calculoFiscalItem(l);
      const ncm=texto(l.ncm);
      if(!ncm)ncmPendente++;
      return [seguro(l.codigo),seguro(l.descricao),seguro(ncm),seguro(l.qtd),seguro(l.unidade||'UN'),
        v.aplicar?'30':'0',numero(v.unitario),numero(v.total),seguro(l.nf)].join('\t');
    });
    const resultado=[cabecalho.join('\t'),...linhas].join('\n');
    try{
      if(!global.navigator?.clipboard?.writeText)throw new Error('Clipboard API indisponível');
      await global.navigator.clipboard.writeText(resultado);
    }catch(_){
      // Fallback para ambientes de rede/localhost que bloqueiam Clipboard API.
      const ta=document.createElement('textarea');ta.value=resultado;ta.readOnly=true;
      ta.style.cssText='position:fixed;left:-9999px;top:0;opacity:0';document.body.appendChild(ta);
      ta.focus();ta.select();
      const ok=typeof document.execCommand==='function' && document.execCommand('copy');
      ta.remove();
      if(!ok){global.prompt('Copie os itens do Romaneio:',resultado);return;}
    }
    avisoSucesso(doc.items.length+' item(ns) copiado(s) em colunas para NF-e / Excel.'+
      (ncmPendente?' Atenção: '+ncmPendente+' item(ns) sem NCM para conferir.':''));
  }
  function copiarDocumento(){
    if(!documentoAtual)return;
    const url=documentoUrl(documentoAtual);
    navigator.clipboard?.writeText(url).then(()=>aviso('Link do documento copiado.')).catch(()=>global.prompt('Copie o link:',url));
  }
  async function copiarLink(){
    if(!linkMotoristaGerado)return;
    try{await navigator.clipboard.writeText(linkMotoristaGerado);aviso('Link seguro copiado.');}
    catch(_){global.prompt('Copie o link:',linkMotoristaGerado);}
  }
  async function criarLinkMotorista(){
    if(!documentoAtual||!assinaturasAtivas)return;
    if(!assinaturaDo('SAIDA')){aviso('Assine primeiro a saída do romaneio.');return;}
    if(global.ATLAS_ROMANEIO_LINK_PUBLICO_ATIVO!==true){aviso('O link externo do motorista ainda não foi liberado no banco. Use a assinatura presencial neste aparelho.');return;}
    if(global.location.protocol!=='https:' || ['localhost','127.0.0.1'].includes(global.location.hostname)){
      aviso('Para o motorista assinar pelo celular, publique primeiro a página no DEV HTTPS. Um link localhost não funciona em outro aparelho.');
      return;
    }
    try{
      const {data,error}=await db().rpc('atlas_romaneio_criar_link_motorista',{p_tipo:documentoAtual.tipo,p_id:documentoAtual.id});
      if(error)throw error;
      if(!data||typeof data!=='string')throw new Error('O servidor não retornou um token válido.');
      const url=new URL('./assinatura-romaneio.html',global.location.href);
      url.searchParams.set('token',data);
      linkMotoristaGerado=url.href;
      renderAssinaturas();
      await desenharQRCode(documentoAtual);
    }catch(e){aviso('Não foi possível gerar o link seguro: '+(e.message||e));}
  }
  function assinaturaModal(nome,papel,hashEsperado=''){
    const existente=document.getElementById('atlasDocPadOverlay');if(existente)existente.remove();
    const motorista=papel==='MOTORISTA';
    const overlay=document.createElement('div');overlay.id='atlasDocPadOverlay';overlay.className='atlas-doc-pad-overlay';
    overlay.innerHTML=`<div class="atlas-doc-pad-box"><h2>${motorista?'Assinatura presencial do motorista':'Assinatura do responsável pela saída'}</h2>
      <p>${motorista?'Motorista: confira os bens no romaneio acima antes de confirmar. Você deve desenhar sua própria assinatura, usando este aparelho.':`${esc(nome)} — confira o romaneio antes de assinar.`}</p>
      ${motorista?`<label class="atlas-doc-pad-field" for="atlasDocMotoristaNome">Nome completo do motorista</label>
      <input id="atlasDocMotoristaNome" class="atlas-doc-pad-input" type="text" maxlength="120" autocomplete="name" placeholder="Nome completo" value="${esc(nome)}">`:''}
      <label class="atlas-doc-pad-field" for="atlasDocPad">Desenhe a assinatura abaixo</label>
      <canvas id="atlasDocPad" width="780" height="230" aria-label="Área para desenhar a assinatura"></canvas>
      ${motorista?`<p class="atlas-doc-pad-confirmacao">Ao clicar em <strong>Confirmar assinatura do motorista</strong>, o motorista declara que conferiu os bens e que a assinatura desenhada é sua.</p>
      <div class="atlas-doc-pad-audit">Coleta presencial por: <b>${esc(usuarioAtual()?.nome||'Funcionário autenticado')}</b>. Isso não equivale à assinatura digital com certificado.</div>`:''}
      <div class="atlas-doc-pad-buttons"><button class="atlas-doc-button" onclick="AtlasRomaneio.limparAssinatura()">Limpar</button>
      <button class="atlas-doc-button" onclick="AtlasRomaneio.fecharAssinatura()">Cancelar</button>
      <button class="atlas-doc-button main" onclick="AtlasRomaneio.salvarAssinatura()">${motorista?'Confirmar assinatura do motorista':'Confirmar e assinar esta remessa'}</button></div></div>`;
    document.body.appendChild(overlay);
    const c=overlay.querySelector('canvas'),ctx=c.getContext('2d');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.strokeStyle='#0b2854';ctx.lineWidth=3.4;ctx.lineCap='round';ctx.lineJoin='round';
    pad={c,ctx,ativo:false,desenhou:false,papel,documentoTipo:documentoAtual?.tipo,
      documentoId:documentoAtual?.id,hashEsperado:papel==='MOTORISTA'?hashEsperado:''};
    const ponto=e=>{const r=c.getBoundingClientRect();return{x:(e.clientX-r.left)*c.width/r.width,y:(e.clientY-r.top)*c.height/r.height};};
    c.addEventListener('pointerdown',e=>{c.setPointerCapture(e.pointerId);pad.ativo=true;pad.desenhou=true;const pt=ponto(e);ctx.beginPath();ctx.moveTo(pt.x,pt.y);ctx.lineTo(pt.x+.2,pt.y+.2);ctx.stroke();});
    c.addEventListener('pointermove',e=>{if(!pad?.ativo)return;const pt=ponto(e);ctx.lineTo(pt.x,pt.y);ctx.stroke();});
    ['pointerup','pointercancel'].forEach(tipo=>c.addEventListener(tipo,()=>{if(pad)pad.ativo=false;}));
  }
  function limparAssinatura(){if(pad){pad.ctx.fillStyle='#fff';pad.ctx.fillRect(0,0,pad.c.width,pad.c.height);pad.desenhou=false;}}
  function fecharAssinatura(){document.getElementById('atlasDocPadOverlay')?.remove();pad=null;}
  function assinarSaida(){
    if(!documentoAtual||!assinaturasAtivas)return;
    const pronto=prontidaoDocumento(documentoAtual);
    if(!pronto.podeAssinar){aviso(pronto.mensagem);return;}
    assinaturaModal(usuarioAtual()?.nome||'Responsável pela saída','SAIDA');
  }
  async function assinarMotoristaNesteAparelho(){
    if(!documentoAtual||!assinaturasAtivas)return;
    if(!assinaturaPresencialDisponivel){
      aviso('A assinatura presencial ainda não está habilitada no banco para este documento.');return;
    }
    const anterior=documentoAtual;
    const pronto=prontidaoDocumento(anterior);
    if(!pronto.podeAssinar){aviso(pronto.mensagem);return;}
    if(!assinaturaDo('SAIDA')){aviso('O responsável deve assinar a saída antes do motorista.');return;}
    if(assinaturaDo('MOTORISTA')){aviso('O motorista já assinou esta versão do romaneio.');return;}
    if(assinaturaMotoristaPreparando)return;
    assinaturaMotoristaPreparando=true;
    try{
      const args={p_tipo:anterior.tipo,p_id:anterior.id};
      // Hash antes da leitura, nova leitura visual e hash após a leitura.
      // Mudanças concorrentes invalidam a preparação.
      const {data:hashAntes,error:erroAntes}=await db().rpc('atlas_romaneio_preparar_motorista_presencial',args);
      if(erroAntes)throw erroAntes;
      const novo=anterior.tipo==='RP'?await carregarDocumentoRP(anterior.id):await carregarDocumentoPED(anterior.id);
      const {data:hashDepois,error:erroDepois}=await db().rpc('atlas_romaneio_preparar_motorista_presencial',args);
      if(erroDepois)throw erroDepois;
      if(!/^[a-f0-9]{64}$/i.test(String(hashAntes||''))||hashAntes!==hashDepois)
        throw new Error('O documento foi alterado durante a conferência. Atualize e confira novamente.');
      if(documentoAtual!==anterior)throw new Error('O documento mudou durante a conferência. Abra novamente.');
      const conteudoMudou=JSON.stringify(anterior)!==JSON.stringify(novo);
      documentoAtual=novo;
      await obterAssinaturas(novo);
      renderAssinaturas();
      await desenharQRCode(novo);
      if(conteudoMudou){
        aviso('O romaneio foi atualizado. Confira os dados e patrimônios na tela e clique novamente em assinar.');return;
      }
      if(!assinaturaPresencialDisponivel)throw new Error('O serviço de assinatura presencial ficou indisponível.');
      if(!assinaturaDo('SAIDA'))throw new Error('A assinatura de saída precisa estar válida antes da assinatura do motorista.');
      if(assinaturaDo('MOTORISTA'))throw new Error('O motorista já assinou esta versão do documento.');
      assinaturaModal(novo.motorista||'','MOTORISTA',String(hashDepois));
    }catch(e){aviso('Não foi possível preparar a assinatura do motorista: '+(e.message||e));}
    finally{assinaturaMotoristaPreparando=false;}
  }
  async function usarAssinaturaPessoal(){
    if(!assinaturaPerfil||!documentoAtual||!assinaturasAtivas)return;
    const pronto=prontidaoDocumento(documentoAtual);
    if(!pronto.podeAssinar){aviso(pronto.mensagem);return;}
    const doc=documentoAtual;
    if(!await confirmarRomaneio('Assinar romaneio','Confirma que conferiu os itens e autoriza sua assinatura cadastrada neste romaneio?','Assinar romaneio')||documentoAtual!==doc)return;
    try{
      const {error}=await db().rpc('atlas_romaneio_assinar_saida',{p_tipo:documentoAtual.tipo,p_id:documentoAtual.id,p_png:null});
      if(error)throw error;
      await atualizarAssinaturas();
      avisoSucesso('Confirmação autenticada registrada para esta remessa.');
    }catch(e){aviso('Não foi possível registrar a assinatura: '+(e.message||e));}
  }
  async function salvarAssinatura(){
    if(!documentoAtual||!pad?.desenhou){aviso('Desenhe sua assinatura antes de confirmar.');return;}
    const atual=pad;
    if(atual.documentoTipo!==documentoAtual.tipo||atual.documentoId!==documentoAtual.id){aviso('O documento mudou. Abra a assinatura novamente.');return;}
    const pronto=prontidaoDocumento(documentoAtual);
    if(!pronto.podeAssinar){aviso(pronto.mensagem);return;}
    const motorista=atual.papel==='MOTORISTA';
    if(motorista&&!/^[a-f0-9]{64}$/i.test(atual.hashEsperado||'')){
      aviso('Versão do romaneio não conferida. Feche a assinatura e abra novamente.');return;
    }
    let nome='';
    if(motorista){
      nome=texto(document.getElementById('atlasDocMotoristaNome')?.value).replace(/\s+/g,' ');
      if(nome.length<4||nome.length>120){aviso('Informe o nome completo do motorista (4 a 120 caracteres).');return;}
    }
    const png=atual.c.toDataURL('image/png');
    const botoes=Array.from(document.querySelectorAll('#atlasDocPadOverlay button'));
    botoes.forEach(x=>x.disabled=true);
    try{
      const {error}=motorista
        ? await db().rpc('atlas_romaneio_assinar_motorista_presencial',{p_tipo:documentoAtual.tipo,p_id:documentoAtual.id,p_nome:nome,p_png:png,p_aceite:true,p_hash_esperado:atual.hashEsperado})
        : await db().rpc('atlas_romaneio_assinar_saida',{p_tipo:documentoAtual.tipo,p_id:documentoAtual.id,p_png:png});
      if(error)throw error;
      fecharAssinatura();
      const atualizou=await atualizarAssinaturas();
      if(atualizou){
        avisoSucesso(motorista?'Assinatura presencial do motorista registrada com sucesso!':'Assinatura registrada com sucesso!');
      }else{
        aviso('Assinatura registrada no banco. Reabra o romaneio para conferir os dados atualizados.');
      }
    }catch(e){aviso('Assinatura não registrada: '+(e.message||e));}
    finally{botoes.forEach(x=>x.disabled=false);}
  }

  function fechar(){ if(rpFiscalBusy)return aviso('Aguarde a confirmação da operação fiscal.'); documentoAtual=null; document.getElementById("bdrRomaneioFiscal")?.remove(); if(global.__atlasSomenteRomaneioRP){try{if(global.parent!==global&&global.parent.Atlas?.navigate){global.parent.Atlas.navigate('patrimonio');return;}}catch(_){} global.location.href='atlas.html?m=patrimonio';} }
  function imprimir(){
    if(fiscalMudou())return aviso('Existem descontos alterados e ainda não salvos. O Fiscal precisa salvar antes de imprimir.');
    const origem=document.querySelector("#bdrRomaneioFiscal .atlas-doc-printable") || document.querySelector("#bdrRomaneioFiscal .bdr-rom");
    if(!origem) return;

    const referencia=origem.classList.contains("atlas-doc-printable")
      ? referenciaRomaneio(documentoAtual)
      : referenciaRomaneio({tipo:"PED",id:global.__bdrRomaneioAtual?.pedido?.id});
    const tituloImpressao=referencia ? `Romaneio ${referencia}` : "Romaneio BDR";
    const copia=origem.cloneNode(true);
    copia.querySelectorAll(".bdr-rom-actions").forEach(el=>el.remove());
    copia.querySelectorAll(".atlas-doc-screen-sign,.atlas-doc-only-screen").forEach(el=>el.remove());
    // Só imprime os valores já confirmados; seletores ficam fora do A4.
    copia.querySelectorAll(".bdr-rom-valor").forEach(el=>el.remove());
    // Pendências são orientação operacional do fiscal e não fazem parte do documento impresso.
    copia.querySelectorAll(".bdr-rom-alert").forEach(el=>el.remove());

    const iframe=document.createElement("iframe");
    iframe.setAttribute("aria-hidden","true");
    iframe.style.position="fixed";
    iframe.style.right="0";
    iframe.style.bottom="0";
    iframe.style.width="0";
    iframe.style.height="0";
    iframe.style.border="0";
    document.body.appendChild(iframe);

    const doc=iframe.contentDocument;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(tituloImpressao)}</title>
      <style>
        *{box-sizing:border-box} body{margin:0;font-family:Arial,Helvetica,sans-serif;color:#102a4c;background:#fff}
        .bdr-rom{width:100%;max-width:none;background:#fff;color:#102a4c}
        .bdr-rom-top{padding:0 0 12px;display:flex;gap:18px;align-items:center;justify-content:space-between;border-bottom:1px solid #dbe5ef}
        .bdr-rom-brand{font-size:35px;font-weight:1000;margin-left:8px}.bdr-rom-title{text-align:center;flex:1}.bdr-rom-title h2{margin:0;font-size:22px}.bdr-rom-title small{font-size:11px;color:#64748b;font-weight:800}.bdr-rom-status{background:#dcfce7;color:#15803d;padding:8px 10px;border-radius:8px;font-weight:900;font-size:11px}.bdr-rom-status.aguardando-nfe{background:#a21caf;color:#fff}
        .bdr-rom-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:8px 0}.bdr-rom-kpi,.bdr-rom-card{border:1px solid #dce6f0;border-radius:8px;padding:9px;background:#fff;font-size:10px}.bdr-rom-kpi b{display:block;font-size:13px;margin-top:3px}
        .bdr-rom-partes{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:0 0 8px}.bdr-rom-card h3{margin:0 0 6px;font-size:12px}.bdr-rom-card p{margin:3px 0}
        .bdr-rom-table-wrap{padding:0;overflow:visible}.bdr-rom-table{width:100%;border-collapse:collapse;table-layout:auto}.bdr-rom-table th{background:#123d70!important;color:#fff!important;padding:6px 4px;font-size:9px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.bdr-rom-table td{border:1px solid #dce6f0;padding:5px 4px;font-size:9px;overflow-wrap:anywhere}.bdr-rom-table td.num{text-align:right}.bdr-rom-table td small{display:block;font-size:7px;color:#64748b;margin-top:2px;overflow-wrap:anywhere}.bdr-rom-table td:nth-child(3){width:30%}.bdr-rom-table td:nth-child(2){width:19%}.bdr-rom-grid[style]{grid-template-columns:repeat(2,minmax(0,1fr))!important}.bdr-rom-kpi{break-inside:avoid}.bdr-rom-table tr{break-inside:avoid}.bdr-rom-table thead{display:table-header-group}.bdr-rom-table td small{display:block;font-size:9px;font-weight:600;line-height:1.35;color:#64748b;margin-top:3px;overflow-wrap:anywhere}.bdr-rom-table td{overflow-wrap:anywhere}.bdr-rom-table td:nth-child(3){width:31%}.bdr-rom-table td:nth-child(2){width:19%}
        .bdr-rom-total{margin:10px 0 0 auto;width:max-content;background:#eef6ff!important;border:1px solid #bfdbfe;border-radius:8px;padding:9px 12px;font-weight:1000;font-size:15px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.bdr-rom-alert{margin:10px 0;background:#fff8e7!important;border:1px solid #fde3a7;padding:8px 10px;border-radius:8px;color:#8a5a00;font-size:9px;-webkit-print-color-adjust:exact;print-color-adjust:exact}
        .bdr-rom-actions,.bdr-export-menu{display:none!important}

        ${estilosDocumento()}
        .atlas-doc-resumo-fiscal{margin:10px 0 13px;border:1px solid #c8dcea;border-radius:5px;padding:8px 10px;break-inside:avoid}.atlas-doc-resumo-fiscal h3{font-size:10px;margin:0 0 6px}.atlas-doc-resumo-fiscal-valores{display:flex;justify-content:space-between;gap:8px;font-size:9px}.atlas-doc-resumo-fiscal-valores b{display:block}.atlas-doc-resumo-fiscal>small{font-size:7px;line-height:1.3;color:#62758c;display:block;margin-top:6px}.atlas-doc-item-fiscal{display:block;margin-top:3px;font-size:7.5px;color:#12623a}
        .atlas-doc-print-only{display:inline!important}.atlas-doc-only-screen,.atlas-doc-screen-sign{display:none!important}
        @page{size:A4 portrait;margin:10mm;@bottom-left{content:"BDR | Logística Patrimonial";font:8px Arial;color:#475569}@bottom-right{content:"Página " counter(page) " de " counter(pages);font:8px Arial;color:#475569}}
      </style></head><body>${copia.outerHTML}</body></html>`);
    // O Chrome pode usar o título da aba principal como nome do PDF,
    // mesmo quando a impressão parte de um iframe. Alterar apenas durante a impressão.
    let iniciou=false;
    iframe.onload=()=>{
      if(iniciou || doc.title!==tituloImpressao)return;
      iniciou=true;
      setTimeout(()=>{
        const titulos=new Map();
        let janela=global;
        while(janela){
          try{
            const d=janela.document;
            titulos.set(d,d.title);
            d.title=tituloImpressao;
            if(janela.parent===janela)break;
            janela=janela.parent;
          }catch(_){break;}
        }
        try{
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        }finally{
          for(const [d,anterior] of titulos){
            if(d.title===tituloImpressao)d.title=anterior;
          }
          setTimeout(()=>iframe.remove(),1000);
        }
      },80);
    };
    doc.close();
  }
  async function selecionarValor(percentual){
    const r=global.__bdrRomaneioAtual; if(!r) return;
    if(r.fiscalBloqueio)return aviso(r.fiscalBloqueio);
    const atual=await pedido(r.pedido.id);
    if(pedidoValoresEncerrados(atual,r.snapshot))return aviso('Documento encerrado. Valores somente para consulta.');
    if(r.fiscalNovo)return aviso('Para definir descontos por item, abra o documento de transporte e use a conferência fiscal.');
    percentual=Number(percentual)===100?100:70;
    const total=r.linhas.reduce((s,l)=>s+l.qtd*(percentual===100?l.valor_bdr:l.valor_romaneio),0);
    const u=usuarioAtual();
    const payload={percentual_valor_romaneio:percentual,valor_total_romaneio:Math.round((total+Number.EPSILON)*100)/100,usuario_decisao_valor_id:Number(u?.id)||null,data_decisao_valor:new Date().toISOString()};
    const {error}=await db().from("pedidos_retirada").update(payload).eq("id",r.pedido.id);
    if(error){ aviso("Não foi possível salvar a escolha do valor: "+error.message); return; }
    if(r.snapshot?.id && !r.snapshot.fechado_em){
      const {error:erroRom}=await db().from("romaneios").update({percentual_valor:percentual,valor_total:payload.valor_total_romaneio,updated_at:new Date().toISOString()}).eq("id",r.snapshot.id);
      if(erroRom){ aviso("Valor salvo no pedido, mas não foi possível atualizar o Romaneio: "+erroRom.message); return; }
    }
    await abrir(r.pedido.id);
  }

  function toggleExportar(ev){ ev?.stopPropagation?.(); const m=document.getElementById("bdrExportMenu"); if(m) m.classList.toggle("ativo"); }
  function baixar(conteudo,nome,tipo){ const blob=new Blob(["\ufeff",conteudo],{type:tipo}); const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=nome; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000); }
  function exportarExcel(){ const r=global.__bdrRomaneioAtual; if(!r)return; const tabela=tabelaHTML(r).replace(/<div[^>]*>.*?<\/div>/gs,""); baixar(`<html><head><meta charset="utf-8"></head><body><h2>BDR - Romaneio Fiscal de Saída ${esc(r.pedido.id)}</h2>${tabela}<p><b>Total: ${dinheiro(r.total)}</b></p></body></html>`,`Romaneio PED-${r.pedido.id}.xls`,`application/vnd.ms-excel`); }
  function exportarWord(){ const r=global.__bdrRomaneioAtual; if(!r)return; baixar(`<html><head><meta charset="utf-8"><style>table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px}th{background:#eee}</style></head><body><h1>BDR</h1><h2>Romaneio Fiscal de Saída ${esc(r.pedido.id)}</h2><p><b>Pedido:</b> ${esc("PED-"+r.pedido.id)}<br><b>Origem:</b> ${esc(fmtObra(r.origem))}<br><b>Destino:</b> ${esc(fmtObra(r.destino))}<br><b>Placa:</b> ${esc(r.pedido.veiculo_placa)||"—"}<br><b>Motorista:</b> ${esc(r.pedido.motorista_nome)||"—"}</p>${tabelaHTML(r)}<h3>Total: ${dinheiro(r.total)}</h3></body></html>`,`Romaneio PED-${r.pedido.id}.doc`,`application/msword`); }


  function abrirTransporte(){
    const r=global.__bdrRomaneioAtual; if(!r) return;
    const p=r.pedido;
    document.getElementById("bdrRomTransporte")?.remove();
    const box=document.createElement("div"); box.id="bdrRomTransporte";
    box.style.cssText="position:fixed;inset:0;z-index:2147483647;background:#0f172a88;display:grid;place-items:center;padding:20px";
    box.innerHTML=`<div style="width:min(560px,100%);background:#fff;border-radius:16px;padding:22px;color:#102a4c;box-shadow:0 24px 60px #0004"><h2 style="margin:0 0 6px">🚚 Dados do transporte</h2><p style="margin:0 0 18px;color:#64748b">Preencha antes da emissão da NF-e. Estes dados passam a fazer parte do Romaneio.</p><label style="font-weight:800">Transportadora</label><input id="bdrRtTransp" value="${esc(p.transportadora)}" style="width:100%;padding:11px;margin:5px 0 12px;border:1px solid #cbd5e1;border-radius:8px"><label style="font-weight:800">Placa</label><input id="bdrRtPlaca" value="${esc(p.veiculo_placa)}" style="width:100%;padding:11px;margin:5px 0 12px;border:1px solid #cbd5e1;border-radius:8px;text-transform:uppercase"><label style="font-weight:800">Motorista</label><input id="bdrRtMotorista" value="${esc(p.motorista_nome)}" style="width:100%;padding:11px;margin:5px 0 18px;border:1px solid #cbd5e1;border-radius:8px"><div style="display:flex;gap:10px;justify-content:flex-end"><button class="bdr-rom-btn gray" onclick="document.getElementById('bdrRomTransporte').remove()">Cancelar</button><button class="bdr-rom-btn primary" onclick="AtlasRomaneio.salvarTransporte()">Salvar transporte</button></div></div>`;
    document.body.appendChild(box);
  }

  async function salvarTransporte(){
    const r=global.__bdrRomaneioAtual; if(!r) return;
    const transportadora=texto(document.getElementById("bdrRtTransp")?.value);
    const placa=upper(document.getElementById("bdrRtPlaca")?.value);
    const motorista=texto(document.getElementById("bdrRtMotorista")?.value);
    if(!transportadora || !placa || !motorista){ aviso("Informe transportadora, placa e motorista."); return; }
    const {error}=await db().from("pedidos_retirada").update({transportadora,veiculo_placa:placa,motorista_nome:motorista}).eq("id",r.pedido.id);
    if(error){ aviso(error.message); return; }
    if(r.snapshot?.id && !r.snapshot.fechado_em){
      const {error:erroRom}=await db().from("romaneios").update({transportadora,placa,motorista,updated_at:new Date().toISOString()}).eq("id",r.snapshot.id);
      if(erroRom){ aviso(erroRom.message); return; }
    }
    document.getElementById("bdrRomTransporte")?.remove();
    await abrir(r.pedido.id);
  }

  function fecharModalNfe(){ document.getElementById("bdrRomNfe")?.remove(); }

  function abrirModalNfe(pedidoId){
    const r=global.__bdrRomaneioAtual;
    if(r?.fiscalNovo && !r.fiscalConferido){
      aviso('Antes de registrar a NF-e, o Fiscal precisa salvar a seleção de descontos de todos os itens.');
      return;
    }
    if(r && (!texto(r.pedido.transportadora) || !texto(r.pedido.veiculo_placa) || !texto(r.pedido.motorista_nome))){
      aviso("Preencha Transportadora, Placa e Motorista antes de registrar a NF-e.");
      abrirTransporte(); return;
    }
    if(!global.AtlasFiscal?.registrarNfe){ aviso("Módulo fiscal não carregado."); return; }
    document.getElementById("bdrRomNfe")?.remove();
    const box=document.createElement("div"); box.id="bdrRomNfe";
    box.style.cssText="position:fixed;inset:0;z-index:2147483647;background:#0f172a88;display:grid;place-items:center;padding:20px";
    const codigo=esc("PED-"+pedidoId);
    box.innerHTML=`<div style="width:min(620px,100%);background:#fff;border-radius:16px;padding:24px;color:#102a4c;box-shadow:0 24px 60px #0004">
      <h2 style="margin:0 0 6px">🧾 Registrar NF-e</h2>
      <p style="margin:0 0 18px;color:#64748b">${codigo} • Total ${dinheiro(r?.total||0)}</p>
      <div style="display:grid;grid-template-columns:2fr 1fr;gap:12px">
        <div><label style="font-weight:800">Número da NF-e</label><input id="bdrNfeNumero" autocomplete="off" inputmode="numeric" style="width:100%;padding:11px;margin-top:5px;border:1px solid #cbd5e1;border-radius:8px"></div>
        <div><label style="font-weight:800">Série</label><input id="bdrNfeSerie" value="1" autocomplete="off" inputmode="numeric" style="width:100%;padding:11px;margin-top:5px;border:1px solid #cbd5e1;border-radius:8px"></div>
      </div>
      <label style="display:block;font-weight:800;margin-top:14px">Chave de acesso</label>
      <input id="bdrNfeChave" autocomplete="off" inputmode="numeric" maxlength="54" placeholder="44 dígitos (opcional por enquanto)" style="width:100%;padding:11px;margin-top:5px;border:1px solid #cbd5e1;border-radius:8px">
      <div id="bdrNfeErro" style="display:none;margin-top:12px;padding:10px 12px;border-radius:8px;background:#fff1f2;color:#b91c1c;font-weight:700"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:20px"><button class="bdr-rom-btn gray" onclick="AtlasRomaneio.fecharModalNfe()">Cancelar</button><button class="bdr-rom-btn ok" id="bdrNfeSalvar" onclick="AtlasRomaneio.confirmarNfe(${Number(pedidoId)})">✓ Registrar NF-e</button></div>
    </div>`;
    box.addEventListener("click",e=>{ if(e.target===box) fecharModalNfe(); });
    document.body.appendChild(box);
    setTimeout(()=>document.getElementById("bdrNfeNumero")?.focus(),0);
  }

  async function confirmarNfe(pedidoId){
    const r=global.__bdrRomaneioAtual;
    const numero=texto(document.getElementById("bdrNfeNumero")?.value);
    const serie=texto(document.getElementById("bdrNfeSerie")?.value);
    const chave=texto(document.getElementById("bdrNfeChave")?.value).replace(/\D/g,"");
    const erro=document.getElementById("bdrNfeErro");
    const mostrarErro=(msg)=>{ if(erro){erro.textContent=msg;erro.style.display="block";} };
    if(!numero){ mostrarErro("Informe o número da NF-e."); document.getElementById("bdrNfeNumero")?.focus(); return; }
    if(!serie){ mostrarErro("Informe a série da NF-e."); document.getElementById("bdrNfeSerie")?.focus(); return; }
    if(chave && chave.length!==44){ mostrarErro("A chave de acesso deve conter 44 dígitos."); document.getElementById("bdrNfeChave")?.focus(); return; }
    const botao=document.getElementById("bdrNfeSalvar");
    if(botao){botao.disabled=true;botao.textContent="Registrando...";}
    try{
      await global.AtlasFiscal.registrarNfe(pedidoId,{numero_nfe:numero,serie_nfe:serie,chave_nfe:chave});
      if(r?.snapshot?.id && !r.snapshot.fechado_em){
        const agora=new Date().toISOString();
        const {error:erroRom}=await db().from("romaneios").update({numero_nfe:numero,serie_nfe:serie,chave_nfe:chave||null,status:"LIBERADO",updated_at:agora}).eq("id",r.snapshot.id);
        if(erroRom) throw erroRom;
      }
      fecharModalNfe();
      global.AtlasModal?.sucesso?.("NF-e registrada. Romaneio liberado para retirada.");
      await abrir(pedidoId);
      global.carregarTudo?.();
    }catch(e){
      mostrarErro(e?.message||String(e));
      if(botao){botao.disabled=false;botao.textContent="✓ Registrar NF-e";}
    }
  }

  function registrarNfe(pedidoId){ abrirModalNfe(pedidoId); }

  async function usuariosFiscais(){
    const banco=db();
    const {data:us,error}=await banco
      .from("usuarios_sistema")
      .select("id,nome,usuario,email,empresa_id,obra_id,perfil,cargo,ativo,permissoes")
      .eq("ativo",true);
    if(error) throw error;

    // Fiscal é uma responsabilidade explícita. Não usamos ADMIN/MASTER como
    // fallback para evitar enviar Romaneio a gestores que não atuam no fiscal.
    return (us||[]).filter(u=>temPermissaoFiscal(u));
  }

  async function notificarFiscal(pedidoId){
    const p=await pedido(pedidoId);
    if(p.exige_nfe!==true || upper(p.status_fiscal)==="NFE_EMITIDA") return {ok:false,notificacoes:0};
    const fiscais=await usuariosFiscais();
    const gestor=global.AtlasGestorNotificacoes;
    if(!gestor?.notificarLista || !fiscais.length) return {ok:false,notificacoes:0};
    const ids=fiscais.map(x=>Number(x.id)).filter(Number.isFinite);
    const {data:existentes,error:erroExistentes}=await db()
      .from("notificacoes")
      .select("usuario_destino_id")
      .eq("pedido_id",p.id)
      .eq("tipo","ROMANEIO_AGUARDANDO_NFE")
      .in("usuario_destino_id",ids);
    if(erroExistentes) throw erroExistentes;

    const jaNotificados=new Set((existentes||[]).map(x=>Number(x.usuario_destino_id)));
    const pendentes=fiscais.filter(x=>!jaNotificados.has(Number(x.id)));

    let total=0;
    if(pendentes.length){
      total=await gestor.notificarLista(pendentes,{
        empresa_id:p.empresa_id||null,tipo:"ROMANEIO_AGUARDANDO_NFE",titulo:"🧾 Etapa fiscal liberada",
        mensagem:`Pedido ${p.codigo||("#"+p.id)} entrou em separação • Romaneio ${p.id} disponível para conferência e emissão da NF-e em paralelo.`,
        link:`atlas.html?m=expedicao&acao=romaneio&pedido=${encodeURIComponent(p.id)}`,pedido_id:p.id,obra_origem_id:p.obra_origem_id||null,obra_destino_id:p.obra_destino_id||p.obra_id||null
      });
    }

    const destinatarios=fiscais.map(x=>({id:x.id,nome:x.nome}));
    return {
      ok:(total+jaNotificados.size)>0,
      notificacoes:total,
      ja_existentes:jaNotificados.size,
      destinatarios
    };
  }

  global.addEventListener("click",()=>document.getElementById("bdrExportMenu")?.classList.remove("ativo"));
  global.AtlasRomaneio={__loaded:true,rpFiscalAcao,rpFiscalToggle,rpFiscalArquivoMudou,rpFiscalLimpar,rpFiscalPrevia,rpFiscalImportarXml,rpFiscalBaixar,baixarDocumentoRemessa,visualizarDocumentoRemessa,visualizarFiscalAtual,rpFiscalSaida,montar,abrir,abrirRemessa,abrirDocumentoPedido,abaDocumento,regularizarFiscalPedido,mostrarDetalhesAssinaturas,atualizarAssinaturas,assinarSaida,assinarMotoristaNesteAparelho,usarAssinaturaPessoal,criarLinkMotorista,copiarLink,copiarDocumento,copiarItensNfe,limparAssinatura,fecharAssinatura,salvarAssinatura,fechar,imprimir,selecionarValor,marcarItemFiscal,marcarTodosFiscal,salvarValoresFiscais,toggleExportar,exportarExcel,exportarWord,abrirTransporte,salvarTransporte,registrarNfe,fecharModalNfe,confirmarNfe,notificarFiscal,garantirSnapshot,buscarSnapshot,carregarDoSnapshot,obterRomaneio};
})(window);
