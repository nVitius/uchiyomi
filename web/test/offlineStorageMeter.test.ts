import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OfflineStorageMeter } from '../components/OfflineStorageMeter';

const MiB = 1024 ** 2;
function render(savedBytes: number | null, usage: number, quota: number) {
  return renderToStaticMarkup(createElement(OfflineStorageMeter, { savedBytes, estimate: { usage, quota } }));
}

test('the site allowance accounts for saved image bytes even when WebKit reports less', () => {
  const html = render(782 * MiB, 4.1 * MiB, 9.6 * 1024 * MiB);
  assert.match(html, /Up to 8.8 GB more within this site’s estimated storage limit/);
  assert.ok(html.includes(`width:${782 / (9.6 * 1024) * 100}%`));
});

test('other site usage counts once and the remaining allowance cannot go below zero', () => {
  for (const saved of [0, 100 * MiB]) {
    const html = render(saved, 200 * MiB, 1000 * MiB);
    assert.match(html, /width:20%/);
    assert.match(html, /Up to 800 MB more/);
  }
  const full = render(600 * MiB, 100 * MiB, 500 * MiB);
  assert.match(full, /width:100%/);
  assert.match(full, /Up to 0 MB more/);
});

test('the meter waits for legacy sizes and an available quota', () => {
  assert.equal(render(null, 4 * MiB, 500 * MiB), '');
  assert.equal(render(782 * MiB, 0, 0), '');
  assert.equal(render(782 * MiB, 0, Infinity), '');
});
