import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { useSyncExternalStore } from 'react';
import { ApiError, getCurrentUser } from './api';
import { serverReachableHint } from './desktop';
import { clearOfflineAttempt, downloadChapter, flushOfflineDownloadReports, invalidateDownloadedSeries, isDownloaded } from './downloads';
import { inspectTransfer, releaseTransfer, stagedChapter, submitTransfer, supportsBackgroundDownloads } from './offlineTransfer';

export type OfflineFailure = 'storage' | 'network' | 'transfer';
type Finished = (result: { id: string; saved: number; total: number; error: OfflineFailure | null }) => void;
type State = 'queued' | 'saving' | 'transferring' | 'preparing' | 'failed';
export interface OfflineJob {
  id: string; ownerId: string; seriesId: string; seriesTitle: string; bookIds: string[];
  saved: number; state: State; pagesDone: number; pagesTotal: number;
  received: number; totalBytes: number | null; error: OfflineFailure | null;
}
interface Chapter { bookId: string; handle: string; saved: boolean; submitted: boolean; problem?: OfflineFailure }
interface Batch {
  id: string; ownerId: string; seriesId: string; seriesTitle: string; chapters: Chapter[];
  error: OfflineFailure | null; foreground: boolean;
}
interface JobsDB extends DBSchema {
  jobs: { key: string; value: Batch; indexes: { owner: string } };
}
let opening: Promise<IDBPDatabase<JobsDB>> | undefined;
function database() {
  return opening ??= openDB<JobsDB>('uchiyomi-offline-jobs', 1, {
    upgrade(db) { db.createObjectStore('jobs', { keyPath: 'id' }).createIndex('owner', 'ownerId'); },
  }).catch(error => { opening = undefined; throw error; });
}

const empty: OfflineJob[] = [];
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
let view: OfflineJob[] = empty;
let current: Worker | undefined;
export function useOfflineJobs(ownerId: string | null) {
  return useSyncExternalStore(subscribe, () => ownerId && current?.owner === ownerId && getCurrentUser() === ownerId ? view : empty, () => empty);
}
const isOwner = (owner: string) => owner === getCurrentUser();
function requireOwner(owner: string) { if (!isOwner(owner)) throw new Error('Offline download account changed'); }

function publish(jobs: OfflineJob[]) {
  view = jobs;
  listeners.forEach(fn => fn());
}
type Detail = Pick<OfflineJob, 'state' | 'pagesDone' | 'pagesTotal' | 'received' | 'totalBytes'>;
const initial: Detail = { state: 'queued', pagesDone: 0, pagesTotal: 0, received: 0, totalBytes: null };
function summary(batch: Batch, detail: Detail = initial): OfflineJob {
  return { id: batch.id, ownerId: batch.ownerId, seriesId: batch.seriesId, seriesTitle: batch.seriesTitle,
    bookIds: batch.chapters.map(c => c.bookId), saved: batch.chapters.filter(c => c.saved).length,
    ...detail, state: batch.error ? 'failed' : detail.state, error: batch.error };
}

export async function queueOfflineChapters(ownerId: string, seriesId: string, seriesTitle: string, bookIds: string[]) {
  requireOwner(ownerId);
  const db = await database();
  const tx = db.transaction('jobs', 'readwrite');
  const batches = await tx.store.index('owner').getAll(ownerId);
  requireOwner(ownerId);
  // One transaction keeps repeated taps and separate tabs from scheduling the same chapter twice.
  const scheduled = new Set(batches.flatMap(b => b.chapters.map(c => c.bookId)));
  const chapters = [...new Set(bookIds)].filter(id => !scheduled.has(id))
    .map(bookId => ({ bookId, handle: crypto.randomUUID(), submitted: false, saved: false }));
  if (chapters.length) await tx.store.add({ id: crypto.randomUUID(), ownerId, seriesId, seriesTitle, chapters, error: null, foreground: !supportsBackgroundDownloads() });
  await tx.done;
  current?.changed();
}

async function editFailed(ownerId: string, jobId: string, dismiss: boolean) {
  requireOwner(ownerId);
  const db = await database();
  const batch = await db.get('jobs', jobId);
  if (!batch?.error || batch.ownerId !== ownerId) return;
  await exclusive(jobId, async () => {
    const row = await db.get('jobs', jobId);
    if (!row?.error || row.ownerId !== ownerId) return;
    requireOwner(ownerId);
    for (const chapter of row.chapters.filter(c => !c.saved)) {
      await clearOfflineAttempt(chapter.bookId, ownerId, chapter.handle);
      if (!chapter.submitted) continue;
      // Preserve healthy files and outstanding transfers on retry. Corrupt files need a new copy.
      const status = dismiss ? null : await inspectTransfer(ownerId, chapter.handle);
      const keep = status && status.state !== 'failed' && chapter.problem !== 'transfer';
      if (!keep) { await releaseTransfer(ownerId, chapter.handle); chapter.submitted = false; }
    }
    requireOwner(ownerId);
    if (dismiss) await db.delete('jobs', jobId);
    else {
      row.error = null;
      for (const chapter of row.chapters) delete chapter.problem;
      await db.put('jobs', row);
    }
    current?.changed();
  });
}
export const retryOfflineJob = (owner: string, id: string) => editFailed(owner, id, false);
export const dismissOfflineJob = (owner: string, id: string) => editFailed(owner, id, true);

async function exclusive(id: string, run: () => Promise<void>, skipBusy = false) {
  if (navigator.locks) {
    await navigator.locks.request('uchiyomi-offline-' + id, { ifAvailable: skipBusy }, lock => lock ? run() : undefined);
  } else await run();
}

function classify(error: unknown): OfflineFailure {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'storage';
  if (!serverReachableHint() || error instanceof TypeError || (error instanceof ApiError && error.status >= 500)) return 'network';
  return 'transfer';
}

class Worker {
  readonly channel: BroadcastChannel | null;
  private running = false;
  private again = false;
  private timer?: ReturnType<typeof setTimeout>;
  private build = 0;
  private details = new Map<string, Detail>();
  private pollFrom = new Map<string, number>();
  constructor(readonly owner: string, private readonly onFinished?: Finished) {
    this.channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('uchiyomi-offline-jobs');
    if (this.channel) this.channel.onmessage = event => {
      if (event.data?.owner !== owner) return;
      if (event.data.chaptersChanged) invalidateDownloadedSeries();
      if (event.data.detail && event.data.id) {
        this.update(event.data.id, event.data.detail, false);
      } else this.changed(false);
    };
  }
  get active() { return current === this && isOwner(this.owner); }
  stop() { clearTimeout(this.timer); this.channel?.close(); }
  private finished(batch: Batch) {
    if (this.active) this.onFinished?.({ id: batch.id, saved: batch.chapters.filter(c => c.saved).length,
      total: batch.chapters.length, error: batch.error });
  }
  changed(notify = true) {
    if (!this.active) return;
    if (notify) this.channel?.postMessage({ owner: this.owner });
    if (this.running) void this.refresh().catch(() => {});
    this.wake();
  }
  update(id: string, detail: Detail, notify = true) {
    if (!this.active) return;
    this.details.set(id, detail);
    publish(view.map(job => job.id === id && !job.error ? { ...job, ...detail } : job));
    if (notify) this.channel?.postMessage({ owner: this.owner, id, detail });
  }
  async refresh() {
    const version = ++this.build;
    const db = await database();
    const rows = await db.getAllFromIndex('jobs', 'owner', this.owner);
    if (this.active && version === this.build) {
      const ids = new Set(rows.map(r => r.id));
      for (const id of this.details.keys()) if (!ids.has(id)) this.details.delete(id);
      for (const id of this.pollFrom.keys()) if (!ids.has(id)) this.pollFrom.delete(id);
      publish(rows.map(r => summary(r, this.details.get(r.id))));
    }
    return rows;
  }
  wake = () => {
    if (!this.active) return;
    if (this.running) { this.again = true; return; }
    clearTimeout(this.timer);
    this.running = true;
    void this.process().catch(() => { /* An unavailable IndexedDB can be retried on focus. */ }).finally(() => {
      this.running = false;
      if (!this.active) return;
      if (this.again) { this.again = false; this.wake(); }
      else if (view.some(job => !job.error)) this.timer = setTimeout(this.wake, 1500);
    });
  };
  private async process() {
    for (const row of await this.refresh()) {
      if (!this.active) return;
      if (!row.error) await exclusive(row.id, async () => {
        const db = await database();
        const batch = await db.get('jobs', row.id);
        if (!this.active || !batch || batch.error || batch.ownerId !== this.owner) return;
        try { await this.advance(db, batch); }
        catch (error) {
          if (!this.active) return;
          batch.error = classify(error);
          await db.put('jobs', batch);
          await this.refresh();
          this.finished(batch);
          this.channel?.postMessage({ owner: this.owner });
        }
      }, true);
    }
  }

  private async advance(db: IDBPDatabase<JobsDB>, batch: Batch) {
    const owner = this.owner;
    const save = async (chaptersChanged = false) => {
      await db.put('jobs', batch);
      if (this.active) { await this.refresh(); this.channel?.postMessage({ owner, chaptersChanged }); }
    };
    if (!batch.foreground) {
      // Hand over every selected chapter before waiting for any transfer to finish.
      const waiting = batch.chapters.filter(c => !c.submitted && !c.saved && !c.problem);
      for (let i = 0; i < waiting.length && !batch.foreground; i += 4) {
        if (!this.active) return;
        const outcomes = await Promise.allSettled(waiting.slice(i, i + 4).map(async c => {
          if (await isDownloaded(c.bookId, owner)) { c.saved = true; return; }
          if (!await inspectTransfer(owner, c.handle)) await submitTransfer(owner, c.bookId, c.handle);
          c.submitted = true;
        }));
        const rejected = outcomes.find(r => r.status === 'rejected');
        if (rejected?.status === 'rejected') {
          if (rejected.reason instanceof ApiError && [404, 405].includes(rejected.reason.status) && !batch.chapters.some(c => c.submitted)) {
            batch.foreground = true;
          } else {
            // Jobs already handed to iOS can still finish and be imported without a connection.
            outcomes.forEach((result, n) => {
              if (result.status === 'rejected') waiting[i + n].problem = classify(result.reason);
            });
          }
        }
        await save();
      }
    }
    const outstanding = batch.chapters.filter(c => !c.saved && !c.problem);
    // Inspect a rotating window: iOS can finish chapters out of order. Avoid polling hundreds
    // of handles each second while still importing the ones that finished first.
    let checking = outstanding;
    if (!batch.foreground && outstanding.length > 16) {
      const start = (this.pollFrom.get(batch.id) ?? 0) % outstanding.length;
      checking = [...outstanding.slice(start), ...outstanding.slice(0, start)].slice(0, 16);
      this.pollFrom.set(batch.id, start + checking.length);
    }
    const progress = (state: State, pagesDone = 0, pagesTotal = 0, received = 0, totalBytes: number | null = null) =>
      this.update(batch.id, { state, pagesDone, pagesTotal, received, totalBytes });
    let pending: { received: number; total: number | null } | undefined;
    for (const c of checking) {
      if (!this.active) return;
      try {
        if (!await isDownloaded(c.bookId, owner)) {
          if (batch.foreground) {
            progress('saving');
            await downloadChapter(c.bookId, (p, n) => progress('saving', p, n), owner, undefined, c.handle);
          } else {
            const status = await inspectTransfer(owner, c.handle);
            if (!status || status.state === 'failed') throw new Error('Background transfer interrupted');
            if (status.state !== 'ready') { pending ??= status; continue; }
            progress('preparing');
            const source = await stagedChapter(owner, c.bookId, batch.seriesId, c.handle);
            await downloadChapter(c.bookId, (p, n) => progress('preparing', p, n), owner, source, c.handle);
          }
        }
        if (!this.active) return;
        // The committed chapter makes replay after a crash idempotent.
        if (c.submitted) { await releaseTransfer(owner, c.handle); c.submitted = false; }
        c.saved = true;
        await save(true);
      } catch (error) {
        if (!this.active) return;
        const reason = classify(error);
        if (batch.foreground || reason === 'storage') throw error;
        c.problem = reason;
        await save();
      }
    }
    if (pending) progress('transferring', 0, 0, pending.received, pending.total);
    if (batch.chapters.some(c => !c.saved && !c.problem)) return;
    const failed = batch.chapters.find(c => c.problem);
    if (failed?.problem) { batch.error = failed.problem; await save(); this.finished(batch); }
    else if (batch.chapters.every(c => c.saved)) {
      await db.delete('jobs', batch.id);
      this.finished(batch);
      if (this.active) { await this.refresh(); this.channel?.postMessage({ owner }); }
    }
  }
}

export function startOfflineWorker(owner: string, onFinished?: Finished) {
  current?.stop();
  const worker = new Worker(owner, onFinished);
  current = worker;
  publish(empty);
  const resume = () => {
    worker.wake();
    if (worker.active && document.visibilityState !== 'hidden' && serverReachableHint())
      void flushOfflineDownloadReports(owner).catch(() => {});
  };
  resume();
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', resume);
  return () => {
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', resume);
    worker.stop();
    if (current === worker) { current = undefined; publish(empty); }
  };
}
