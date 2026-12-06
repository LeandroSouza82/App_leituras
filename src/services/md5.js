// MD5 (RFC 1321) puro, sem dependências. Usado só para comparar o conteúdo local com o
// eTag do Supabase Storage em fotos antigas (antes do SHA-256 no caminho). Não é segurança.

const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

export const md5DeBytes = (bytes) => {
  const tamanho = bytes.length;
  const blocos = ((tamanho + 8) >>> 6) + 1;
  const m = new Uint32Array(blocos * 16);
  for (let i = 0; i < tamanho; i++) m[i >> 2] |= bytes[i] << ((i % 4) * 8);
  m[tamanho >> 2] |= 0x80 << ((tamanho % 4) * 8);
  const bits = tamanho * 8;
  m[blocos * 16 - 2] = bits >>> 0;
  m[blocos * 16 - 1] = Math.floor(bits / 2 ** 32) >>> 0;

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let bloco = 0; bloco < blocos; bloco++) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const temp = d;
      d = c;
      c = b;
      const x = (a + f + K[i] + m[bloco * 16 + g]) >>> 0;
      b = (b + ((x << S[i]) | (x >>> (32 - S[i])))) >>> 0;
      a = temp;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  return [a0, b0, c0, d0]
    .map(v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, v >>> 24].map(x => x.toString(16).padStart(2, '0')).join(''))
    .join('');
};
