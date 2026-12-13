import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDB } from 'idb';
import { setCurrentUser } from '../lib/api';
import { deviceReaderHref, deviceSeries, readingShelf } from '../lib/deviceLibrary';
import { getOfflineChapter, noteOfflineProgress, rememberOfflineCover, type OfflineChapter } from '../lib/downloads';
import { deviceLibraryHref, DEVICE_LIBRARY } from '../lib/libraryView';

const owner = 'alice';
function chapter(seriesId: string, number: string, partial: Partial<OfflineChapter> = {}): OfflineChapter {
  const bookId = seriesId + '-' + number;
  return {
    userId: owner, key: owner + ':' + bookId, bookId, seriesId, number,
    title: 'Chapter ' + number, seriesTitle: 'Edition ' + seriesId, pageCount: 3, totalBytes: 80,
    pages: [1, 2, 3].map(number => ({ number, width: 200, height: 300 })), savedAt: 1,
    ...partial,
  };
}

test('device groups keep editions apart and order both chapters and progress from saved data alone', () => {
  const saved = [
    chapter('A', '10'), chapter('A', '2', { lastPage: 2, lastPageAt: 8 }),
    chapter('A', '1', { lastCompleted: true, lastPageAt: 7 }),
    chapter('B', '3', { seriesTitle: 'Edition A' }),
    chapter('C', '1', { lastPageAt: 10, lastCompleted: true }),
    chapter('D', '1', { lastPage: 2, lastPageAt: 9 }),
    chapter('A', '8', { userId: 'bob', lastPageAt: 11 }),
  ];
  const series = deviceSeries(saved, owner, false);
  assert.deepEqual(series.map(s => s.id), ['A', 'B', 'C', 'D']);
  assert.deepEqual(series[0].chapters.map(c => c.number), ['10', '2', '1']);
  assert.equal(series[0].unread, 2);
  assert.equal(series[0].cover.number, '1');
  assert.equal(series[0].resume?.bookId, 'A-2');
  assert.equal(deviceSeries(saved, owner, true)[0].resume?.bookId, 'A-2');
  assert.deepEqual(readingShelf(series).map(s => s.id), ['D', 'A']);
  assert.deepEqual(deviceSeries(saved, 'other', true), []);
});

test('links preserve local navigation and keep search text and opaque IDs distinct', () => {
  assert.equal(deviceLibraryHref(), DEVICE_LIBRARY);
  const detail = new URL(deviceLibraryHref('a/b & c', 'café + bars'), 'https://example.test');
  assert.equal(detail.pathname, '/library/');
  assert.deepEqual(Object.fromEntries(detail.searchParams), { view: 'device', series: 'a/b & c', q: 'café + bars' });
  assert.equal(deviceReaderHref('a#1'), '/reader/?book=a%231&from=device');
});

test('a local thumbnail follows the chapter owner and cannot revive deleted copies or undo progress', async t => {
  setCurrentUser(owner);
  await getOfflineChapter('schema', owner);
  const db = await openDB('yomi-offline');
  t.after(() => db.close());
  const first = chapter('A', '1');
  const second = chapter('A', '2');
  const signal = new AbortController().signal;
  await db.put('chapters', second);
  await noteOfflineProgress(second.bookId, 2, false, owner);
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL) => {
    requests++;
    assert.match(String(url), /^\/img\/series\/A\/thumb/);
    return new Response('thumbnail', { headers: { 'content-type': 'image/webp' } });
  });
  await rememberOfflineCover(second, signal);
  const saved = (await getOfflineChapter(second.bookId, owner))!;
  assert.equal(saved.lastPage, 2);
  assert.equal(await saved.cover?.text(), 'thumbnail');
  assert.equal(deviceSeries([first, saved], owner, true)[0].cover.bookId, second.bookId);
  await db.delete('chapters', second.key);
  assert.equal(await rememberOfflineCover(second, signal), undefined);
  assert.equal(await getOfflineChapter(second.bookId, owner), undefined);
  await db.put('chapters', { ...second, savedAt: second.savedAt + 1 });
  assert.equal(await rememberOfflineCover(second, signal), undefined);
  assert.equal((await getOfflineChapter(second.bookId, owner))?.cover, undefined);
  setCurrentUser('bob');
  const before = requests;
  assert.equal(await rememberOfflineCover(second, signal), undefined);
  assert.equal(requests, before, 'an old account must not fetch a cover under the new session');
});
