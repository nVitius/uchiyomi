import { bytes } from '@/lib/format';
import { t as tr } from '@/lib/i18n';
import type { OfflineJob } from '@/lib/offlineJobs';

export function offlineSavedCount(saved: number, total: number): string {
  return total === 1 ? tr('{done} of 1 chapter saved.', { done: saved }) : tr('{done} of {n} chapters saved.', { done: saved, n: total });
}

export function offlineFailureText(error: OfflineJob['error']): string {
  if (error === 'storage') return tr('Free up space on this device and try again.');
  if (error === 'network') return tr('The connection to the server failed. Check your connection and try again.');
  return tr('The download could not be completed.');
}

function phaseText(job: OfflineJob): string {
  switch (job.state) {
    case 'queued': return tr('Queued');
    case 'preparing': return tr('Preparing download…');
    case 'transferring': return tr('Downloading now');
    case 'saving': return tr('Saving…');
    case 'failed': return offlineFailureText(job.error);
  }
}

export function OfflineJobProgress({ job, onRetry, onDismiss }: {
  job: OfflineJob; onRetry?: () => void; onDismiss?: () => void;
}) {
  const chapters = offlineSavedCount(job.saved, job.bookIds.length);
  const pages = (job.state === 'saving' || job.state === 'preparing') && job.pagesTotal > 0;
  const transfer = job.state === 'transferring';
  const total = pages ? job.pagesTotal : transfer ? job.totalBytes : null;
  const done = pages ? job.pagesDone : job.received;
  const hasTotal = total != null && total > 0 && done <= total;
  let detail = '';
  if (pages) detail = tr('{done}/{total} pages', { done: job.pagesDone, total: job.pagesTotal });
  if (transfer && hasTotal) detail = tr('{done} of {total}', { done: bytes(job.received), total: bytes(total) });
  else if (transfer && job.received > 0) detail = bytes(job.received);

  return (
    <article data-offline-job={job.id} className="card space-y-2 p-3">
      <h3 className="break-words font-display text-base font-semibold leading-tight text-fog-100">{job.seriesTitle}</h3>
      <p className="text-sm text-fog-300" role="status">{phaseText(job)}</p>
      <p className="text-xs tabular-nums text-fog-400">{chapters}{detail && <> · {detail}</>}</p>
      {hasTotal && (
        <div className="h-1 overflow-hidden rounded-full bg-ink-800" role="progressbar"
          aria-label={job.seriesTitle} aria-valuetext={detail} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
          <div className="h-full rounded-full bg-accent" style={{ width: `${100 * done / total}%` }} />
        </div>
      )}
      {job.state === 'failed' && (onRetry || onDismiss) && (
        <div className="flex flex-wrap gap-2">
          {onRetry && <button type="button" className="btn-key" onClick={onRetry}>{tr('Retry remaining')}</button>}
          {onDismiss && <button type="button" className="btn-key" onClick={onDismiss}>{tr('Dismiss')}</button>}
        </div>
      )}
    </article>
  );
}
