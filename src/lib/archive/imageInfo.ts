/**
 * Reads an image's type and pixel size from its first bytes, without decoding
 * it. The reader uses the size to spot two-page spreads before they load.
 */
export interface ImageInfo {
  mime: string;
  width: number;
  height: number;
}

function be16(b: Uint8Array, o: number) {
  return (b[o] << 8) | b[o + 1];
}
function be32(b: Uint8Array, o: number) {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function le16(b: Uint8Array, o: number) {
  return b[o] | (b[o + 1] << 8);
}
function le24(b: Uint8Array, o: number) {
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
}
function le32s(b: Uint8Array, o: number) {
  return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
}
function ascii(b: Uint8Array, o: number, n: number) {
  let s = '';
  for (let i = 0; i < n && o + i < b.byteLength; i++) s += String.fromCharCode(b[o + i]);
  return s;
}

export function mimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'bmp':
      return 'image/bmp';
    case 'jxl':
      return 'image/jxl';
    default:
      return 'application/octet-stream';
  }
}

export function sniffImage(b: Uint8Array, nameHint = ''): ImageInfo {
  const fallback = { mime: mimeFromName(nameHint), width: 0, height: 0 };
  if (b.byteLength < 12) return fallback;

  if (b[0] === 0xff && b[1] === 0xd8) {
    let o = 2;
    while (o + 9 < b.byteLength) {
      if (b[o] !== 0xff) {
        o++;
        continue;
      }
      const marker = b[o + 1];
      if (marker === 0xff) {
        o++;
        continue;
      }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        o += 2;
        continue;
      }
      const len = be16(b, o + 2);
      const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSOF) return { mime: 'image/jpeg', height: be16(b, o + 5), width: be16(b, o + 7) };
      o += 2 + len;
    }
    return { mime: 'image/jpeg', width: 0, height: 0 };
  }
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') {
    return { mime: 'image/png', width: be32(b, 16), height: be32(b, 20) };
  }
  if (ascii(b, 0, 4) === 'GIF8') {
    return { mime: 'image/gif', width: le16(b, 6), height: le16(b, 8) };
  }
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
    const chunk = ascii(b, 12, 4);
    if (chunk === 'VP8 ' && b.byteLength >= 30) return { mime: 'image/webp', width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
    if (chunk === 'VP8L' && b.byteLength >= 25) {
      const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
      return { mime: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X' && b.byteLength >= 30) return { mime: 'image/webp', width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
    return { mime: 'image/webp', width: 0, height: 0 };
  }
  if (ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4);
    const mime = brand.startsWith('avi') ? 'image/avif' : 'image/heif';
    const limit = Math.min(b.byteLength - 16, 64 * 1024);
    for (let i = 0; i < limit; i++) {
      if (b[i] === 0x69 && ascii(b, i, 4) === 'ispe') return { mime, width: be32(b, i + 8), height: be32(b, i + 12) };
    }
    return { mime, width: 0, height: 0 };
  }
  if (b[0] === 0x42 && b[1] === 0x4d && b.byteLength >= 26) {
    return { mime: 'image/bmp', width: Math.abs(le32s(b, 18)), height: Math.abs(le32s(b, 22)) };
  }
  if ((b[0] === 0xff && b[1] === 0x0a) || ascii(b, 4, 4) === 'JXL ') return { mime: 'image/jxl', width: 0, height: 0 };
  return fallback;
}
