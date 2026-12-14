import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { useSyncExternalStore } from 'react';
import { ApiError, getCurrentUser } from './api';
import { serverReachableHint } from './desktop';
import { clearOfflineAttempt, downloadChapter, flushOfflineDownloadReports, invalidateDownloadedSeries, isDownloaded } from './downloads';
import {
  DeviceDownloaderUnavailable, inspectTransfer, InvalidChapterBundle, releaseTransfer, stagedChapter, submitTransfer,
  supportsBackgroundDownloads, supportsBatchTransferStatus, transferStatusReader,
} from './offlineTransfer';
import { batchBytes, type ChapterBytes, DownloadRates } from './offlineDownloadProgress';

export type OfflineFailure = 'storage' | 'network' | 'transfer' | 'device' | 'import';
type Finished = (result: { id: string; saved: number; total: number; error: OfflineFailure | null }) => void;
type Control = 'pausing' | 'paused' | 'cancelling';
type State = Control | 'queued' | 'saving' | 'transferring' | 'preparing' | 'reconnecting' | 'failed';
export interface OfflineJob {
  id: string; ownerId: string; seriesId: string; seriesTitle: string; bookIds: string[];
  saved: number; state: State; pagesDone: number; pagesTotal: number;
  /** Unsaved chapters already accepted by the device. Absent for foreground-only downloads. */
  submitted?: number;
  received: number; totalBytes: number | null; bytesPerSecond: number | null; error: OfflineFailure | null;
}
interface Chapter extends ChapterBytes {
  bookId: string; handle: string; submitted: boolean; problem?: OfflineFailure | 'corrupt'; importRetries?: number;
}
interface Batch {
  id: string; ownerId: string; seriesId: string; seriesTitle: string; chapters: Chapter[];
  error: OfflineFailure | null; foreground: boolean; control?: Control;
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
type Detail = Pick<OfflineJob, 'state' | 'pagesDone' | 'pagesTotal' | 'received' | 'totalBytes' | 'bytesPerSecond'>;
function summary(batch: Batch, detail?: Detail): OfflineJob {
  return { id: batch.id, ownerId: batch.ownerId, seriesId: batch.seriesId, seriesTitle: batch.seriesTitle,
    bookIds: batch.chapters.map(c => c.bookId), saved: batch.chapters.filter(c => c.saved).length,
    submitted: batch.foreground || batch.chapters.some(c => c.problem) ? undefined
      : batch.chapters.filter(c => c.submitted && !c.saved).length,
    pagesDone: 0, pagesTotal: 0, ...batchBytes(batch.chapters), ...detail,
    bytesPerSecond: batch.error || batch.control ? null : detail?.bytesPerSecond ?? null,
    state: batch.control ?? (batch.error ? 'failed' : detail?.state ?? 'queued'), error: batch.error };
}

function reservedBookIds(batches: Batch[]) {
  return new Set(batches.flatMap(b => b.chapters.map(c => c.bookId)));
}

// Read every outstanding batch, independent of the worker or this tab's progress snapshot.
export async function reservedOfflineBookIds(ownerId: string): Promise<ReadonlySet<string>> {
  requireOwner(ownerId);
  const db = await database();
  const batches = await db.getAllFromIndex('jobs', 'owner', ownerId);
  requireOwner(ownerId);
  return reservedBookIds(batches);
}

export async function queueOfflineChapters(ownerId: string, seriesId: string, seriesTitle: string, bookIds: string[]) {
  requireOwner(ownerId);
  const db = await database();
  const tx = db.transaction('jobs', 'readwrite');
  const batches = await tx.store.index('owner').getAll(ownerId);
  requireOwner(ownerId);
  // One transaction keeps repeated taps and separate tabs from scheduling the same chapter twice.
  const scheduled = reservedBookIds(batches);
  const chapters = [...new Set(bookIds)].filter(id => !scheduled.has(id))
    .map(bookId => ({ bookId, handle: crypto.randomUUID(), submitted: false, saved: false }));
  if (chapters.length) await tx.store.add({ id: crypto.randomUUID(), ownerId, seriesId, seriesTitle, chapters, error: null, foreground: !supportsBackgroundDownloads() });
  await tx.done;
  current?.changed();
}

// A stop request must survive a reload, even if the tab saving a chapter holds
// the job lock. Store it first and let the lock holder finish its atomic commit.
export async function controlOfflineJob(owner: string, id: string, action: 'pause' | 'resume' | 'cancel') {
  requireOwner(owner);
  const db = await database();
  const tx = db.transaction('jobs', 'readwrite');
  const row = await tx.store.get(id);
  requireOwner(owner);
  if (!row || row.ownerId !== owner || row.error || row.control === 'cancelling') return;
  if (action === 'resume') {
    if (row.control !== 'paused') return;
    delete row.control;
  } else {
    if (action === 'pause' && row.control) return;
    row.control = action === 'pause' ? 'pausing' : 'cancelling';
  }
  await tx.store.put(row);
  await tx.done;
  if (current?.owner !== owner || !isOwner(owner)) return;
  if (action !== 'resume') current.interrupt(id);
  current.changed();
}

// The worker may be saving a checkpoint while another tab requests a pause.
// Never resurrect a removed job or overwrite the newer request.
async function checkpoint(db: IDBPDatabase<JobsDB>, batch: Batch) {
  const tx = db.transaction('jobs', 'readwrite');
  const stored = await tx.store.get(batch.id);
  if (!stored || stored.ownerId !== batch.ownerId || stored.control === 'paused') return false;
  batch.control = stored.control;
  if (batch.control) batch.error = null;
  await tx.store.put(batch);
  await tx.done;
  return !batch.control;
}

// Use this fallback only for existing transfers. Submission still requires
// a complete preflight so an ambiguous reply cannot start another download.
async function existingTransfers(owner: string, chapters: Chapter[]) {
  if (supportsBatchTransferStatus()) {
    try {
      const inspect = await transferStatusReader(owner, chapters.map(c => c.handle));
      return { inspect, individual: false };
    } catch (error) {
      if (!(error instanceof DeviceDownloaderUnavailable) || readerIsHidden()) throw error;
    }
  }
  return { inspect: (id: string) => inspectTransfer(owner, id), individual: true };
}

// Under the same job lock as advance(). Ready bundles can resume offline.
// A partial native transfer restarts under a new handle so late delegate
// callbacks from the cancelled task cannot affect its replacement.
async function settleControl(db: IDBPDatabase<JobsDB>, batch: Batch) {
  const owner = batch.ownerId;
  const cancelling = batch.control === 'cancelling';
  // Cancellation can release a handle directly, even if a submission reply was lost.
  const transfers = batch.foreground || cancelling ? null : await existingTransfers(owner, batch.chapters.filter(c => !c.saved));
  for (const chapter of batch.chapters) {
    if (chapter.saved) continue;
    requireOwner(owner);
    await clearOfflineAttempt(chapter.bookId, owner, chapter.handle);
    if (!batch.foreground) {
      const status = await transfers?.inspect(chapter.handle);
      if (status?.state === 'ready') {
        chapter.submitted = true;
        continue;
      }
      if (cancelling || status) await releaseTransfer(owner, chapter.handle);
      chapter.handle = crypto.randomUUID();
      chapter.submitted = false;
    }
    delete chapter.received;
    delete chapter.expected;
  }
  requireOwner(owner);
  const tx = db.transaction('jobs', 'readwrite');
  const latest = await tx.store.get(batch.id);
  if (latest?.control !== batch.control || latest?.ownerId !== owner) return;
  requireOwner(owner);
  if (cancelling) await tx.store.delete(batch.id);
  else await tx.store.put({ ...batch, control: 'paused' });
  await tx.done;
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
    const remaining = row.chapters.filter(c => !c.saved);
    // Readers before automatic reconnection marked an accepted batch as failed
    // after 30 seconds. Resume observation by handle, even if the batch POST is
    // still failing. No new ticket or deletion is needed to check these files.
    if (!dismiss && row.error === 'device' && handedOff(row)) {
      row.error = null;
      await db.put('jobs', row);
      current?.changed();
      return;
    }
    const inspect = await transferStatusReader(ownerId, dismiss ? [] : remaining.filter(c => c.submitted).map(c => c.handle));
    for (const chapter of remaining) {
      // Preserve healthy files and outstanding transfers on retry. Corrupt files need a new copy.
      const status = chapter.submitted && !dismiss ? await inspect(chapter.handle) : null;
      const keep = status && status.state !== 'failed' && chapter.problem !== 'corrupt';
      if (!keep) {
        await clearOfflineAttempt(chapter.bookId, ownerId, chapter.handle);
        // A lost submission reply leaves submitted false even if iOS accepted the handle.
        if (chapter.submitted || (dismiss && !row.foreground)) await releaseTransfer(ownerId, chapter.handle);
        chapter.submitted = false;
        delete chapter.received;
        delete chapter.expected;
      }
    }
    requireOwner(ownerId);
    if (dismiss) await db.delete('jobs', jobId);
    else {
      row.error = null;
      for (const chapter of row.chapters) {
        delete chapter.problem;
        delete chapter.importRetries;
      }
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

function classify(error: unknown, usesServer: boolean): OfflineFailure {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return 'storage';
  if (error instanceof DeviceDownloaderUnavailable) return 'device';
  if (usesServer && (!serverReachableHint() || error instanceof TypeError || (error instanceof ApiError && error.status >= 500))) return 'network';
  return 'transfer';
}

// WebKit can interrupt a local IndexedDB transaction across suspension. Retry only
// the import of an already downloaded file; quota and validation errors need action.
function isInterruptedImport(error: unknown) {
  return error instanceof DOMException && ['UnknownError', 'AbortError', 'TransactionInactiveError'].includes(error.name);
}

function isControlled(state: State) {
  return state === 'paused' || state === 'pausing' || state === 'cancelling';
}

function readerIsHidden() { return document.visibilityState === 'hidden'; }

function handedOff(batch: Batch) {
  return !batch.foreground && batch.chapters.some(c => !c.saved && c.submitted && !c.problem)
    && batch.chapters.every(c => c.saved || c.submitted || c.problem);
}

class Worker {
  readonly channel: BroadcastChannel | null;
  private running = false;
  private activeRequest?: { id: string; controller: AbortController };
  private again = false;
  private timer?: ReturnType<typeof setTimeout>;
  private foregroundRateTimer?: ReturnType<typeof setInterval>;
  private build = 0;
  private details = new Map<string, Detail>();
  // Give the reader's on-device connection time to recover after unlock. Only count time
  // spent trying in the foreground; suspending the reader doesn't cancel URLSession.
  private reconnectSince = new Map<string, number>();
  private pollFrom = new Map<string, number>();
  private rates = new Map<string, DownloadRates>();
  constructor(readonly owner: string, private readonly onFinished?: Finished) {
    this.channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('uchiyomi-offline-jobs');
    if (this.channel) this.channel.onmessage = event => {
      if (event.data?.owner !== owner) return;
      if (event.data.interrupt) this.interrupt(event.data.interrupt, false);
      if (event.data.chaptersChanged) invalidateDownloadedSeries();
      if (event.data.detail && event.data.id) {
        // A tab on the previous reader still broadcasts single-chapter byte counts.
        if (!Object.hasOwn(event.data.detail, 'bytesPerSecond')) return;
        this.update(event.data.id, event.data.detail, false);
      } else this.changed(false);
    };
  }
  get active() { return current === this && isOwner(this.owner); }
  stop() { clearTimeout(this.timer); clearInterval(this.foregroundRateTimer); this.channel?.close(); }
  interrupt(id: string, notify = true) {
    if (this.activeRequest?.id === id) this.activeRequest.controller.abort();
    this.details.delete(id);
    this.rates.delete(id);
    if (notify) this.channel?.postMessage({ owner: this.owner, interrupt: id });
  }
  resetAfterVisibilityChange() {
    this.reconnectSince.clear();
    for (const rates of this.rates.values()) rates.reset();
    for (const [id, detail] of this.details) {
      if (detail.bytesPerSecond != null) this.update(id, { ...detail, bytesPerSecond: null }, false);
    }
  }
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
    publish(view.map(job => job.id === id && !job.error && !isControlled(job.state) ? { ...job, ...detail } : job));
    if (notify) this.channel?.postMessage({ owner: this.owner, id, detail });
  }
  async refresh() {
    const version = ++this.build;
    const db = await database();
    const rows = await db.getAllFromIndex('jobs', 'owner', this.owner);
    if (this.active && version === this.build) {
      const ids = new Set(rows.map(r => r.id));
      for (const id of this.details.keys()) if (!ids.has(id)) this.details.delete(id);
      for (const id of this.reconnectSince.keys()) if (!ids.has(id)) this.reconnectSince.delete(id);
      for (const id of this.pollFrom.keys()) if (!ids.has(id)) this.pollFrom.delete(id);
      for (const id of this.rates.keys()) if (!ids.has(id)) this.rates.delete(id);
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
      else if (view.some(job => !job.error && job.state !== 'paused')) {
        const recovering = view.every(job => job.error || job.state === 'paused' || job.state === 'reconnecting');
        this.timer = setTimeout(this.wake, recovering ? 5000 : 1500);
      }
    });
  };
  private async process() {
    for (const row of await this.refresh()) {
      if (!this.active) return;
      if (!row.error && row.control !== 'paused') await exclusive(row.id, async () => {
        const db = await database();
        const batch = await db.get('jobs', row.id);
        if (!this.active || !batch || batch.error || batch.ownerId !== this.owner) return;
        if (readerIsHidden() && this.reconnectSince.has(row.id)) return;
        try {
          if (batch.control === 'paused') return;
          if (batch.control) {
            await settleControl(db, batch);
            if (this.active) {
              this.interrupt(batch.id, false);
              await this.refresh();
              this.channel?.postMessage({ owner: this.owner });
            }
            return;
          }
          const controller = new AbortController();
          this.activeRequest = { id: batch.id, controller };
          await this.advance(db, batch, controller.signal);
          this.reconnectSince.delete(row.id);
        } catch (error) {
          if (!this.active) return;
          // Keep retrying a pending release after WebKit reconnects. A stop
          // request is never converted into a "retry download" failure.
          if (batch.control || this.activeRequest?.controller.signal.aborted) return;
          if (error instanceof DeviceDownloaderUnavailable) {
            const now = performance.now();
            const since = this.reconnectSince.get(row.id) ?? now;
            this.reconnectSince.set(row.id, since);
            // A lost status response says nothing about progress in URLSession.
            // Only a confirmed failure should end monitoring of accepted transfers.
            if (readerIsHidden() || handedOff(batch) || now - since < 30_000) {
              this.update(row.id, { state: 'reconnecting', pagesDone: 0, pagesTotal: 0,
                ...batchBytes(batch.chapters), bytesPerSecond: null });
              return;
            }
            this.reconnectSince.delete(row.id);
          }
          batch.error = classify(error, batch.foreground);
          if (!await checkpoint(db, batch)) return;
          await this.refresh();
          this.finished(batch);
          this.channel?.postMessage({ owner: this.owner });
        } finally { this.activeRequest = undefined; }
      }, true);
    }
  }

  private async downloadForeground(id: string, chapter: Chapter, rates: DownloadRates, signal: AbortSignal, onPages: (done: number, total: number) => void) {
    // The main polling loop waits for this download. Keep its rate current even when a page
    // receives nothing for a while, when there are no chunk events to refresh the display.
    const timer = this.foregroundRateTimer = setInterval(() => {
      const detail = this.details.get(id);
      if (!this.active || !detail?.pagesTotal) return;
      const now = performance.now();
      rates.observe(chapter.handle, chapter.received ?? 0, now);
      const bytesPerSecond = rates.recent(now);
      if (detail.bytesPerSecond !== bytesPerSecond) this.update(id, { ...detail, bytesPerSecond });
    }, 1000);
    try {
      await downloadChapter(chapter.bookId, (p, n, received) => {
        chapter.received = received;
        rates.observe(chapter.handle, received, performance.now());
        onPages(p, n);
      }, this.owner, undefined, chapter.handle, signal);
    } finally { clearInterval(timer); this.foregroundRateTimer = undefined; }
  }

  private async advance(db: IDBPDatabase<JobsDB>, batch: Batch, signal: AbortSignal) {
    const owner = this.owner;
    const rates = this.rates.get(batch.id) ?? new DownloadRates();
    this.rates.set(batch.id, rates);
    const progress = (state: State, pagesDone = 0, pagesTotal = 0) => this.update(batch.id, {
      state, pagesDone, pagesTotal, ...batchBytes(batch.chapters),
      bytesPerSecond: state === 'preparing' ? null : rates.recent(performance.now()),
    });
    const save = async (chaptersChanged = false) => {
      if (!await checkpoint(db, batch)) return;
      if (this.active) { await this.refresh(); this.channel?.postMessage({ owner, chaptersChanged }); }
    };
    if (!batch.foreground) {
      // Hand over every selected chapter before waiting for any transfer to finish.
      const waiting = batch.chapters.filter(c => !c.submitted && !c.saved && !c.problem);
      const inspect = await transferStatusReader(owner, waiting.map(c => c.handle));
      for (let i = 0; i < waiting.length && !batch.foreground; i += 4) {
        if (!this.active || batch.control || signal.aborted) return;
        const outcomes = await Promise.allSettled(waiting.slice(i, i + 4).map(async c => {
          if (await isDownloaded(c.bookId, owner)) { c.saved = true; c.received = 0; return; }
          if (!await inspect(c.handle)) {
            await submitTransfer(owner, c.bookId, c.handle, signal);
            rates.observe(c.handle, 0, performance.now());
          }
          c.submitted = true;
        }));
        if (signal.aborted) return;
        const rejected = outcomes.find(r => r.status === 'rejected');
        if (rejected?.status === 'rejected') {
          if (rejected.reason instanceof ApiError && [404, 405].includes(rejected.reason.status) && !batch.chapters.some(c => c.submitted)) {
            batch.foreground = true;
          } else {
            // Jobs already handed to iOS can still finish and be imported without a connection.
            outcomes.forEach((result, n) => {
              if (result.status === 'rejected' && !(result.reason instanceof DeviceDownloaderUnavailable))
                waiting[i + n].problem = classify(result.reason, true);
            });
          }
        }
        await save();
        // Keep successful submissions from this group. A lost POST response is reconciled
        // by inspecting the same handle next time, before requesting another ticket.
        const disconnected = outcomes.find(r => r.status === 'rejected' && r.reason instanceof DeviceDownloaderUnavailable);
        if (!batch.foreground && disconnected?.status === 'rejected') throw disconnected.reason;
      }
    }
    const outstanding = batch.chapters.filter(c => !c.saved && !c.problem);
    const { inspect, individual } = await existingTransfers(owner, batch.foreground ? [] : outstanding);
    // Bound individual checks on older wrappers and during recovery. Rotate
    // the first handle too so a broken record cannot starve later chapters.
    let checking = outstanding;
    if (!batch.foreground && outstanding.length && (individual || this.pollFrom.has(batch.id))) {
      const start = (this.pollFrom.get(batch.id) ?? 0) % outstanding.length;
      checking = [...outstanding.slice(start), ...outstanding.slice(0, start)];
      if (individual) {
        checking = checking.slice(0, 16);
        this.pollFrom.set(batch.id, start + checking.length);
      } else this.pollFrom.delete(batch.id);
    }
    let disconnected: DeviceDownloaderUnavailable | undefined;
    let misses = 0;
    let pending = false;
    let bytesChanged = false;
    for (const c of checking) {
      if (!this.active || batch.control || signal.aborted) return;
      try {
        if (!await isDownloaded(c.bookId, owner)) {
          if (batch.foreground) {
            progress('saving');
            await this.downloadForeground(batch.id, c, rates, signal, (p, n) => progress('saving', p, n));
          } else {
            const status = await inspect(c.handle);
            if (!status || status.state === 'failed') throw new Error('Background transfer interrupted');
            const received = Math.max(c.received ?? 0, status.received);
            const expected = status.total ?? c.expected;
            if (received !== c.received || expected !== c.expected) bytesChanged = true;
            c.received = received;
            c.expected = expected;
            rates.observe(c.handle, status.received, performance.now());
            if (status.state !== 'ready') {
              misses = 0;
              pending = true;
              continue;
            }
            rates.finish(c.handle);
            progress('preparing');
            // iOS continues transferring while the reader is suspended. Import the file
            // when WebKit can open a fresh transaction, using the same handle on every try.
            if (readerIsHidden()) continue;
            const source = await stagedChapter(owner, c.bookId, batch.seriesId, c.handle);
            try {
              await downloadChapter(c.bookId, (p, n) => progress('preparing', p, n), owner, source, c.handle, signal);
            } catch (error) {
              if (signal.aborted) return;
              if (!isInterruptedImport(error)) throw error;
              if (!this.active) return;
              if (!readerIsHidden()) {
                if ((c.importRetries ?? 0) >= 3) c.problem = 'import';
                else c.importRetries = (c.importRetries ?? 0) + 1;
                await save();
              }
              continue;
            }
          }
        }
        if (!this.active) return;
        rates.finish(c.handle);
        // The committed chapter makes replay after a crash idempotent.
        if (c.submitted) { await releaseTransfer(owner, c.handle); c.submitted = false; }
        c.saved = true;
        c.received ??= 0;
        await save(true);
        misses = 0;
        bytesChanged = false;
      } catch (error) {
        rates.finish(c.handle);
        if (!this.active || signal.aborted) return;
        if (error instanceof DeviceDownloaderUnavailable) {
          disconnected = error;
          if (readerIsHidden() || ++misses >= 2) {
            this.pollFrom.set(batch.id, outstanding.indexOf(c) + 1);
            break;
          }
          continue;
        }
        const reason = classify(error, batch.foreground);
        if (batch.foreground || reason === 'storage') throw error;
        c.problem = error instanceof InvalidChapterBundle ? 'corrupt' : reason;
        await save();
        bytesChanged = false;
      }
    }
    if (batch.control || signal.aborted) return;
    if (disconnected && !pending) {
      if (bytesChanged) await save();
      throw disconnected;
    }
    if (pending) {
      progress('transferring');
      // Checkpoint one poll at a time, retaining completed and unsampled transfers across tabs or relaunch.
      if (bytesChanged) await checkpoint(db, batch);
    }
    if (batch.chapters.some(c => !c.saved && !c.problem)) return;
    const failed = batch.chapters.find(c => c.problem);
    if (failed?.problem) {
      batch.error = failed.problem === 'corrupt' ? 'transfer' : failed.problem;
      await save();
      if (!batch.control) this.finished(batch);
    }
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
    if (worker.active && !readerIsHidden() && serverReachableHint())
      void flushOfflineDownloadReports(owner).catch(() => {});
  };
  const visibilityChanged = () => { worker.resetAfterVisibilityChange(); resume(); };
  resume();
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', visibilityChanged);
  return () => {
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', visibilityChanged);
    worker.stop();
    if (current === worker) { current = undefined; publish(empty); }
  };
}
