import test from 'node:test';
import assert from 'node:assert/strict';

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
