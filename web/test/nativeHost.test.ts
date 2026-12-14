import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDB } from 'idb';
import { nativeHost, usesNativeCache, publicServerURL, hasNativeAppActions, requestNativeAppAction, acknowledgeNativeAppControls } from '../lib/native';
import { nativeCoverScope, sharedCoverScope } from '../lib/libraryCovers';

test('server controls are optional and expose only fixed actions on a supported host', () => {
  const saved = (globalThis as any).window;
  const called: string[] = [];
  try {
    for (const marker of [undefined, { platform: 'ios', protocolVersion: 1, appActions: { version: 1, request: () => {} } },
      { platform: 'ios', protocolVersion: 2 }, { platform: 'ios', protocolVersion: 2, appActions: { version: 2, request: () => {} } },
      { platform: 'ios', protocolVersion: 2, appActions: { version: 1, request: null } }]) {
      (globalThis as any).window = { uchiyomiNative: marker };
      assert.equal(hasNativeAppActions(), false);
      assert.equal(requestNativeAppAction('servers'), false);
      assert.equal(acknowledgeNativeAppControls(), false);
    }
    (globalThis as any).window = { uchiyomiNative: { platform: 'ios', protocolVersion: 2,
      appActions: { version: 1, request: (action: string) => called.push(action) } } };
    assert.equal(hasNativeAppActions(), true);
    assert.equal(requestNativeAppAction('servers'), true);
    assert.equal(requestNativeAppAction('reload'), true);
    assert.equal(requestNativeAppAction('open-url' as any), false);
    assert.equal(acknowledgeNativeAppControls(), true);
    assert.equal(acknowledgeNativeAppControls(false), true);
    assert.deepEqual(called, ['servers', 'reload', 'controls-ready', 'controls-unavailable']);
    (globalThis as any).window.uchiyomiNative.appActions.request = () => { throw new Error('Host unavailable'); };
    assert.equal(requestNativeAppAction('servers'), false);
    assert.equal(acknowledgeNativeAppControls(), false);
  } finally { (globalThis as any).window = saved; }
});

test('only the explicit supported iOS host opts out of the PWA cache', () => {
  const saved = (globalThis as any).window;
  try {
    delete (globalThis as any).window;
    assert.equal(nativeHost(), null);
    for (const marker of [undefined, { platform: 'desktop', protocolVersion: 2 }, { platform: 'ios', protocolVersion: 1 }]) {
      (globalThis as any).window = { uchiyomiNative: marker };
      assert.equal(usesNativeCache(), false);
    }
    (globalThis as any).window = { uchiyomiNative: { platform: 'ios', protocolVersion: 2, serverOrigin: 'https://books.example' } };
    assert.equal(usesNativeCache(), true);
  } finally { (globalThis as any).window = saved; }
});

test('only the iOS Library accepts a valid cover scope from a non-private search response', () => {
  const saved = (globalThis as any).window;
  const scope = '0123456789abcdef0123456789abcdef';
  const headers = new Headers({ 'x-uchiyomi-cover-scope': scope, 'cache-control': 'no-store', vary: 'Cookie, Accept-Encoding' });
  try {
    (globalThis as any).window = {};
    assert.equal(nativeCoverScope(headers), undefined);
    (globalThis as any).window.uchiyomiNative = { platform: 'ios', protocolVersion: 2 };
    assert.equal(nativeCoverScope(headers), scope);
    assert.equal(nativeCoverScope(new Headers()), undefined);
    for (const invalid of [scope.slice(1), scope + '0', scope.toUpperCase(), scope + '&cb=1', scope + ', ' + scope]) {
      assert.equal(nativeCoverScope(new Headers({ 'X-Uchiyomi-Cover-Scope': invalid })), undefined);
    }
    headers.set('X-Uchiyomi-Private', '1');
    assert.equal(nativeCoverScope(headers), undefined);
    headers.delete('X-Uchiyomi-Private');
    headers.append('Vary', '*');
    assert.equal(nativeCoverScope(headers), undefined);
  } finally { (globalThis as any).window = saved; }
});

test('a missing or changed scope on any Library page falls back to ordinary URLs for the entire shelf', () => {
  const a = { coverScope: 'a'.repeat(32) }, b = { coverScope: 'b'.repeat(32) };
  assert.equal(sharedCoverScope(), undefined);
  assert.equal(sharedCoverScope([a, a]), a.coverScope);
  assert.equal(sharedCoverScope([a, {}, a]), undefined);
  assert.equal(sharedCoverScope([{}, a]), undefined);
  assert.equal(sharedCoverScope([a, b]), undefined);
  assert.equal(sharedCoverScope([b]), b.coverScope);
});

test('native progress is saved with its account without touching serviceWorker.ready', async () => {
  const savedWindow = (globalThis as any).window;
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let workerReads = 0;
  try {
    (globalThis as any).window = { uchiyomiNative: { platform: 'ios', protocolVersion: 2, serverOrigin: 'https://books.example' } };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      get serviceWorker() { workerReads++; return { ready: new Promise(() => {}) }; },
    } });
    const { setCurrentUser } = await import('../lib/api');
    const { queueProgress } = await import('../lib/downloads');
    setCurrentUser('native-reader');
    await queueProgress({ bookId: 'offline-chapter', page: 7, completed: false });
    assert.equal(workerReads, 0);
    const db = await openDB('yomi-offline', 2);
    const rows = await db.getAll('outbox');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].userId, 'native-reader');
    assert.equal(rows[0].page, 7);
    db.close();
    setCurrentUser(null);
  } finally {
    (globalThis as any).window = savedWindow;
    if (savedNavigator) Object.defineProperty(globalThis, 'navigator', savedNavigator);
    else delete (globalThis as any).navigator;
  }
});

test('shared native links use the selected public server while browser and external links keep their origins', () => {
  const saved = (globalThis as any).window;
  try {
    (globalThis as any).window = { uchiyomiNative: { platform: 'ios', protocolVersion: 2, serverOrigin: 'https://books.example:8443' } };
    assert.equal(publicServerURL('/series/?id=book%2F1#chapters', 'http://localhost:54321/reader/'), 'https://books.example:8443/series/?id=book%2F1#chapters');
    assert.equal(publicServerURL('https://external.example/article', 'http://localhost:54321/'), 'https://external.example/article');
    delete (globalThis as any).window;
    assert.equal(publicServerURL('/series/?id=one', 'https://browser.example/library/'), 'https://browser.example/series/?id=one');
  } finally { (globalThis as any).window = saved; }
});
