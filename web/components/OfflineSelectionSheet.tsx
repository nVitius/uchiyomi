'use client';

import { useState } from 'react';
import type { ContinueChoice } from '@/lib/continueLabel';
import { chapterLabel } from '@/lib/format';
import { t as tr } from '@/lib/i18n';
import { chaptersToSave, rememberOfflineSelection, savedOfflineSelection, type OfflineRange } from '@/lib/offlineSelection';
import type { Book } from '@/lib/types';
import { IcChevronRight, IcDownload } from './icons';
import { Sheet } from './ui';

export function OfflineSelectionSheet({ title, books, reading, saved, queued, onSave, onManual, onClose }: {
  title: string;
  books: readonly Book[];
  reading: ContinueChoice;
  saved: ReadonlySet<string>;
  queued: ReadonlySet<string>;
  onSave: (bookIds: string[]) => Promise<boolean>;
  onManual: () => void;
  onClose: () => void;
}) {
  const [initial] = useState(savedOfflineSelection);
  const [range, setRange] = useState(initial.range);
  const [draft, setDraft] = useState(String(initial.count));
  const [saving, setSaving] = useState(false);
  const limited = range === 'next' || range === 'first';
  const count = Number(draft);
  const valid = Number.isSafeInteger(count) && count > 0;
  const todo = chaptersToSave(books, reading, saved, queued, { range, count });
  const n = valid ? count : '…';
  const choices: [OfflineRange, string][] = [
    ['next', tr('Next {n}', { n })], ['first', tr('First {n}', { n })],
    ['unread', tr('All unread')], ['all', tr('All chapters')],
  ];
  const save = async () => {
    if (saving || !todo.length) return;
    setSaving(true);
    if (await onSave(todo.map(book => book.id))) {
      rememberOfflineSelection({ range, count });
      onClose();
    } else {
      setSaving(false);
    }
  };

  return (
    <Sheet title={tr('Save offline')} overBottomNav subtitle={<span className="truncate">{title}</span>} onClose={onClose}
      footer={
        <div className="pb-2" aria-live="polite">
          <p className="mb-2 text-center text-xs text-fog-300" data-offline-preview>
            {!valid ? tr('Enter a positive whole number') : todo.length
              ? tr('Starting with {chapter}', { chapter: chapterLabel(todo[0]) }) : tr('Nothing to save in this selection')}
          </p>
          <button type="button" data-offline-save-confirm disabled={!todo.length || saving} onClick={save}
            className="btn-key btn-key-primary h-auto min-h-11 w-full py-2 text-sm">
            <IcDownload width={16} height={16} aria-hidden />
            {saving ? tr('Saving…') : !todo.length ? tr('Save offline')
              : todo.length === 1 ? tr('Save 1 chapter') : tr('Save {n} chapters', { n: todo.length })}
          </button>
        </div>
      }>
      <fieldset disabled={saving} className="space-y-3 pb-3">
        <legend className="sr-only">{tr('Chapters')}</legend>
        <div className="grid grid-cols-2 gap-2">
          {choices.map(([value, label]) => (
            <label key={value} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border p-3 text-sm font-medium ${range === value
              ? 'border-accent/50 bg-accent-soft text-accent' : 'border-ink-700 bg-ink-800/60 text-fog-200'}`}>
              <input type="radio" name="offline-range" value={value} checked={range === value}
                className="shrink-0 accent-accent" onChange={() => {
                  setRange(value);
                  if (!valid) setDraft(String(initial.count));
                }} />
              <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
            </label>
          ))}
        </div>
        {limited && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="offline-count" className="text-sm text-fog-200">{tr('Number of chapters')}</label>
            <div dir="ltr" className="flex items-center gap-1">
              <button type="button" className="btn-key size-11 text-lg" aria-label={tr('Less')} disabled={!valid || count <= 1}
                onClick={() => setDraft(String(count - 1))}>−</button>
              <input id="offline-count" type="number" min="1" step="1" inputMode="numeric" value={draft}
                onChange={event => setDraft(event.target.value)} aria-invalid={!valid}
                className="field h-11 w-20 px-1 text-center tabular-nums" />
              <button type="button" className="btn-key size-11 text-lg" aria-label={tr('More')} disabled={!valid || count >= books.length}
                onClick={() => setDraft(String(count + 1))}>+</button>
            </div>
          </div>
        )}
        <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-start text-sm text-accent" onClick={onManual}>
          {tr('Pick chapters one by one')}<IcChevronRight width={16} height={16} aria-hidden className="rtl:rotate-180" />
        </button>
      </fieldset>
    </Sheet>
  );
}
