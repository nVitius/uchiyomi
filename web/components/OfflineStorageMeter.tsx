import { bytes } from '@/lib/format';
import { t as tr } from '@/lib/i18n';

export function OfflineStorageMeter({ savedBytes, estimate }: {
  savedBytes: number | null;
  estimate: { usage: number; quota: number };
}) {
  if (savedBytes === null || !Number.isFinite(estimate.quota) || estimate.quota <= 0) return null;
  // Saved chapters are part of site usage. Some WebKit estimates omit their image
  // bytes, while other estimates also include caches and data from other accounts.
  const used = Math.max(savedBytes, Number.isFinite(estimate.usage) ? estimate.usage : 0);
  const remaining = Math.max(0, estimate.quota - used);
  return (
    <div className="mt-3">
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-[2px] bg-ink-700">
        <div className="h-full bg-accent" style={{ width: `${Math.min(100, used / estimate.quota * 100)}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-fog-500">{tr('Up to {size} more within this site’s estimated storage limit', { size: bytes(remaining) })}</p>
    </div>
  );
}
