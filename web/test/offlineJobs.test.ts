import 'fake-indexeddb/auto';
import test, { after, beforeEach, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openDB } from 'idb';
import { IDBObjectStore } from 'fake-indexeddb';
import { setCurrentUser } from '../lib/api';
import { getOfflineChapter, getPageBlob } from '../lib/downloads';
import { queueOfflineChapters, startOfflineWorker, retryOfflineJob, dismissOfflineJob } from '../lib/offlineJobs';

const reader = 'reader', series = 'series';
const browser = Object.assign(new EventTarget(), { __UCHIYOMI_BACKGROUND_DOWNLOADS__: false });
const restore: (() => void)[] = [];
function browserValue(object: object, key: string, value: unknown) {
  const prior = Object.getOwnPropertyDescriptor(object, key);
  Object.defineProperty(object, key, { value, configurable: true });
  restore.push(() => { if (prior) Object.defineProperty(object, key, prior); else Reflect.deleteProperty(object, key); });
}
browserValue(globalThis, 'window', browser);
browserValue(globalThis, 'document', Object.assign(new EventTarget(), { cookie: '' }));
browserValue(globalThis, 'localStorage', { getItem: () => 'test-device' });
browserValue(navigator, 'onLine', true);
after(() => { for (const reset of restore) reset(); });

interface QueuedBatch {
  id: string; ownerId: string; error: string | null;
  chapters: { bookId: string; handle: string; saved: boolean; submitted: boolean }[];
}

async function batches(): Promise<QueuedBatch[]> {
  const db = await openDB('uchiyomi-offline-jobs');
  try { return await db.getAll('jobs'); } finally { db.close(); }
}

beforeEach(async () => {
  setCurrentUser(reader);
  browser.__UCHIYOMI_BACKGROUND_DOWNLOADS__ = false;
  await queueOfflineChapters(reader, series, 'Series', []);
  const db = await openDB('uchiyomi-offline-jobs');
  try { await db.clear('jobs'); } finally { db.close(); }
});

function manifest(book: string) {
  return Response.json({ bookId: book, seriesId: series, seriesTitle: 'Series', title: book, number: '1',
    pageCount: 1, totalBytes: 4, pages: [{ number: 1, width: 3, height: 4, url: '/pages/' + book }] });
}

test('repeated taps queue each chapter once; a restarted foreground worker retries only unfinished chapters', async t => {
  const pages: string[] = [];
  let interrupted = true;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/download-manifest')) return manifest(url.split('/')[3]);
    if (url === '/api/downloads') return Response.json({});
    assert.match(url, /^\/pages\//);
    const book = url.split('/')[2]; pages.push(book);
    if (interrupted && book === 'second') throw new TypeError('Connection lost');
    return new Response(book);
  });
  await Promise.all([queueOfflineChapters(reader, series, 'Series', ['first', 'second', 'first']),
    queueOfflineChapters(reader, series, 'Series', ['first', 'second'])]);
  const [job] = await batches();
  assert.deepEqual((await batches()).flatMap(b => b.chapters.map(c => c.bookId)).sort(), ['first', 'second']);
  let stop = startOfflineWorker(reader);
  t.after(() => stop());
  await t.waitFor(async () => {
    const [row] = await batches();
    assert.equal(row?.error, 'network');
    assert.equal(row.chapters.find(c => c.bookId === 'first')?.saved, true);
  });
  stop();
  assert.equal(await (await getPageBlob('first', 1, reader))?.text(), 'first');
  assert.equal(await getOfflineChapter('second', reader), undefined);
  setCurrentUser('another-reader');
  await dismissOfflineJob('another-reader', job.id);
  await retryOfflineJob('another-reader', job.id);
  assert.equal((await batches())[0]?.error, 'network');
  await assert.rejects(() => queueOfflineChapters(reader, series, 'Series', ['wrong-owner']));
  setCurrentUser(reader);
  interrupted = false;
  await retryOfflineJob(reader, job.id);
  stop = startOfflineWorker(reader);
  await t.waitFor(async () => assert.equal((await batches()).length, 0));
  assert.deepEqual(pages, ['first', 'second', 'second']);
  assert.equal(await (await getPageBlob('second', 1, reader))?.text(), 'second');
});

test('native hands over the batch, keeps its handles across restarts and releases failed work on dismissal', async t => {
  browser.__UCHIYOMI_BACKGROUND_DOWNLOADS__ = true;
  const submitted = new Map<string, string>();
  const released: string[] = [];
  const inspected = new Set<string>();
  let interrupted = false;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/offline-transfer') && url.startsWith('/api/books/')) {
      assert.equal(init?.method, 'POST');
      return Response.json({ path: '/api/offline-transfer', grant: 'test'.repeat(16) });
    }
    assert.ok(url.startsWith('/__uchiyomi/offline-transfer/'));
    assert.equal(new Headers(init?.headers).get('X-Uchiyomi-Owner'), reader);
    const handle = url.split('/').pop()!;
    if (init?.method === 'POST') {
      assert.ok(!submitted.has(handle), 'A restart must not submit an existing native handle twice');
      const body = JSON.parse(String(init.body));
      assert.equal(body.ownerId, reader);
      submitted.set(handle, body.bookId);
      return new Response(null, { status: 201 });
    }
    if (init?.method === 'DELETE') {
      released.push(handle);
      return new Response(null, { status: 204 });
    }
    if (!submitted.has(handle)) return new Response(null, { status: 404 });
    inspected.add(handle);
    return Response.json({ state: interrupted ? 'failed' : 'transferring', received: 10, total: null });
  });
  await queueOfflineChapters(reader, series, 'Series', ['native-a', 'native-b']);
  let stop = startOfflineWorker(reader);
  t.after(() => stop());
  await t.waitFor(async () => {
    const [row] = await batches();
    assert.equal(row?.chapters.filter(c => c.submitted).length, 2);
    assert.deepEqual([...submitted.values()].sort(), ['native-a', 'native-b']);
    assert.ok(inspected.size > 0, 'At least one transferred chapter is being monitored');
  });
  stop();
  const [job] = await batches();
  interrupted = true;
  stop = startOfflineWorker(reader);
  await t.waitFor(async () => assert.equal((await batches())[0]?.error, 'transfer'));
  await dismissOfflineJob(reader, job.id);
  assert.deepEqual(released.sort(), [...submitted.keys()].sort());
  assert.deepEqual(await batches(), []);
});

test('a wrapper connected to a server without transfer tickets downloads in the foreground', async t => {
  browser.__UCHIYOMI_BACKGROUND_DOWNLOADS__ = true;
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = String(input); calls.push(url);
    if (url.startsWith('/__uchiyomi/offline-transfer/') || url === '/api/books/old-server/offline-transfer') {
      return new Response(null, { status: 404 });
    }
    if (url.endsWith('/download-manifest')) return manifest('old-server');
    if (url === '/api/downloads') return Response.json({});
    assert.equal(url, '/pages/old-server');
    return new Response('foreground');
  });
  await queueOfflineChapters(reader, series, 'Series', ['old-server']);
  const stop = startOfflineWorker(reader);
  t.after(stop);
  await t.waitFor(async () => assert.equal((await batches()).length, 0));
  assert.ok(calls.includes('/api/books/old-server/offline-transfer'));
  assert.equal(await (await getPageBlob('old-server', 1, reader))?.text(), 'foreground');
});

test('after a quota error a ready native file can be retried offline without issuing a new ticket', t => retryStaged(t, 'quota'));
test('retry removes a corrupt ready file and requests a fresh transfer before publishing the chapter', t => retryStaged(t, 'corrupt'));

async function bundle(book: string): Promise<Buffer> {
  const info = await manifest(book).json();
  const header = Buffer.from(JSON.stringify({ ...info, ownerId: reader }));
  const headerSize = Buffer.alloc(4), pageSize = Buffer.alloc(4);
  headerSize.writeUInt32BE(header.length); pageSize.writeUInt32BE(4);
  return Buffer.concat([Buffer.from('UYO1'), headerSize, header, pageSize, Buffer.from('page')]);
}

async function retryStaged(t: TestContext, failure: 'quota' | 'corrupt') {
  browser.__UCHIYOMI_BACKGROUND_DOWNLOADS__ = true;
  browserValue(navigator, 'onLine', true);
  const book = 'native-ready-' + failure;
  const file = await bundle(book);
  let handedOver = false, ready = false, grants = 0, outOfSpace = failure === 'quota';
  const releases: string[] = [];
  const put = IDBObjectStore.prototype.put;
  t.mock.method(IDBObjectStore.prototype, 'put', function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
    if (outOfSpace && this.name === 'pages') throw new DOMException('Device full', 'QuotaExceededError');
    return put.apply(this, args);
  });
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === '/api/downloads') return Response.json({});
    if (url.pathname === '/api/books/' + book + '/offline-transfer') {
      assert.ok(navigator.onLine);
      assert.equal(handedOver, false, 'Release the previous native file before requesting its replacement');
      grants++;
      return Response.json({ path: '/api/offline-transfer', grant: 'test'.repeat(16) });
    }
    assert.ok(url.pathname.startsWith('/__uchiyomi/offline-transfer/'));
    if (init?.method === 'POST') { handedOver = true; return new Response(null, { status: 201 }); }
    if (init?.method === 'DELETE') {
      releases.push(await getOfflineChapter(book, reader) ? 'committed' : 'discarded');
      handedOver = false;
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith('/data')) {
      const offset = Number(url.searchParams.get('offset'));
      assert.ok(handedOver);
      const stagedFile = failure === 'corrupt' && grants === 1 ? file.subarray(0, -1) : file;
      return new Response(Uint8Array.from(stagedFile.subarray(offset, offset + 32)));
    }
    if (!handedOver) return new Response(null, { status: 404 });
    return Response.json({ state: ready ? 'ready' : 'transferring', received: ready ? file.length : 0, total: file.length });
  });
  await queueOfflineChapters(reader, series, 'Series', [book]);
  let stop = startOfflineWorker(reader);
  t.after(() => stop());
  await t.waitFor(async () => assert.equal((await batches())[0]?.chapters[0].submitted, true));
  stop();
  if (failure === 'quota') browserValue(navigator, 'onLine', false);
  ready = true;
  stop = startOfflineWorker(reader);
  await t.waitFor(async () => assert.equal((await batches())[0]?.error, failure === 'quota' ? 'storage' : 'transfer'));
  const [job] = await batches();
  if (failure === 'quota') assert.deepEqual(releases, [], 'Keep the good file when only device storage is full');
  assert.equal(await getOfflineChapter(book, reader), undefined);
  outOfSpace = false;
  await retryOfflineJob(reader, job.id);
  await t.waitFor(async () => assert.equal((await batches()).length, 0));
  assert.equal(grants, failure === 'quota' ? 1 : 2);
  assert.deepEqual(releases, failure === 'quota' ? ['committed'] : ['discarded', 'committed']);
  assert.equal(await (await getPageBlob(book, 1, reader))?.text(), 'page');
}

test('a later ready chapter becomes readable while the first is transferring and survives retrying the first', async t => {
  browserValue(navigator, 'onLine', true);
  browser.__UCHIYOMI_BACKGROUND_DOWNLOADS__ = true;
  const first = 'not-ready', second = 'already-ready';
  const files = new Map([[first, await bundle(first)], [second, await bundle(second)]]);
  const handles = new Map<string, string>(), grants: string[] = [];
  let firstState = 'transferring';
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    if (url.pathname === '/api/downloads') return Response.json({});
    if (url.pathname.startsWith('/api/books/')) {
      const book = url.pathname.split('/')[3];
      grants.push(book);
      return Response.json({ path: '/api/offline-transfer', grant: 'test'.repeat(16) });
    }
    const handle = url.pathname.split('/')[3];
    assert.ok(url.pathname.startsWith('/__uchiyomi/offline-transfer/'));
    if (init?.method === 'POST') {
      handles.set(handle, JSON.parse(String(init.body)).bookId);
      return new Response(null, { status: 201 });
    }
    if (init?.method === 'DELETE') {
      handles.delete(handle);
      return new Response(null, { status: 204 });
    }
    const book = handles.get(handle);
    if (!book) return new Response(null, { status: 404 });
    const data = files.get(book)!;
    if (url.pathname.endsWith('/data')) {
      return new Response(Uint8Array.from(data.subarray(Number(url.searchParams.get('offset')))));
    }
    const state = book === first ? firstState : 'ready';
    return Response.json({ state, received: state === 'ready' ? data.length : 0, total: data.length });
  });
  await queueOfflineChapters(reader, series, 'Series', [first, second]);
  const stop = startOfflineWorker(reader);
  t.after(stop);
  await t.waitFor(async () => assert.equal(await (await getPageBlob(second, 1, reader))?.text(), 'page'), { timeout: 5000 });
  assert.equal(await getOfflineChapter(first, reader), undefined);
  const completed = await getOfflineChapter(second, reader);
  firstState = 'failed';
  browser.dispatchEvent(new Event('online'));
  await t.waitFor(async () => assert.equal((await batches())[0]?.error, 'transfer'), { timeout: 5000 });
  const [job] = await batches();
  firstState = 'ready';
  await retryOfflineJob(reader, job.id);
  await t.waitFor(async () => assert.equal((await batches()).length, 0), { timeout: 5000 });
  assert.equal(grants.filter(book => book === second).length, 1);
  assert.equal(grants.filter(book => book === first).length, 2);
  assert.equal((await getOfflineChapter(second, reader))?.savedAt, completed?.savedAt);
  assert.equal(await (await getPageBlob(first, 1, reader))?.text(), 'page');
});
