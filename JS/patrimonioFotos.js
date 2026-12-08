'use strict';

// Atlas Files API: galeria privada. Registrar antes do middleware global de erros.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const DIRETORIO = '/srv/sathdata/atlas/patrimonio-fotos';
const TIPOS = new Set(['FOTO_REAL', 'CONSERVACAO', 'ETIQUETA', 'NUMERO_SERIE', 'DIMENSOES', 'AVARIAS', 'OUTROS']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAMPOS = 'id,patrimonio_id,obra_id,usuario_id,tipo,descricao,created_at';

function idValido(id) {
  return typeof id === 'string' && /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
}
function caminho(id, foto) {
  if (!idValido(id) || !UUID.test(foto)) throw new Error('Identificador inválido');
  return path.join(DIRETORIO, `${id}-${foto.toLowerCase()}.webp`);
}
function erro(res, status, mensagem) {
  return res.status(status).json({ok: false, error: mensagem});
}
function rota(fn) {
  return (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);
}
async function existeArquivo(arquivo) {
  try { return (await fs.lstat(arquivo)).isFile(); }
  catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

module.exports = function registrarFotosPatrimonio(app, {exigirAutenticacao, exigirUsuarioAtlas, upload, sharp}) {
  const autenticado = [exigirAutenticacao, exigirUsuarioAtlas];

  const validarPatrimonio = rota(async (req, res, next) => {
    const id = req.params.id;
    if (!idValido(id)) return erro(res, 400, 'Patrimônio inválido.');
    const {data: p, error} = await req.dbUsuario.from('patrimonio')
      .select('id,obra_id,ativo').eq('id', id).maybeSingle();
    if (error) return erro(res, 503, 'Não foi possível conferir o patrimônio.');
    if (!p || !p.obra_id) return erro(res, 404, 'Patrimônio indisponível.');
    const acesso = await req.dbUsuario.rpc('atlas_tem_acesso_obra', {p_obra_id: p.obra_id});
    if (acesso.error) return erro(res, 503, 'Não foi possível conferir o acesso à obra.');
    if (acesso.data !== true) return erro(res, 404, 'Patrimônio indisponível.');
    req.patrimonioFoto = p;
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });

  const permitirEdicao = rota(async (req, res, next) => {
    if (req.patrimonioFoto.ativo !== true) return erro(res, 403, 'Patrimônio inativo.');
    const {data: u, error} = await req.dbUsuario.from('usuarios_sistema')
      .select('owner_sistema,permissoes,ativo').eq('id', req.usuarioAtlas.id).maybeSingle();
    if (error) return erro(res, 503, 'Não foi possível conferir a permissão.');
    const permissoes = new Set(String(u?.permissoes || '').toUpperCase().split(/[,;|]/).map(v => v.trim()));
    if (u?.ativo !== true || !(u.owner_sistema === true || permissoes.has('PATRIMONIO_EDITAR') || permissoes.has('EDITAR_PATRIMONIO'))) {
      return erro(res, 403, 'Sem permissão para editar fotos do patrimônio.');
    }
    next();
  });

  const base = '/api/patrimonios/:id/fotos';
  const proteger = [...autenticado, validarPatrimonio];

  app.get(base, ...proteger, rota(async (req, res) => {
    const id = req.params.id;
    const [fotos, capa] = await Promise.all([
      req.dbUsuario.from('atlas_patrimonio_fotos').select(CAMPOS).eq('patrimonio_id', id).order('created_at', {ascending: true}),
      req.dbUsuario.from('atlas_patrimonio_capas').select('foto_id').eq('patrimonio_id', id).maybeSingle()
    ]);
    if (fotos.error || capa.error) return erro(res, 503, 'Não foi possível consultar as fotos.');
    return res.json({ok: true, fotos: fotos.data || [], capa_id: capa.data?.foto_id || null});
  }));

  app.get(`${base}/:fotoId/imagem`, ...proteger, rota(async (req, res, next) => {
    const {id, fotoId} = req.params;
    if (!UUID.test(fotoId)) return erro(res, 400, 'Foto inválida.');
    const {data, error} = await req.dbUsuario.from('atlas_patrimonio_fotos')
      .select('id').eq('patrimonio_id', id).eq('id', fotoId).maybeSingle();
    if (error) return erro(res, 503, 'Não foi possível conferir a foto.');
    if (!data) return erro(res, 404, 'Foto indisponível.');
    const arquivo = caminho(id, fotoId);
    if (!await existeArquivo(arquivo)) return erro(res, 404, 'Arquivo de foto indisponível.');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('image/webp');
    res.sendFile(arquivo, {cacheControl: false, lastModified: false, acceptRanges: false}, e => {
      if (e) next(e);
    });
  }));

  app.post(base, ...proteger, permitirEdicao, upload.single('imagem'), rota(async (req, res) => {
    if (!req.file) return erro(res, 400, 'Nenhuma imagem recebida.');
    const tipo = String(req.body?.tipo || 'FOTO_REAL');
    const descricao = String(req.body?.descricao || '').trim();
    if (!TIPOS.has(tipo) || descricao.length > 500) return erro(res, 400, 'Tipo ou descrição inválidos.');
    let dados;
    try {
      const imagem = sharp(req.file.buffer, {failOn: 'error', limitInputPixels: 40_000_000});
      const meta = await imagem.metadata();
      if (!['jpeg', 'png', 'webp'].includes(meta.format) || !meta.width || !meta.height || (meta.pages || 1) > 1) throw new Error('Imagem inválida');
      dados = await imagem.rotate().resize({width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true})
        .webp({quality: 84, effort: 4}).toBuffer();
    } catch (_) { return erro(res, 400, 'Imagem inválida, corrompida ou não suportada.'); }
    const fotoId = crypto.randomUUID();
    const arquivo = caminho(req.params.id, fotoId);
    await fs.mkdir(DIRETORIO, {recursive: true, mode: 0o700});
    await fs.writeFile(arquivo, dados, {flag: 'wx', mode: 0o600});
    const registro = {id: fotoId, patrimonio_id: req.params.id, obra_id: req.patrimonioFoto.obra_id,
      usuario_id: req.usuarioAtlas.id, tipo, descricao};
    // Se a resposta do banco for incerta, não apagar um arquivo possivelmente já registrado.
    const resultado = await req.dbUsuario.from('atlas_patrimonio_fotos').insert(registro).select(CAMPOS).single();
    if (resultado.error || !resultado.data) {
      const conferir = await req.dbUsuario.from('atlas_patrimonio_fotos').select(CAMPOS).eq('id', fotoId).eq('patrimonio_id', req.params.id).maybeSingle();
      if (!conferir.error && conferir.data) return res.status(201).json({ok: true, foto: conferir.data});
      if (!conferir.error && !conferir.data && /^(23|22|42501)/.test(String(resultado.error?.code || ''))) await fs.unlink(arquivo);
      return erro(res, 409, 'Não foi possível registrar a foto. Atualize a galeria antes de tentar novamente.');
    }
    return res.status(201).json({ok: true, foto: resultado.data});
  }));

  // PUT escolhe a capa; DELETE somente restaura a referência, sem excluir a fotografia.
  const capa = '/api/patrimonios/:id/capa';
  app.put(capa, ...proteger, permitirEdicao, rota(async (req, res) => {
    const id = req.params.id, fotoId = req.body?.foto_id;
    if (typeof fotoId !== 'string' || !UUID.test(fotoId)) return erro(res, 400, 'Foto inválida.');
    const {data, error} = await req.dbUsuario.from('atlas_patrimonio_fotos')
      .select('id').eq('patrimonio_id', id).eq('id', fotoId).maybeSingle();
    if (error) return erro(res, 503, 'Não foi possível conferir a foto.');
    if (!data || !await existeArquivo(caminho(id, fotoId))) return erro(res, 404, 'Foto indisponível.');
    const r = await req.dbUsuario.from('atlas_patrimonio_capas').upsert({patrimonio_id: id, foto_id: fotoId}, {onConflict: 'patrimonio_id'}).select('foto_id').single();
    if (r.error || !r.data) return erro(res, 403, 'Não foi possível alterar a capa.');
    return res.json({ok: true, capa_id: r.data.foto_id});
  }));
  app.delete(capa, ...proteger, permitirEdicao, rota(async (req, res) => {
    const {error} = await req.dbUsuario.from('atlas_patrimonio_capas').delete().eq('patrimonio_id', req.params.id);
    if (error) return erro(res, 403, 'Não foi possível restaurar a referência.');
    return res.json({ok: true, capa_id: null});
  }));
};
