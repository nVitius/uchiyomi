'use client';
import { useEffect, useRef, useState } from 'react';
import { getCurrentUser } from '@/lib/api';
import { getPageBlob, rememberOfflineCover, type OfflineChapter } from '@/lib/downloads';

export function DeviceCover({ chapter, online, className }: { chapter: OfflineChapter; online: boolean; className: string }) {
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
