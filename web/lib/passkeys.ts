import {
  browserSupportsWebAuthn, browserSupportsWebAuthnAutofill, startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { api } from './api';
import { ssoOnly, type AuthConfig } from './authConfig';
import { hostedEnrollment } from './mobilePasskey';
import { readerBridge } from './native';

/** A reader uses the server's sign-in page in a separate system browser. */
export function passkeysAvailable(config: AuthConfig | null | undefined): boolean {
  return !!config?.passkeyOrigin && !config.desktop && !ssoOnly(config) && !readerBridge()
    && typeof window !== 'undefined' && window.isSecureContext && window.location.protocol === 'https:'
    && window.location.origin === config.passkeyOrigin && browserSupportsWebAuthn()
    && !!navigator.credentials?.get && !!navigator.credentials?.create;
}

interface Passkey {
  /** Only browser management sessions receive a removal ID. */
  id?: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface PasskeySettings {
  key: string;
  owner: string;
  load: (signal: AbortSignal) => Promise<{ passkeys: Passkey[] | null } | null>;
  hosted: ReturnType<typeof hostedEnrollment>;
}

/** Account shares the list and Add action. Only a credentialed browser can manage keys inline. */
export function passkeySettings(config: AuthConfig | undefined, owner: string): PasskeySettings | null {
  const hosted = hostedEnrollment(config, owner);
  if (hosted) return {
    key: `${hosted.origin}:${owner}`, owner, hosted,
    async load(signal) {
      const { eligible, passkeys } = await api<{ eligible: boolean; passkeys?: Passkey[] }>(
        '/auth/passkeys/mobile', { signal, expectedOwnerId: owner },
      );
      return eligible === true ? { passkeys: passkeys ?? null } : null;
    },
  };
  if (!passkeysAvailable(config)) return null;
  return {
    key: `browser:${owner}`, owner, hosted: null,
    load: signal => api<{ passkeys: Passkey[] }>('/auth/passkeys', { signal, expectedOwnerId: owner }),
  };
}

export function passkeyCancelled(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'NotAllowedError');
}

/** Abort the options fetch and the browser prompt together, including a late AutoFill response. */
export async function requestPasskey(signal: AbortSignal, useBrowserAutofill: boolean) {
  if (useBrowserAutofill && !await browserSupportsWebAuthnAutofill()) return null;
  if (signal.aborted) return null;
  const optionsJSON = await api<PublicKeyCredentialRequestOptionsJSON>('/auth/passkeys/login/options', {
    json: {}, signal, expectedOwnerId: null,
  });
  if (signal.aborted) return null;
  return startAuthentication({ optionsJSON, useBrowserAutofill, overrideGetOptions: (options) => ({ ...options, signal }) });
}

export async function createPasskey(expectedOwnerId: string, name: string, proof: { password: string; code?: string; mobileRequest?: string }, signal: AbortSignal) {
  const optionsJSON = await api<PublicKeyCredentialCreationOptionsJSON>('/auth/passkeys/register/options', {
    json: proof, expectedOwnerId, signal,
  });
  return finishPasskeyRegistration(expectedOwnerId, name, optionsJSON, signal);
}

export async function finishPasskeyRegistration(
  expectedOwnerId: string, name: string, optionsJSON: PublicKeyCredentialCreationOptionsJSON, signal: AbortSignal,
) {
  const response = await startRegistration({ optionsJSON, overrideCreateOptions: (options) => ({ ...options, signal }) });
  await api('/auth/passkeys/register/verify', { json: { response, name }, expectedOwnerId, signal });
}
