import { api, getCurrentUser } from './api';
import { ssoOnly, type AuthConfig } from './authConfig';
import { readerBridge } from './native';

const token = /^[A-Za-z0-9_-]{43}$/;
type Result = 'added' | 'cancelled' | 'failed';
export interface MobilePasskeyRequest { state: string; request: string }

/** Use the fragment to keep both random values out of navigation requests and referrers. */
export function mobilePasskeyRequest(url: URL): MobilePasskeyRequest | null {
  if (url.protocol !== 'https:' || url.username || url.password || url.search ||
      !/^\/mobile-passkey\/?$/.test(url.pathname) || url.hash.length > 256) return null;
  const params = new URLSearchParams(url.hash.slice(1));
  const state = params.get('state'), request = params.get('request');
  if (params.size !== 2 || !state || !token.test(state) || !request || !token.test(request)) return null;
  return { state, request };
}

export function mobilePasskeyCallback(origin: string, state: string, result: Result): string {
  const url = new URL('com.uchiyomi.reader:/mobile-passkey');
  url.search = new URLSearchParams({ result, state, iss: origin }).toString();
  return url.href;
}

function enrollmentOrigin(): string | null {
  const host = readerBridge();
  if (host?.passkeyEnrollment?.version !== 1) return null;
  try {
    const url = new URL(host.serverOrigin);
    return url.protocol === 'https:' && url.origin === host.serverOrigin ? url.origin : null;
  } catch { return null; }
}

/** Version 1 binds a trusted tap and all subsequent events to the same Add passkey button. */
export function hostedEnrollment(config: AuthConfig | undefined, owner: string) {
  const origin = enrollmentOrigin();
  if (!origin || config?.mobilePasskey !== true || config.desktop || ssoOnly(config) || config.passkeyOrigin !== origin) return null;
  return {
    origin,
    buttonProps: { 'data-uchiyomi-add-passkey': '' },
    open: (button: HTMLButtonElement, signal: AbortSignal) => enrollMobilePasskey(button, owner, origin, signal),
  };
}

// Removing the request marker also tells the reader to retire the corresponding sheet.
function present(button: HTMLButtonElement, request: string, signal: AbortSignal): Promise<Result> {
  return new Promise(resolve => {
    const finish = (result: Result) => {
      clearTimeout(timer);
      button.removeEventListener('uchiyomi:passkey-open', opened);
      button.removeEventListener('uchiyomi:passkey-result', returned);
      signal.removeEventListener('abort', abort);
      delete button.dataset.passkeyRequest;
      resolve(result);
    };
    const abort = () => finish('cancelled');
    const opened = () => {
      clearTimeout(timer);
      timer = setTimeout(() => finish('failed'), 10 * 60_000);
    };
    const returned = (event: Event) => {
      const result = (event as CustomEvent).detail;
      finish(result === 'added' || result === 'cancelled' ? result : 'failed');
    };
    let timer = setTimeout(() => finish('failed'), 5_000);
    signal.addEventListener('abort', abort, { once: true });
    button.addEventListener('uchiyomi:passkey-open', opened, { once: true });
    button.addEventListener('uchiyomi:passkey-result', returned, { once: true });
    button.dataset.passkeyRequest = request;
    button.dispatchEvent(new Event('uchiyomi:passkey-start', { bubbles: true }));
  });
}

/** A callback is only a wake-up. The same reader session must confirm that the server actually saved a key. */
async function enrollMobilePasskey(
  button: HTMLButtonElement, owner: string, origin: string, signal: AbortSignal,
): Promise<Result | null> {
  const current = () => !signal.aborted && button.isConnected && getCurrentUser() === owner && enrollmentOrigin() === origin;
  if (!current()) return null;
  try {
    const { request } = await api<{ request: string }>('/auth/passkeys/mobile/start', {
      expectedOwnerId: owner, json: {}, signal,
    });
    if (!current()) return null;
    if (typeof request !== 'string' || !token.test(request)) return 'failed';
    const result = await present(button, request, signal);
    if (!current()) return null;
    const { added } = await api<{ added: boolean }>('/auth/passkeys/mobile/finish', {
      expectedOwnerId: owner, json: { request }, signal,
    });
    if (!current()) return null;
    if (added === true) return result === 'added' ? 'added' : 'failed';
    return result === 'cancelled' ? 'cancelled' : 'failed';
  } catch (error) {
    if (!current()) return null;
    throw error;
  }
}
