// Leitor mínimo de .zip (store/deflate, com zip64), sem dependências. Lê entrada por entrada, sem carregar o zip inteiro na memória.
const fs = require('fs');
const zlib = require('zlib');

function openZip(file) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size;
  const read = (pos, len) => { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, pos); return b; };
  const tailLen = Math.min(size, 65557 + 20), tail = read(size - tailLen, tailLen);
  let e = -1; for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('não é um arquivo .zip válido');
  let count = tail.readUInt16LE(e + 10), cdSize = tail.readUInt32LE(e + 12), cdOff = tail.readUInt32LE(e + 16);
  if (cdOff === 0xFFFFFFFF || count === 0xFFFF) {                    // zip64
    const loc = e - 20;
    if (loc < 0 || tail.readUInt32LE(loc) !== 0x07064b50) throw new Error('zip64 sem localizador');
    const rec = read(Number(tail.readBigUInt64LE(loc + 8)), 56);
    count = Number(rec.readBigUInt64LE(32)); cdSize = Number(rec.readBigUInt64LE(40)); cdOff = Number(rec.readBigUInt64LE(48));
  }
  const cd = read(cdOff, cdSize), entries = [];
  for (let p = 0, i = 0; i < count && p + 46 <= cd.length; i++) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('diretório central do zip corrompido');
    const flags = cd.readUInt16LE(p + 8), method = cd.readUInt16LE(p + 10), n = cd.readUInt16LE(p + 28), x = cd.readUInt16LE(p + 30), c = cd.readUInt16LE(p + 32);
    let comp = cd.readUInt32LE(p + 20), unc = cd.readUInt32LE(p + 24), off = cd.readUInt32LE(p + 42);
    const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + n).replace(/\\/g, '/');   // alguns compactadores do Windows gravam "\\"
    for (let q = p + 46 + n, end = q + x; q + 4 <= end;) {            // campo extra zip64
      const id = cd.readUInt16LE(q), len = cd.readUInt16LE(q + 2); let r = q + 4;
      if (id === 1) {
        if (unc === 0xFFFFFFFF) { unc = Number(cd.readBigUInt64LE(r)); r += 8; }
        if (comp === 0xFFFFFFFF) { comp = Number(cd.readBigUInt64LE(r)); r += 8; }
        if (off === 0xFFFFFFFF) off = Number(cd.readBigUInt64LE(r));
      }
      q += 4 + len;
    }
    if (!name.endsWith('/')) entries.push({ name, size: unc, read() {
      if (flags & 1) throw new Error('entrada criptografada: ' + name);
      const h = read(off, 30);
      if (h.readUInt32LE(0) !== 0x04034b50) throw new Error('cabeçalho local corrompido: ' + name);
      const data = read(off + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), comp);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error('método de compressão não suportado (' + method + '): ' + name);
    } });
    p += 46 + n + x + c;
  }
  return { entries, close: () => fs.closeSync(fd) };
}
module.exports = { openZip };
