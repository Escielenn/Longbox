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

/** Files Longbox can't open, with a reason worth showing. Null for CBZ and CBR. */
export function formatError(format: ArchiveFormat): ArchiveError | null {
  if (format === 'zip' || format === 'rar4' || format === 'rar5') return null;
  if (format === '7z') return new ArchiveError('unsupported-format', 'This is a CB7 (7-Zip) file. Longbox reads CBR and CBZ; converting it to CBZ will make it readable.');
  if (format === 'pdf') return new ArchiveError('unsupported-format', 'This file is a PDF, not a comic archive.');
  return new ArchiveError('not-archive', `Longbox doesn’t recognise this file (${formatName(format)}). It may be damaged or still uploading.`);
}
