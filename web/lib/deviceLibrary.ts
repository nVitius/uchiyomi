import type { OfflineChapter } from './downloads';
import { offlineContinue, orderOfflineChapters } from './offlineReading';

export interface DeviceSeries {
  id: string;
  title: string;
  chapters: OfflineChapter[];
  cover: OfflineChapter;
  unread: number;
  lastRead: number;
  resume: ReturnType<typeof offlineContinue>;
}

/** Use series IDs even when two editions have the same title. The display direction
 * affects the list alone, never what Continue opens or which page supplies the cover. */
export function deviceSeries(chapters: readonly OfflineChapter[], owner: string, ascending: boolean): DeviceSeries[] {
  const groups = new Map<string, OfflineChapter[]>();
  for (const chapter of chapters) {
    if (chapter.userId !== owner) continue;
    const group = groups.get(chapter.seriesId);
    if (group) group.push(chapter);
    else groups.set(chapter.seriesId, [chapter]);
  }
  return Array.from(groups, ([id, group]) => {
    const ordered = orderOfflineChapters(group, ascending);
    return {
      id, title: group[0].seriesTitle, chapters: ordered,
      cover: group.find(c => c.cover) ?? ordered[ascending ? 0 : ordered.length - 1],
      unread: group.filter(c => !c.lastCompleted).length,
      lastRead: group.reduce((last, c) => Math.max(last, c.lastPageAt ?? 0), 0),
      resume: offlineContinue(group),
    };
  }).sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
}

export function readingShelf(series: readonly DeviceSeries[]): DeviceSeries[] {
  return series.filter(s => s.lastRead > 0 && s.unread && s.resume)
    .sort((a, b) => b.lastRead - a.lastRead);
}

export function deviceReaderHref(bookId: string): string {
  return `/reader/?book=${encodeURIComponent(bookId)}&from=device`;
}
