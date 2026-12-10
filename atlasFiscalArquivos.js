'use strict';
/* Armazenamento interno de documentos fiscais. Não expõe rotas HTTP.
 * A camada chamadora deve autenticar, autorizar e validar o documento,
 * vincular seu hash à remessa e manter auditoria no banco antes de entregá-lo.
 * Nunca servir este diretório via express.static. Não há exclusão automática.
 */
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { gzip, gunzip } = require('node:zlib');
const { promisify } = require('node:util');
const comprimir = promisify(gzip), descomprimir = promisify(gunzip);
const LIMITE = Object.freeze({ XML: 5 * 1024 * 1024, DANFE: 20 * 1024 * 1024 });
const digest = b => createHash('sha256').update(b).digest('hex');
function validarTipo(tipo) {
  if (!Object.hasOwn(LIMITE, tipo)) throw new Error('Tipo de documento inválido.');
}
function validarBytes(tipo, bytes) {
  validarTipo(tipo);
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > LIMITE[tipo]) throw new Error('Tamanho de documento inválido.');
  if (tipo === 'DANFE' && !bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('Arquivo não possui cabeçalho PDF.');
  // Apenas verificação preliminar. Autorização SEFAZ, assinatura e estrutura
  // XML devem ser verificadas pela camada fiscal; não considerar isto uma validação NF-e.
  if (tipo === 'XML') {
    const inicio = bytes.subarray(0, Math.min(bytes.length, 4096)).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    if (!inicio.startsWith('<')) throw new Error('Arquivo não parece XML UTF-8.');
    const texto = bytes.toString('utf8');
    if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(texto) || texto.includes('\u0000')) throw new Error('XML contém declaração não permitida ou bytes nulos.');
  }
}
function criarArmazenamentoFiscal(raiz) {
  if (typeof raiz !== 'string' || !path.isAbsolute(raiz)) throw new Error('Informe um diretório privado absoluto.');
  const base = path.resolve(raiz);
  if (base === path.parse(base).root) throw new Error('Diretório privado inválido.');
  function localizar(hash, codec) {
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || !['gzip','original'].includes(codec)) throw new Error('Referência de arquivo inválida.');
    return path.join(base, hash.slice(0,2), hash + (codec === 'gzip' ? '.gz' : '.bin'));
  }
  async function ler(meta) {
    if (!meta || typeof meta !== 'object') throw new Error('Referência inválida.');
    const { tipo, hash, codec, tamanhoOriginal, tamanhoArmazenado } = meta;
    validarTipo(tipo);
    if (!Number.isSafeInteger(tamanhoOriginal) || tamanhoOriginal < 1 || tamanhoOriginal > LIMITE[tipo] || !Number.isSafeInteger(tamanhoArmazenado) || tamanhoArmazenado < 1 || tamanhoArmazenado > LIMITE[tipo]) throw new Error('Metadados de tamanho inválidos.');
    const fd = await fs.open(localizar(hash, codec), constants.O_RDONLY | constants.O_NOFOLLOW);
    let stored;
    try {
      const st = await fd.stat();
      if (!st.isFile() || st.size !== tamanhoArmazenado) throw new Error('Tamanho armazenado divergente.');
      // Diretório é exclusivo da conta do serviço; nenhum escritor externo autorizado.
      stored = await fd.readFile();
      if (stored.length !== tamanhoArmazenado) throw new Error('Arquivo alterado durante leitura.');
    } finally { await fd.close(); }
    const original = codec === 'gzip' ? await descomprimir(stored, { maxOutputLength: LIMITE[tipo] }) : stored;
    if (original.length !== tamanhoOriginal || digest(original) !== hash) throw new Error('Integridade do documento inválida.');
    validarBytes(tipo, original);
    return original;
  }
  async function guardar(tipo, bytes) {
    validarBytes(tipo, bytes);
    const original = Buffer.from(bytes); // cópia para evitar alteração durante operações assíncronas
    const hash = digest(original);
    const compacto = await comprimir(original, { level: 6 });
    const codec = compacto.length < original.length ? 'gzip' : 'original';
    const armazenado = codec === 'gzip' ? compacto : original;
    const meta = { tipo, hash, codec, tamanhoOriginal: original.length, tamanhoArmazenado: armazenado.length };
    const destino = localizar(hash, codec);
    await fs.mkdir(path.dirname(destino), { recursive: true, mode: 0o700 });
    const temporario = path.join(path.dirname(destino), '.' + randomUUID() + '.tmp');
    let criado = false, deduplicado = false;
    try {
      const fd = await fs.open(temporario, 'wx', 0o600);
      criado = true;
      try { await fd.writeFile(armazenado); await fd.sync(); } finally { await fd.close(); }
      try { await fs.link(temporario, destino); }
      catch (err) { if (err.code !== 'EEXIST') throw err; deduplicado = true; }
      // Uma duplicata é reutilizada somente se o arquivo existente for íntegro.
      await ler(meta);
      const dir = await fs.open(path.dirname(destino), constants.O_RDONLY | constants.O_DIRECTORY);
      try { await dir.sync(); } finally { await dir.close(); }
      return { ...meta, deduplicado };
    } finally { if (criado) await fs.unlink(temporario); }
  }
  return Object.freeze({ guardar, ler });
}
module.exports = { criarArmazenamentoFiscal, LIMITE };
