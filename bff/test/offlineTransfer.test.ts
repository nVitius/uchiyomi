import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATABASE_URL ||= 'postgres://unused:unused@127.0.0.1:1/unused';
process.env.JWT_SECRET ||= 'test-offline-transfer-only';
const basic = (grant: string) => 'Basic ' + Buffer.from('offline:' + grant).toString('base64');
const manifest = { ownerId: 'owner', bookId: 'book', pages: [{ number: 1 }, { number: 2 }], pageCount: 2 };

test('a background grant expires and requires the offline download credential', async () => {
  const { issueTransferGrant, readTransferGrant } = await import('../src/lib/offlineTransfer');
  const claims = { ownerId: 'owner', sessionId: 'session', bookId: 'book', hideAdult: true };
  const token = issueTransferGrant(claims, new Date(Date.now() + 60_000));
  assert.match(token, /^[A-Za-z0-9_-]{40,8192}$/, 'the native transfer bridge accepts an opaque base64url grant');
  assert.equal(readTransferGrant(basic(token))?.bookId, 'book');
  assert.equal(readTransferGrant(`Bearer ${token}`), null);
  assert.equal(readTransferGrant('Basic ' + Buffer.from('reader:' + token).toString('base64')), null);
  const expired = issueTransferGrant(claims, new Date(Date.now() - 1000));
  assert.equal(readTransferGrant(basic(expired)), null);
});

test('a missing ordinary page ends the transfer and a malformed chapter cannot start one', async () => {
  const { chapterBundle } = await import('../src/lib/offlineTransfer');
  const called: number[] = [];
  const bundle = chapterBundle(manifest, async page => {
    called.push(page.number);
    if (page.number === 2) throw new Error('page unavailable');
    return Buffer.from('page one');
  });
  const frames: Buffer[] = [];
  await assert.rejects(async () => { for await (const frame of bundle) frames.push(frame); }, /page unavailable/);
  assert.deepEqual(called, [1, 2]);
  assert.equal(frames.length, 5);
  assert.throws(() => chapterBundle({ ...manifest, pages: [], pageCount: 0 }, async () => Buffer.alloc(1)), /invalid_chapter_pages/);
});

// Real CBZ and streaming code, with only the visible-book lookup stubbed.
async function transferFixture(t: TestContext) {
  const { offlinePageReader } = await import('../src/routes/images');
  const { chapterBundle } = await import('../src/lib/offlineTransfer');
  const { pool } = await import('../src/lib/db');
  const { SYSTEM_CTX } = await import('../src/lib/visibility');
  const { pageFileVersion } = await import('../src/lib/pageCleanupFiles');
  const root = await mkdtemp(join(tmpdir(), 'uchiyomi-transfer-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = 'Chapter.cbz';
  const archive = new (require('adm-zip'))();
  archive.addFile('Chapter/10.png', Buffer.from('last'));
  archive.addFile('Chapter/2.jpg', Buffer.from('first'));
  archive.addFile('ComicInfo.xml', Buffer.from('<ComicInfo/>'));
  await writeFile(join(root, file), archive.toBuffer());
  const contentVersion = await pageFileVersion(join(root, file));
  const pages = manifest.pages.map(page => ({ ...page, contentVersion }));
  let visible = true;
  const lookup = t.mock.method(pool, 'query', async () => ({ rows: visible ? [{ root, file }] : [] }));
  const proto = require('node-stream-zip').async.prototype;
  const listing = t.mock.method(proto, 'entries');
  const close = t.mock.method(proto, 'close');
  const reader = offlinePageReader(SYSTEM_CTX, 'b_book');
  const bundle = chapterBundle({ ...manifest, bookId: 'b_book', pages }, reader.read, reader.close);
  return { bundle, listing, close, lookup, hide: () => { visible = false; }, path: join(root, file) };
}

test('offline CBZ streams one page at a time in reader order and lists the archive once', async t => {
  const { bundle, listing, lookup, close } = await transferFixture(t);
  const frames: Buffer[] = [];
  for await (const frame of bundle) {
    frames.push(frame);
    if (frames.length === 3) assert.equal(listing.mock.callCount(), 0, 'manifest needs no open reader');
    if (frames.length === 5) assert.equal(lookup.mock.callCount(), 1, 'the second page waits for demand');
  }
  assert.deepEqual(frames.slice(3).map((b, i) => i % 2 ? b.toString() : b.readUInt32BE()), [5, 'first', 4, 'last']);
  assert.equal(lookup.mock.callCount(), 2);
  assert.equal(listing.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
});

test('stopping an offline transfer closes the open CBZ without reading ahead', async t => {
  const { bundle, close, lookup } = await transferFixture(t);
  for await (const frame of bundle) if (frame.toString() === 'first') break;
  assert.equal(lookup.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
});

for (const change of ['hidden', 'replaced']) {
  test(`a chapter ${change} mid-transfer closes its CBZ and refuses the next page`, async t => {
    const { bundle, close, hide, path } = await transferFixture(t);
    await assert.rejects(async () => {
      for await (const frame of bundle) {
        if (frame.toString() !== 'first') continue;
        if (change === 'hidden') hide();
        else await writeFile(path, 'replacement');
      }
    }, change === 'hidden' ? /chapter unavailable/ : /page_version_changed/);
    assert.equal(close.mock.callCount(), 1);
  });
}
