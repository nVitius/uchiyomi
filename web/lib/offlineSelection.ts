import { inReadingOrder, type ContinueBook, type ContinueChoice } from './continueLabel';

export type OfflineRange = 'next' | 'first' | 'unread' | 'all';
export interface OfflineSelection { range: OfflineRange; count: number }

const setting = 'uchiyomi.offlineSelection';
const initial: OfflineSelection = { range: 'next', count: 10 };

export function savedOfflineSelection(): OfflineSelection {
  try {
    const value = JSON.parse(localStorage.getItem(setting) ?? 'null');
    if (['next', 'first', 'unread', 'all'].includes(value?.range) && Number.isSafeInteger(value.count) && value.count > 0) {
      return { range: value.range, count: value.count };
    }
  } catch { /* The picker also works without local storage. */ }
  return initial;
}

export function rememberOfflineSelection(selection: OfflineSelection) {
  try { localStorage.setItem(setting, JSON.stringify(selection)); } catch { /* Optional device preference. */ }
}

/** Start at the same chapter as the series' reading button, independent of list display order.
 * Take the range before excluding saved/queued copies so "First 10" cannot reach chapter 11. */
export function chaptersToSave<T extends ContinueBook>(
  books: readonly T[], reading: ContinueChoice, saved: ReadonlySet<string>, queued: ReadonlySet<string>,
  { range, count }: OfflineSelection,
): T[] {
  const available = inReadingOrder(books).filter(book => !book.pruned || saved.has(book.id));
  let selected = available;
  if (range === 'next' || range === 'first') {
    if (!Number.isSafeInteger(count) || count < 1) return [];
    const start = range === 'first' ? 0 : available.findIndex(book => book.id === reading.book?.id);
    if (start < 0 || (range === 'next' && reading.kind === 'again')) return [];
    selected = available.slice(start, start + count);
  } else if (range === 'unread') {
    selected = available.filter(book => !book.readProgress?.completed);
  }
  return selected.filter(book => !book.pruned && !saved.has(book.id) && !queued.has(book.id));
}
