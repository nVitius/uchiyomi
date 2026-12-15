'use client';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { getCurrentUser } from '@/lib/api';
import { canDownload, useAuth } from '@/lib/auth';
import { chapterOrderAsc } from '@/lib/chapterOrder';
import { DEVICE_SORT_GROUPS, deviceMatches, deviceReaderHref, deviceSeries, type DeviceSeries } from '@/lib/deviceLibrary';
import { getPageBlob, listDownloads, rememberOfflineCover, type OfflineChapter } from '@/lib/downloads';
import { t as tr } from '@/lib/i18n';
import { gridClass, libraryLayoutOn, setLibraryLayout, type LibraryLayout } from '@/lib/libraryLayout';
import { isDesktop, serverReachableHint } from '@/lib/desktop';
import { DeviceFilter } from './DeviceFilter';
import { SavedSeriesCard } from './cards';
import { sortDirOf } from '@/lib/librarySort';
import { deviceOnly, deviceParams, deviceLibraryHref, type LibraryView } from '@/lib/libraryView';
import { offlineProgress } from '@/lib/offlineReading';
import { LibrarySortSheet, LibraryToolbar } from './LibraryToolbar';
import { IcCheck, IcChevronLeft, IcDownload, IcPlay } from './icons';

export function useDeviceView() {
  const { user, status } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const device = deviceOnly(params);
  const [online, setOnline] = useState(serverReachableHint);
  useEffect(() => {
    if (isDesktop()) return;
    const connected = () => setOnline(true);
    const disconnected = () => setOnline(false);
    window.addEventListener('online', connected);
    window.addEventListener('offline', disconnected);
    return () => {
      window.removeEventListener('online', connected);
      window.removeEventListener('offline', disconnected);
    };
  }, []);
  const offline = status === 'offline' || !online;
  useEffect(() => {
    if (offline && !device) router.replace(deviceLibraryHref(undefined, undefined, params.toString()));
  }, [offline, device, router, params]);

  const switchTab = (view: LibraryView) => {
    const next = new URLSearchParams(params);
    next.delete('series');
    if (view === 'series') next.delete('view');
    else next.set('view', view);
    router.replace('/library/?' + next);
  };
  const mayDownload = !offline && canDownload(user);
  return { offline, mayDownload, ownerId: user?.id, show: offline || (device && !isDesktop()), switchTab };
}

function DeviceCover({ chapter, online, className }: { chapter: OfflineChapter; online: boolean; className: string }) {
  const [url, setURL] = useState<string>();
  const container = useRef<HTMLSpanElement>(null);
  const { bookId, userId, cover, pages } = chapter;
  const page = pages?.find(p => !p.junk && !p.removed && !p.missing)?.number ?? 1;
  useEffect(() => {
    let objectURL: string | undefined;
    const controller = new AbortController();
    const show = (image?: Blob) => {
      if (!image || controller.signal.aborted || getCurrentUser() !== userId) return;
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = URL.createObjectURL(image);
      setURL(objectURL);
    };
    // Avoid reading a full page for every series before it scrolls into view.
    const load = () => {
      if (cover) { show(cover); return; }
      void getPageBlob(bookId, page, userId).then(image => { if (!objectURL) show(image); }).catch(() => {});
      if (online) void rememberOfflineCover(chapter, controller.signal).then(show).catch(() => {});
    };
    let observer: IntersectionObserver | undefined;
    if (!container.current || typeof IntersectionObserver === 'undefined') load();
    else {
      observer = new IntersectionObserver(([entry]) => {
        if (!entry?.isIntersecting || controller.signal.aborted) return;
        observer?.disconnect();
        load();
      }, { rootMargin: '200px' });
      observer.observe(container.current);
    }
    return () => {
      observer?.disconnect();
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [bookId, userId, cover, page, online, chapter.savedAt]);
  return (
    <span ref={container} className={`block shrink-0 overflow-hidden bg-ink-850 ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img src={url} alt="" className="h-full w-full object-cover" loading="lazy" />}
    </span>
  );
}

function chapterCount(n: number) {
  return n === 1 ? tr('1 chapter') : tr('{n} chapters', { n });
}

function DeviceDetail({ series, online, backHref }: { series?: DeviceSeries; online: boolean; backHref: string }) {
  const router = useRouter();
  return (
    <div className="safe-top px-4 lg:px-0 lg:pt-6" data-device-detail>
      <Link prefetch={false} href={backHref} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-fog-300">
        <IcChevronLeft width={16} height={16} aria-hidden className="rtl:rotate-180" />{tr('Library')}
      </Link>
      {series ? <>
        <header className="my-4 flex items-center gap-4">
          <DeviceCover key={series.cover.bookId} chapter={series.cover} online={online} className="aspect-[2/3] w-1/3 max-w-40 rounded-xl shadow-lift" />
          <div className="min-w-0">
            <h1 className="break-words font-display text-xl font-bold leading-tight sm:text-3xl">{series.title}</h1>
            <p className="mt-2 text-xs text-fog-400">{chapterCount(series.chapters.length)} · {tr('{n} unread', { n: series.unread })}</p>
            {series.resume && <>
              <Link prefetch={false} href={deviceReaderHref(series.resume.bookId)} className="btn-accent mt-4 min-h-11 max-w-full text-sm">
                <IcPlay aria-hidden width={15} height={15} className="shrink-0" /><span className="truncate">{series.resume.label}</span>
              </Link>
              {series.resume.caption && <p className="mt-1.5 text-xs text-fog-400">{series.resume.caption}</p>}
            </>}
          </div>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">{tr('Chapters')}</h2>
          <DeviceFilter active offline={!online} onToggle={() => router.replace(`/series/?id=${encodeURIComponent(series.id)}`)} />
        </div>
        <ul className="divide-y divide-ink-800">
          {series.chapters.map(chapter => (
            <li key={chapter.bookId}>
              <Link prefetch={false} href={deviceReaderHref(chapter.bookId)} className="flex min-h-14 items-center gap-3 py-3">
                {chapter.lastCompleted ? <IcCheck width={17} height={17} aria-hidden className="shrink-0 text-fog-500" />
                  : <IcPlay width={17} height={17} aria-hidden className="shrink-0 text-accent" />}
                <span className="min-w-0 flex-1 break-words text-sm">{chapter.title}</span>
                <span className="text-end text-xs text-fog-400">{offlineProgress(chapter)}</span>
              </Link>
            </li>
          ))}
        </ul>
      </> : <p className="mt-6 text-fog-400">{tr('No downloads yet')}</p>}
    </div>
  );
}

const localSorts = DEVICE_SORT_GROUPS.flatMap(group => group.sorts);

export function DeviceLibrary({ ownerId, offline, children }: { ownerId: string; offline: boolean; children: ReactNode }) {
  const { user } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const query = params.get('q')?.trim() ?? '';
  const id = params.get('series');
  const [layout, setLayout] = useState<LibraryLayout>(libraryLayoutOn);
  const [sortSheet, setSortSheet] = useState(false);
  const [saved, setSaved] = useState<OfflineChapter[]>();
  useEffect(() => {
    let generation = 0;
    const load = () => {
      const current = ++generation;
      void listDownloads(ownerId).then(result => {
        if (current === generation && getCurrentUser() === ownerId) setSaved(result);
      });
    };
    load();
    window.addEventListener('uchiyomi-offline-chapters-changed', load);
    window.addEventListener('pageshow', load);
    document.addEventListener('visibilitychange', load);
    return () => {
      generation++;
      window.removeEventListener('uchiyomi-offline-chapters-changed', load);
      window.removeEventListener('pageshow', load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [ownerId]);
  const ascending = chapterOrderAsc(user?.settings);
  const collection = useMemo(() => deviceSeries(saved ?? [], ownerId, ascending), [saved, ownerId, ascending]);
  const key = params.get('sort') || user?.settings?.librarySort;
  const chosen = localSorts.find(sort => sort.key === key);
  const active = chosen ?? localSorts.find(sort => sort.key === 'az')!;
  const dir = chosen
    ? sortDirOf(chosen, params.get('dir'), params.has('sort') ? null : user?.settings?.librarySortDir)
    : 'asc';
  const matches = useMemo(() => deviceMatches(collection, query, active.key, dir), [collection, query, active, dir]);
  const current = params.toString();
  const setParam = (name: string, value: string, search?: string) => {
    const next = deviceParams(current, undefined, search);
    if (value) next.set(name, value); else next.delete(name);
    if (name === 'sort') next.delete('dir');
    if (name === 'dir') next.set('sort', active.key);
    router.replace(`/library/?${next}`, { scroll: false });
  };
  const sortProps = {
    active, dir, groups: DEVICE_SORT_GROUPS,
    onSort: (key: string) => setParam('sort', key), onDir: (value: string) => setParam('dir', value),
  };
  if (id && saved) return <DeviceDetail series={collection.find(s => s.id === id)} online={!offline}
    backHref={deviceLibraryHref(undefined, undefined, current)} />;

  return (
    <div className="min-h-screen-d" data-device-library>
      <header className="safe-top sticky top-0 z-30 bg-ink-950/85 px-4 pb-3 backdrop-blur-xl lg:contents">
        <div className="flex flex-wrap items-center justify-between gap-2 lg:pt-6">
          <h1 className="font-display text-2xl font-bold tracking-tight lg:text-3xl">{tr('Library')}</h1>
          <Link prefetch={false} href="/downloads/" className="btn-key min-h-10 text-sm">
            <IcDownload width={15} height={15} aria-hidden />{tr('Manage downloads')}
          </Link>
        </div>
        {children}
        <p className="mt-2 text-xs text-fog-500" data-library-count>
          {saved && (query
            ? (matches.length === 1 ? tr('1 series matches') : tr('{n} series match', { n: matches.length }))
            : (matches.length === 1 ? tr('1 series') : tr('{n} series', { n: matches.length })))}
        </p>
        <LibraryToolbar {...sortProps} onSortSheet={() => setSortSheet(true)}
          q={query} onSearch={value => setParam('q', value)}
          layout={layout} onLayout={value => { setLayout(value); setLibraryLayout(value); }}
          device={{ active: true, offline, onToggle: search => setParam('device', '', search) }}
          className="mt-3 lg:sticky lg:top-[var(--topbar-h)] lg:z-20 lg:mt-4 lg:border-b lg:border-ink-800/60 lg:bg-ink-950/80 lg:py-3 lg:backdrop-blur-xl"
        />
      </header>
      {sortSheet && <LibrarySortSheet {...sortProps} onClose={() => setSortSheet(false)} />}
      {saved && matches.length === 0 && (
        <p className="px-4 py-8 text-center text-fog-400">{query ? tr('No match found') : tr('No downloads yet')}</p>
      )}
      <div data-library-grid data-layout={layout} aria-busy={!saved} className={`relative isolate ${gridClass(layout)}`}>
        {matches.map(series => (
          <SavedSeriesCard key={series.id} series={series} layout={layout} note={chapterCount(series.chapters.length)}
            href={offline ? deviceLibraryHref(series.id, query, current) : `/series/?id=${encodeURIComponent(series.id)}&device=1`}
            cover={<DeviceCover key={series.cover.bookId} chapter={series.cover} online={!offline} className="h-full w-full transition-transform duration-500 group-hover:scale-[1.07]" />} />
        ))}
      </div>
    </div>
  );
}
