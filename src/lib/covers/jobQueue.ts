/** The cover jobs waiting their turn, most urgent first. */
import type { FileEntry } from '../types';

export interface Job {
  file: FileEntry;
  priority: number;
  seq: number;
  /** Asked for from Settings ("Find missing covers") rather than by a cover coming into view. */
  manual: boolean;
  attempts: number;
}

/**
 * Jobs waiting their turn, by file. A heap hands out the most urgent first
 * (highest priority, then the latest request: what's on screen now), so
 * queueing 30,000 covers costs a moment rather than seconds of frozen screen.
 * A bumped or cancelled job leaves a stale heap entry behind, skipped when it
 * comes up.
 */
export class JobQueue {
  private heap: Array<{ job: Job; seq: number }> = [];
  private jobs = new Map<string, Job>();

  get size(): number {
    return this.jobs.size;
  }

  get(hash: string): Job | undefined {
    return this.jobs.get(hash);
  }

  has(hash: string): boolean {
    return this.jobs.has(hash);
  }

  values(): IterableIterator<Job> {
    return this.jobs.values();
  }

  /** Add a job, or re-file one whose priority or seq changed. */
  put(job: Job): void {
    this.jobs.set(job.file.hash, job);
    this.heap.push({ job, seq: job.seq });
    this.up(this.heap.length - 1);
  }

  delete(hash: string): void {
    this.jobs.delete(hash);
    if (!this.jobs.size) this.heap = [];
  }

  take(): Job | undefined {
    while (this.heap.length) {
      const top = this.heap[0];
      const last = this.heap.pop()!;
      if (this.heap.length) {
        this.heap[0] = last;
        this.down(0);
      }
      const job = top.job;
      if (this.jobs.get(job.file.hash) !== job || job.seq !== top.seq) continue; // stale
      this.jobs.delete(job.file.hash);
      return job;
    }
    return undefined;
  }

  private before(a: { job: Job; seq: number }, b: { job: Job; seq: number }): boolean {
    return a.job.priority > b.job.priority || (a.job.priority === b.job.priority && a.seq > b.seq);
  }

  private up(i: number): void {
    const h = this.heap;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.before(h[i], h[parent])) break;
      [h[i], h[parent]] = [h[parent], h[i]];
      i = parent;
    }
  }

  private down(i: number): void {
    const h = this.heap;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let best = i;
      if (l < h.length && this.before(h[l], h[best])) best = l;
      if (r < h.length && this.before(h[r], h[best])) best = r;
      if (best === i) return;
      [h[i], h[best]] = [h[best], h[i]];
      i = best;
    }
  }
}
