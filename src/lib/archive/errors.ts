/**
 * Why an archive can't be read, kept apart from the code that reads archives:
 * the cover code on the page needs these at once, but the unzip and unrar code
 * only when it actually opens a comic.
 */
import { formatName, type ArchiveFormat } from './detect';

export class ArchiveError extends Error {
  constructor(
    readonly code: 'not-archive' | 'encrypted' | 'unsupported-compression' | 'corrupt' | 'unsupported-format' | 'empty',
    message: string,
  ) {
    super(message);
  }
}

/** Files Longbox can't open, with a reason worth showing. Null for the kinds it reads: CBZ, CBR, CB7, CBT and PDF. */
export function formatError(format: ArchiveFormat): ArchiveError | null {
  if (format === 'zip' || format === 'rar4' || format === 'rar5' || format === '7z' || format === 'tar' || format === 'pdf') return null;
  return new ArchiveError('not-archive', `Longbox doesn’t recognise this file (${formatName(format)}). It may be damaged or still uploading.`);
}
