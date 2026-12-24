import type { ComicData } from '../lib/bigBlob';
import type { RarWant } from '../lib/archive/peek';
import type { ArchiveFormat } from '../lib/archive/detect';

export interface OpenResult {
  format: ArchiveFormat;
  pages: string[];
  comicInfoXml: string | null;
}

export interface PageResult {
  index: number;
  name: string;
  blob: Blob;
  mime: string;
  width: number;
  height: number;
}

export interface ThumbResult {
  blob: Blob;
  width: number;
  height: number;
}

export type WorkerRequest =
  | { type: 'open'; id: number; session: string; data: ComicData }
  | { type: 'page'; id: number; session: string; index: number }
  | { type: 'close'; id: number; session: string }
  | { type: 'rarFirst'; id: number; data: ArrayBuffer; want: RarWant }
  | { type: 'cover'; id: number; data: ArrayBuffer }
  | { type: 'thumb'; id: number; bytes: ArrayBuffer; mime: string; maxWidth: number };

export interface WorkerErrorPayload {
  message: string;
  code: string;
}

export type WorkerEvent =
  | { type: 'event'; session: string; event: 'progress'; extracted: number; total: number }
  | { type: 'event'; session: string; event: 'comicinfo'; xml: string }
  | { type: 'event'; session: string; event: 'error'; error: WorkerErrorPayload };

export type WorkerResponse =
  | { type: 'result'; id: number; value: unknown }
  | { type: 'error'; id: number; error: WorkerErrorPayload }
  | WorkerEvent;
