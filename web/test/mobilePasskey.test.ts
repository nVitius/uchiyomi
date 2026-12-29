import test from 'node:test';
import assert from 'node:assert/strict';
import { setCurrentUser } from '../lib/api';
import { hostedPasskeys, mobilePasskeyCallback, mobilePasskeyRequest } from '../lib/mobilePasskey';

const origin = 'https://reader.example:8443';
const request = 'r'.repeat(43), state = 's'.repeat(43);
const host = { platform: 'ios', protocolVersion: 2, serverOrigin: origin, passkeyEnrollment: { version: 1 } };
const config = { passkeyOrigin: origin, mobilePasskey: true };
const page: { uchiyomiNative: typeof host & { passkeyManagement?: { version: number } } } = { uchiyomiNative: { ...host } };
Object.defineProperty(globalThis, 'window', { configurable: true, value: page });

test('the Account action requires matching reader and server capabilities at the exact configured HTTPS origin', () => {
  assert.equal(hostedPasskeys(config, 'owner')?.origin, origin);
  for (const overrides of [{ mobilePasskey: false }, { mobilePasskey: undefined }, { desktop: true },
    { mode: 'oidc-only' as const }, { passkeyOrigin: 'https://reader.example' }]) {
    assert.equal(hostedPasskeys({ ...config, ...overrides }, 'owner'), null);
  }
  for (const overrides of [{ platform: 'other' }, { protocolVersion: 1 }, { passkeyEnrollment: { version: 2 } },
    { serverOrigin: 'http://reader.example' }, { serverOrigin: origin + '/profile' }]) {
    page.uchiyomiNative = { ...host, ...overrides };
    assert.equal(hostedPasskeys({ ...config, passkeyOrigin: page.uchiyomiNative.serverOrigin }, 'owner'), null);
  }
  page.uchiyomiNative = { ...host };
});

test('only the hosted passkey path and two unambiguous fragment parameters are accepted', () => {
  const href = origin + '/mobile-passkey/#state=' + state + '&request=' + request;
  assert.deepEqual(mobilePasskeyRequest(new URL(href)), { state, request });
  for (const invalid of [href.replace('https:', 'http:'), href.replace('reader', 'me@reader'),
    href.replace('passkey', 'sign-in'), href.replace('#', '?'), href.replace('#', '?redirect=any#'),
    href + '&state=' + state, href + '&request=' + request, href + '&code=x', href + '&removeId=123',
    href.replace(request, 'short'), href.replace(state, ' '.repeat(43))]) {
    assert.equal(mobilePasskeyRequest(new URL(invalid)), null);
  }
  for (const result of ['added', 'removed', 'failed', 'cancelled'] as const) {
    const url = new URL(mobilePasskeyCallback(origin, state, result));
    assert.equal(url.protocol, 'com.uchiyomi.reader:');
    assert.equal(url.host, '');
    assert.equal(url.pathname, '/mobile-passkey');
    assert.equal(url.hash, '');
    assert.deepEqual(Object.fromEntries(url.searchParams), { state, iss: origin, result });
  }
});

function accountButton() {
  return Object.assign(new EventTarget(), { isConnected: true, dataset: {} }) as HTMLButtonElement;
}

for (const platform of ['ios', 'android']) test(`${platform} bridge v1 requires callback and saved key, and consumes cancellation`, async (t) => {
  page.uchiyomiNative = { ...host, platform };
  const enrollment = hostedPasskeys(config, 'owner')!;
  assert.deepEqual(enrollment.addButtonProps, { 'data-uchiyomi-add-passkey': '' });
  setCurrentUser('owner');
  const button = accountButton();
  const calls: string[] = [];
  let saved = false;
  t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const path = url.split('?')[0];
    calls.push(path);
    if (path === '/auth/passkeys/mobile/start') return Response.json({ request });
    assert.deepEqual(JSON.parse(String(opts.body)), { request });
    return Response.json({ added: saved });
  });
  for (const [detail, added, expected] of [
    ['added', true, 'added'], ['added', false, 'failed'], ['cancelled', false, 'cancelled'],
    ['unexpected', true, 'failed'], ['failed', false, 'failed'], ['removed', true, 'failed'],
  ] as const) {
    saved = added;
    button.addEventListener('uchiyomi:passkey-start', () => {
      assert.equal(button.dataset.passkeyRequest, request);
      button.dispatchEvent(new Event('uchiyomi:passkey-open'));
      button.dispatchEvent(new CustomEvent('uchiyomi:passkey-result', { detail }));
    }, { once: true });
    assert.equal(await enrollment.open(button, new AbortController().signal), expected);
    assert.deepEqual(calls.splice(0), ['/auth/passkeys/mobile/start', '/auth/passkeys/mobile/finish']);
    assert.equal(button.dataset.passkeyRequest, undefined);
  }
});

test('Remove binds one key to a capable reader and requires a matching callback and server result', async (t) => {
  setCurrentUser('owner');
  const removeId = '49b31697-c59d-4ac7-877e-930f0e99abc1';
  const button = accountButton();
  const open = () => hostedPasskeys(config, 'owner')!.open(button, new AbortController().signal, removeId);
  let confirmation: object;
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.split('?')[0] === '/auth/passkeys/mobile/start') {
      assert.deepEqual(JSON.parse(String(opts.body)), { removeId });
      return Response.json({ request });
    }
    assert.equal(url.split('?')[0], '/auth/passkeys/mobile/finish');
    assert.deepEqual(JSON.parse(String(opts.body)), { request });
    return Response.json(confirmation);
  });
  for (const passkeyManagement of [undefined, { version: 2 }]) {
    page.uchiyomiNative = { ...host, passkeyManagement };
    assert.equal(await open(), null);
  }
  assert.equal(fetch.mock.callCount(), 0);
  page.uchiyomiNative = { ...host, passkeyManagement: { version: 1 } };
  assert.deepEqual(hostedPasskeys(config, 'owner')?.removeButtonProps, { 'data-uchiyomi-remove-passkey': '' });
  for (const [detail, server, expected] of [
    ['removed', { removed: true }, 'removed'], ['removed', { removed: false }, 'failed'],
    ['removed', { added: true }, 'failed'], ['added', { removed: true }, 'failed'],
    ['cancelled', { removed: false }, 'cancelled'], ['cancelled', { removed: true }, 'failed'],
  ] as const) {
    confirmation = server;
    button.addEventListener('uchiyomi:passkey-start', () => {
      assert.equal(button.dataset.passkeyRequest, request);
      button.dispatchEvent(new CustomEvent('uchiyomi:passkey-result', { detail }));
    }, { once: true });
    assert.equal(await open(), expected);
    assert.equal(button.dataset.passkeyRequest, undefined);
  }
  button.addEventListener('uchiyomi:passkey-start', () => {
    page.uchiyomiNative = { ...host };
    button.dispatchEvent(new CustomEvent('uchiyomi:passkey-result', { detail: 'removed' }));
  }, { once: true });
  const before = fetch.mock.callCount();
  assert.equal(await open(), null);
  assert.equal(fetch.mock.callCount(), before + 1, 'no finish request after losing the capability');
});

test('a retired document, account, server or action cannot accept a delayed sheet result', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ request }));
  for (const change of ['owner', 'server', 'capability', 'unmount', 'abort']) {
    setCurrentUser('owner');
    page.uchiyomiNative = { ...host };
    const controller = new AbortController();
    const button = accountButton();
    button.addEventListener('uchiyomi:passkey-start', () => {
      if (change === 'owner') setCurrentUser('someone-else');
      if (change === 'server') page.uchiyomiNative.serverOrigin = 'https://other.example';
      if (change === 'capability') page.uchiyomiNative.passkeyEnrollment = { version: 2 };
      if (change === 'unmount') Object.assign(button, { isConnected: false });
      if (change === 'abort') controller.abort();
      button.dispatchEvent(new CustomEvent('uchiyomi:passkey-result', { detail: 'added' }));
    });
    assert.equal(await hostedPasskeys(config, 'owner')!.open(button, controller.signal), null);
    assert.equal(button.dataset.passkeyRequest, undefined);
  }
  assert.equal(fetch.mock.callCount(), 5, 'no finish request was sent in the replacement context');
});

test('a failed request reports an error only to the reader that opened it', async (t) => {
  setCurrentUser('owner');
  page.uchiyomiNative = { ...host, platform: 'android' };
  const enrollment = hostedPasskeys(config, 'owner')!;
  const open = () => enrollment.open(accountButton(), new AbortController().signal);
  let switched = false;
  t.mock.method(globalThis, 'fetch', async () => {
    if (switched) page.uchiyomiNative.serverOrigin = 'https://other.example';
    return Response.json({ error: 'locked' }, { status: 423 });
  });
  await assert.rejects(open(), { status: 423 });
  switched = true;
  assert.equal(await open(), null);
});
