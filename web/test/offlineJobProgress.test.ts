import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OfflineJobProgress } from '../components/OfflineJobProgress';
import type { OfflineJob } from '../lib/offlineJobs';

const batch: OfflineJob = {
  id: 'batch', ownerId: 'owner', seriesId: 'series', seriesTitle: 'Test Series',
  bookIds: ['a', 'b', 'c', 'd'], saved: 0, state: 'queued', error: null,
  pagesDone: 0, pagesTotal: 0, received: 0, totalBytes: null, bytesPerSecond: null,
};

function render(details: Partial<OfflineJob> = {}) {
  const job = { ...batch, ...details };
  const html = renderToStaticMarkup(createElement(OfflineJobProgress, {
    job, onRetry() {}, onDismiss() {}, onControl() {},
  }));
  const bars: string[] = html.match(/<[^>]+role="progressbar"[^>]*>/g) ?? [];
  assert.equal(bars.filter(bar => bar.includes('Chapters saved for Test Series')).length, 1);
  assert.match(bars[0], /aria-label="Chapters saved for Test Series"/);
  assert.match(bars[0], new RegExp(`aria-valuenow="${job.saved}"`));
  assert.match(bars[0], new RegExp(`aria-valuemax="${job.bookIds.length}"`));
  if (job.bookIds.length === 4) assert.match(bars[0], new RegExp(`aria-valuetext="${job.saved} of 4 chapters saved\\."`));
  assert.ok(html.includes(`width:${100 * job.saved / job.bookIds.length}%`));
  const stats = Object.fromEntries([...html.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]*)/g)].map(([, label, value]) => [label, value]));
  return { html, stats, bars };
}

test('queued chapters show batch progress before the first byte or speed measurement', () => {
  const { html, stats, bars } = render();
  assert.equal(bars.length, 1);
  assert.match(html, /role="status">Queued</);
  assert.deepEqual(stats, { Downloaded: '0 B', 'Download speed': 'Not available' });
});

test('background status requires a confirmed handoff of every remaining chapter', () => {
  assert.match(render({ submitted: 2 }).html, /role="status">Queuing downloads… 2\/4</);
  assert.match(render({ state: 'transferring', submitted: 2 }).html, /role="status">Downloading now</);
  assert.match(render({ state: 'transferring', submitted: 2, saved: 2 }).html, /role="status">Downloading in the background</);
  assert.match(render({ state: 'saving' }).html, /role="status">Downloading now</);
  assert.match(render({ state: 'reconnecting', submitted: 2 }).html, /Reconnecting to the downloader/);
  const waiting = render({ state: 'reconnecting', saved: 2, submitted: 2, received: 4096 });
  assert.match(waiting.html, /Downloads may still be running in the background/);
  assert.equal(waiting.stats.Downloaded, '4.0 KB');
  assert.doesNotMatch(waiting.html, /Retry remaining|Dismiss/);
});

test('batch bytes and speed stay separate when the total size is unknown or becomes known', () => {
  const active = { state: 'transferring', saved: 1, received: 2 * 1024 * 1024, bytesPerSecond: 128 * 1024 } as const;
  const unknown = render(active);
  assert.equal(unknown.bars.length, 1);
  assert.deepEqual(unknown.stats, { Downloaded: '2.0 MB', 'Download speed': '128 KB/s' });
  const known = render({ ...active, totalBytes: 8 * 1024 * 1024, bytesPerSecond: 0 });
  assert.equal(known.bars.length, 2);
  assert.match(known.bars[1], /aria-label="Downloaded" aria-valuetext="2.0 MB of 8.0 MB"/);
  assert.match(known.bars[1], /aria-valuemax="8388608" aria-valuenow="2097152"/);
  assert.deepEqual(known.stats, {
    Downloaded: '2.0 MB of 8.0 MB', 'Download speed': '0 B/s',
  });
});

test('page counts apply only to the current chapter and do not replace the batch counters', () => {
  for (const [state, label] of [['saving', 'Downloading now'], ['preparing', 'Preparing for offline reading…']] as const) {
    const { html, stats, bars } = render({ state, bookIds: ['only'], pagesDone: 5, pagesTotal: 12, received: 512 });
    assert.ok(html.includes(`role="status">${label}</p>`));
    assert.equal(bars.length, 2);
    assert.match(bars[0], /aria-valuetext="0 of 1 chapter saved\."/);
    assert.match(bars[1], /aria-label="Current chapter" aria-valuetext="5\/12 pages"/);
    assert.match(bars[1], /aria-valuemax="12" aria-valuenow="5"/);
    assert.deepEqual(stats, { Downloaded: '512 B', 'Download speed': 'Not available', 'Current chapter': '5/12 pages' });
  }
});

test('failed batches retain saved progress, downloaded bytes, and recovery actions', () => {
  const { html, stats, bars } = render({ state: 'failed', saved: 3, error: 'storage', received: 1200, pagesDone: 5, pagesTotal: 12 });
  assert.equal(bars.length, 1);
  assert.match(html, /role="status">Free up space on this device and try again\.</);
  assert.deepEqual(stats, { Downloaded: '1.2 KB', 'Download speed': 'Not available' });
  assert.match(html, /<button[^>]*>Retry remaining<\/button>/);
  assert.match(html, /<button[^>]*>Dismiss<\/button>/);
});

test('active, paused and transitioning jobs expose only controls that can run', () => {
  for (const state of ['queued', 'saving', 'transferring', 'reconnecting'] as const) {
    const { html } = render({ state });
    assert.match(html, />Pause<\/button>/);
    assert.match(html, />Cancel download<\/button>/);
    assert.doesNotMatch(html, />Resume<\/button>/);
  }
  const paused = render({ state: 'paused' }).html;
  assert.match(paused, />Resume<\/button>/);
  assert.match(paused, />Cancel download<\/button>/);
  assert.doesNotMatch(paused, />Pause<\/button>/);
  for (const state of ['pausing', 'cancelling'] as const) {
    assert.doesNotMatch(render({ state }).html, /<button/);
  }
});
