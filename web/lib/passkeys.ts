import {
  browserSupportsWebAuthn, browserSupportsWebAuthnAutofill, startAuthentication, startRegistration,
  type PublicKeyCredentialCreationOptionsJSON, type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { api } from './api';
import { ssoOnly, type AuthConfig } from './authConfig';
import { usesNativeCache } from './native';

/** A cached app window uses the server's sign-in page in a separate system browser. */
export function passkeysAvailable(config: AuthConfig | null | undefined): boolean {
  return !!config?.passkeyOrigin && !config.desktop && !ssoOnly(config) && !usesNativeCache()
    && typeof window !== 'undefined' && window.isSecureContext && window.location.protocol === 'https:'
    && window.location.origin === config.passkeyOrigin && browserSupportsWebAuthn()
    && !!navigator.credentials?.get && !!navigator.credentials?.create;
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
