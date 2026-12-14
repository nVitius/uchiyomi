import { img } from './api';
import { usesNativeCache } from './native';

/** The iOS gateway always marks search JSON no-store. Only the cover scope applies to its thumbnails. */
export function nativeCoverScope(headers: Headers): string | undefined {
  if (!usesNativeCache() || headers.has('X-Uchiyomi-Private') ||
    headers.get('Vary')?.split(',').some((name) => name.trim() === '*')) return undefined;
  const scope = headers.get('X-Uchiyomi-Cover-Scope');
  return scope && /^[a-f0-9]{32}$/.test(scope) ? scope : undefined;
}

/** Keep the scope with the displayed pages, including while a filter change shows the previous results. */
export function sharedCoverScope(pages?: readonly { coverScope?: string }[]): string | undefined {
  const first = pages?.[0]?.coverScope;
  return first && pages?.every((page) => page.coverScope === first) ? first : undefined;
}

/** Only Library tiles and rows use this variant of the default 400px thumbnail. Img adds any cover bust last. */
export function libraryThumb(id: string, coverScope?: string): string {
  const src = img.seriesThumb(id);
  return src && coverScope ? `${src}&cs=${encodeURIComponent(coverScope)}` : src;
}
