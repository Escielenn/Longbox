export type ArchiveFormat = 'zip' | 'rar4' | 'rar5' | '7z' | 'tar' | 'pdf' | 'unknown';

/** How much of a file's start detectFormat needs: a tar names itself 257 bytes in, and a PDF may start anywhere in its first kilobyte. */
export const DETECT_BYTES = 1024;

function starts(bytes: Uint8Array, sig: number[], at = 0): boolean {
  if (bytes.byteLength < at + sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[at + i] !== sig[i]) return false;
  return true;
}

/**
 * Identify an archive by its first bytes. Comic files are often misnamed
 * (a ".cbr" that is really a ZIP and vice versa), so the extension is ignored.
 */
export function detectFormat(head: Uint8Array): ArchiveFormat {
  if (starts(head, [0x50, 0x4b, 0x03, 0x04]) || starts(head, [0x50, 0x4b, 0x05, 0x06]) || starts(head, [0x50, 0x4b, 0x07, 0x08])) return 'zip';
  if (starts(head, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])) return 'rar5';
  if (starts(head, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00])) return 'rar4';
  if (starts(head, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) return '7z';
  if (starts(head, [0x25, 0x50, 0x44, 0x46])) return 'pdf';
  // "ustar" in the first header, from POSIX and GNU tar alike.
  if (starts(head, [0x75, 0x73, 0x74, 0x61, 0x72], 257)) return 'tar';
  // A PDF may have a few bytes of something else before its "%PDF-".
  for (let i = 1; i + 5 <= Math.min(head.byteLength, DETECT_BYTES); i++) if (starts(head, [0x25, 0x50, 0x44, 0x46, 0x2d], i)) return 'pdf';
  return 'unknown';
}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|avif|bmp|jxl)$/i;

export function isImageName(name: string): boolean {
  if (!IMAGE_EXT.test(name)) return false;
  const base = name.split('/').pop() ?? name;
  if (base.startsWith('._') || base.startsWith('.')) return false;
  if (/(^|\/)__MACOSX\//i.test(name)) return false;
  return true;
}

export function formatName(format: ArchiveFormat): string {
  switch (format) {
    case 'zip':
      return 'CBZ (ZIP)';
    case 'rar4':
    case 'rar5':
      return 'CBR (RAR)';
    case '7z':
      return 'CB7 (7-Zip)';
    case 'tar':
      return 'CBT (tar)';
    case 'pdf':
      return 'PDF';
    default:
      return 'unknown';
  }
}
