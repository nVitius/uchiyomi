'use client';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { getCurrentUser } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { chapterOrderAsc } from '@/lib/chapterOrder';
import { deviceReaderHref, deviceSeries, readingShelf, type DeviceSeries } from '@/lib/deviceLibrary';
import { getPageBlob, listDownloads, rememberOfflineCover, type OfflineChapter } from '@/lib/downloads';
import { t as tr } from '@/lib/i18n';
import { gridClass, libraryLayoutOn, setLibraryLayout, type LibraryLayout } from '@/lib/libraryLayout';
import { isDesktop, serverReachableHint } from '@/lib/desktop';
import { ScrollRail } from './ScrollRail';
import { DEVICE_LIBRARY, deviceLibraryHref, type LibraryView } from '@/lib/libraryView';
import { offlineProgress } from '@/lib/offlineReading';
import { LayoutPicker, SearchField } from './LibraryToolbar';
import { IcCheck, IcChevronLeft, IcDownload, IcPlay } from './icons';

export function useDeviceView() {
  const { user, status } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const device = params.get('view') === 'device';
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
    if (offline && !device) router.replace(DEVICE_LIBRARY);
  }, [offline, device, router]);

  const switchTab = (view: LibraryView | 'device') => {
    const next = new URLSearchParams(params);
    next.delete('series');
    if (view === 'series') next.delete('view');
    else next.set('view', view);
    router.replace('/library/?' + next);
  };
  return { offline, ownerId: user?.id, show: offline || (device && !isDesktop()), switchTab };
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

function DeviceTile({ series, layout, online, query }: { series: DeviceSeries; layout: LibraryLayout; online: boolean; query: string }) {
  const list = layout === 'list';
  const compact = layout === 'compact';
  const { title, chapters, unread, resume } = series;
  return (
    <article data-device-series={series.id} className={list ? 'card flex min-w-0 items-center gap-2 p-2' : 'relative min-w-0'}>
      <Link prefetch={false} href={deviceLibraryHref(series.id, query)} className={list ? 'flex min-w-0 flex-1 items-center gap-3' : 'block'}>
        <span className={`relative block shrink-0 ${list ? 'w-14' : ''}`}>
          <DeviceCover key={series.cover.bookId} chapter={series.cover} online={online}
            className={`aspect-[2/3] w-full border border-ink-700/60 shadow-lift ${compact || list ? 'rounded-lg' : 'rounded-2xl'}`} />
          {unread > 0 && (
            <span className="absolute end-1.5 top-1.5 rounded-[4px] bg-accent px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-black"
              aria-label={tr('{n} unread', { n: unread })}>{unread}</span>
          )}
          {chapters.length > unread && (
            <span aria-hidden className="absolute inset-x-2 bottom-1.5 h-1 overflow-hidden rounded-full bg-black/60">
              <span className="block h-full bg-accent" style={{ width: `${100 * (chapters.length - unread) / chapters.length}%` }} />
            </span>
          )}
        </span>
        <span className={`block min-w-0 ${list ? '' : 'mt-2'}`}>
          <span className={`font-semibold leading-snug text-fog-100 ${compact ? 'block truncate text-xs' : 'line-clamp-2 text-sm'}`}>{title}</span>
          <span className="mt-0.5 block truncate text-xs text-fog-500">{chapterCount(chapters.length)}</span>
        </span>
      </Link>
      {resume && (
        <Link prefetch={false} href={deviceReaderHref(resume.bookId)} aria-label={`${title} · ${resume.label}`}
          className={list ? 'btn-key min-h-11 max-w-[45%]' : 'mt-1 inline-flex max-w-full items-center gap-1 py-1 text-xs font-semibold text-accent'}>
          <IcPlay width={12} height={12} aria-hidden className="shrink-0" />
          <span className="truncate">{resume.label}</span>
        </Link>
      )}
    </article>
  );
}

function DeviceDetail({ series, online, query }: { series?: DeviceSeries; online: boolean; query: string }) {
  return (
    <div className="safe-top px-4 lg:px-0 lg:pt-6" data-device-detail>
      <Link prefetch={false} href={deviceLibraryHref(undefined, query)} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-fog-300">
        <IcChevronLeft width={16} height={16} aria-hidden className="rtl:rotate-180" />{tr('On this device')}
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

export function DeviceLibrary({ ownerId, offline, children }: { ownerId: string; offline: boolean; children: ReactNode }) {
  const { user } = useAuth();
  const params = useSearchParams();
  const router = useRouter();
  const query = params.get('q')?.trim() ?? '';
  const id = params.get('series');
  const [layout, setLayout] = useState<LibraryLayout>(libraryLayoutOn);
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
  if (!saved) return <div className="min-h-screen-d" aria-busy="true" />;
  if (id) return <DeviceDetail series={collection.find(s => s.id === id)} online={!offline} query={query} />;

  const matches = collection.filter(s => s.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const recent = query ? [] : readingShelf(collection);
  return (
    <div className="min-h-screen-d" data-device-library>
      <header className="safe-top sticky top-0 z-30 bg-ink-950/85 px-4 pb-3 backdrop-blur-xl lg:static lg:px-0 lg:pt-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="font-display text-2xl font-bold tracking-tight lg:text-3xl">{tr('Library')}</h1>
          <Link prefetch={false} href="/downloads/" className="btn-key min-h-10 text-sm">
            <IcDownload width={15} height={15} aria-hidden />{tr('Manage downloads')}
          </Link>
        </div>
        {offline ? <p className="mt-1 text-sm text-accent">{tr('On this device')}</p> : children}
        {collection.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <SearchField q={query} onSearch={q => router.replace(deviceLibraryHref(undefined, q), { scroll: false })} />
            <LayoutPicker layout={layout} onLayout={value => { setLayout(value); setLibraryLayout(value); }} />
          </div>
        )}
      </header>
      {!!recent.length && (
        <section className="px-4 pt-2 lg:px-0">
          <h2 className="font-display text-lg font-semibold">{tr('Keep reading')}</h2>
          <ScrollRail label={tr('Keep reading')} className="mt-2 flex snap-x gap-3 pb-3">
            {recent.map(({ id, title, resume }) => resume && (
              <Link key={id} href={deviceReaderHref(resume.bookId)} className="card flex w-64 max-w-[90%] shrink-0 snap-start items-center gap-3 p-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent text-black"><IcPlay width={16} height={16} aria-hidden /></span>
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{title}</span>
                  <span className="block truncate text-sm text-accent">{resume.label}</span>
                  {resume.caption && <span className="block truncate text-xs text-fog-400">{resume.caption}</span>}
                </span>
              </Link>
            ))}
          </ScrollRail>
        </section>
      )}
      {!matches.length ? (
        <p className="px-4 py-8 text-center text-fog-400">{query ? tr('No match found') : tr('No downloads yet')}</p>
      ) : <>
        <h2 className="px-4 pt-2 font-display text-lg font-semibold lg:px-0">{tr('Series')}</h2>
        <div className={gridClass(layout)} data-library-grid>
          {matches.map(series => <DeviceTile key={series.id} series={series} layout={layout} online={!offline} query={query} />)}
        </div>
      </>}
    </div>
  );
}
