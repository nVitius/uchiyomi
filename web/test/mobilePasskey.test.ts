import test from 'node:test';
import assert from 'node:assert/strict';
import { setCurrentUser } from '../lib/api';
import {
  enrollMobilePasskey, mobilePasskeyCallback, mobilePasskeyOrigin, mobilePasskeyRequest,
} from '../lib/mobilePasskey';

const origin = 'https://reader.example:8443';
const request = 'r'.repeat(43), state = 's'.repeat(43);
const host = { platform: 'ios', protocolVersion: 2, serverOrigin: origin, passkeyEnrollment: { version: 1 } };
const page = { uchiyomiNative: { ...host } };
Object.defineProperty(globalThis, 'window', { configurable: true, value: page });

test('the Account action requires an updated iOS wrapper and its exact configured HTTPS server', () => {
  const config = { passkeyOrigin: origin, mobilePasskey: true };
  assert.equal(mobilePasskeyOrigin(config), origin);
  for (const overrides of [{ mobilePasskey: false }, { mobilePasskey: undefined }, { desktop: true },
    { mode: 'oidc-only' as const }, { passkeyOrigin: 'https://reader.example' }]) {
    assert.equal(mobilePasskeyOrigin({ ...config, ...overrides }), null);
  }
  for (const overrides of [{ platform: 'other' }, { protocolVersion: 1 }, { passkeyEnrollment: { version: 2 } },
    { serverOrigin: 'http://reader.example' }, { serverOrigin: origin + '/profile' }]) {
    page.uchiyomiNative = { ...host, ...overrides };
    assert.equal(mobilePasskeyOrigin({ ...config, passkeyOrigin: page.uchiyomiNative.serverOrigin }), null);
  }
  page.uchiyomiNative = { ...host };
});

test('only the hosted enrollment path and two unambiguous fragment parameters are accepted', () => {
  const href = origin + '/mobile-passkey/#state=' + state + '&request=' + request;
  assert.deepEqual(mobilePasskeyRequest(new URL(href)), { state, request });
  for (const invalid of [href.replace('https:', 'http:'), href.replace('reader', 'me@reader'),
    href.replace('passkey', 'sign-in'), href.replace('#', '?'), href.replace('#', '?redirect=any#'),
    href + '&state=' + state, href + '&request=' + request, href + '&code=x',
    href.replace(request, 'short'), href.replace(state, ' '.repeat(43))]) {
    assert.equal(mobilePasskeyRequest(new URL(invalid)), null);
  }
  for (const result of ['added', 'failed', 'cancelled'] as const) {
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

test('success needs both the callback and a saved passkey for this request, and cancellation consumes it', async (t) => {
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
    ['unexpected', true, 'failed'], ['failed', false, 'failed'],
  ] as const) {
    saved = added;
    button.addEventListener('uchiyomi:passkey-start', () => {
      assert.equal(button.dataset.passkeyRequest, request);
      button.dispatchEvent(new Event('uchiyomi:passkey-open'));
      button.dispatchEvent(new CustomEvent('uchiyomi:passkey-result', { detail }));
    }, { once: true });
    assert.equal(await enrollMobilePasskey(button, 'owner', origin, new AbortController().signal), expected);
    assert.deepEqual(calls.splice(0), ['/auth/passkeys/mobile/start', '/auth/passkeys/mobile/finish']);
    assert.equal(button.dataset.passkeyRequest, undefined);
  }
});

test('a retired document, account, server or action cannot accept a delayed sheet result', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ request }));
  for (const change of ['owner', 'server', 'unmount', 'abort']) {
    setCurrentUser('owner');
    page.uchiyomiNative = { ...host };
    const controller = new AbortController();
    const button = accountButton();
    button.addEventListener('uchiyomi:passkey-start', () => {
      if (change === 'owner') setCurrentUser('someone-else');
      if (change === 'server') page.uchiyomiNative.serverOrigin = 'https://other.example';
      if (change === 'unmount') Object.assign(button, { isConnected: false });
      if (change === 'abort') controller.abort();
      button.dispatchEvent(new CustomEvent('uchiyomi:passkey-result', { detail: 'added' }));
    });
    assert.equal(await enrollMobilePasskey(button, 'owner', origin, controller.signal), null);
    assert.equal(button.dataset.passkeyRequest, undefined);
  }
  assert.equal(fetch.mock.callCount(), 4, 'no finish request was sent in the replacement context');
});
