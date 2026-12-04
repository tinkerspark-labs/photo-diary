import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CALENDAR_STAPLED,
  OFFICEWORKS_BOUND,
  applyFontOverrides,
  calendarPageBoxes,
  fontOverridesOf,
  pageBoxes,
  renderCalendarPage,
  renderPage,
  type CalendarPageRef,
  type DiaryDoc,
  type PageRef,
  type RenderReport,
} from '@photo-diary/renderer';
import { browserAssets, ensureFonts, photoStore, themeFamilies } from '../api/assets.js';
import { recordDraw } from '../api/stats.js';
import { useVanilla } from './useStore.js';

export interface PagePreviewProps {
  doc: DiaryDoc;
  /** A diary page, or a page of a wall calendar (when `doc.calendar` is set). */
  page: PageRef | CalendarPageRef;
  guides?: boolean;
  /** Called after each draw with what the page reports (warnings, missing fonts). */
  onReport?: (report: RenderReport) => void;
  /** Extra class for the wrapper. */
  className?: string;
  label: string;
}

/**
 * One page, drawn by the same renderer the export uses (DD-08), at the size of its box on screen times the
 * device's pixel ratio. Drawing waits for the theme's fonts, and happens again when a picture arrives or the
 * document changes. Several quick changes share one draw (requestAnimationFrame).
 */
export function PagePreview({ doc, page, guides, onReport, className, label }: PagePreviewProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [cssWidth, setCssWidth] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);
  const [fontError, setFontError] = useState<string>();
  const imagesVersion = useVanilla(photoStore, (s) => s.imagesVersion);
  const theme = useMemo(
    () => applyFontOverrides(doc.theme, fontOverridesOf(doc)),
    [doc.theme, doc.fontOverrides, doc.settings.fontOverrides],
  );
  // A wall calendar's pages are landscape with the spine across the middle (DD-33).
  const profile = doc.calendar ? CALENDAR_STAPLED : OFFICEWORKS_BOUND;
  const boxes = doc.calendar
    ? calendarPageBoxes(profile, doc, page.side)
    : pageBoxes(profile, doc.orientation, page.side);
  const draws = useRef(0);
  const report = useRef(onReport);
  report.current = onReport;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCssWidth(Math.round(el.clientWidth)));
    ro.observe(el);
    setCssWidth(Math.round(el.clientWidth));
    return () => ro.disconnect();
  }, []);

  // Only the chosen theme's fonts are fetched, once.
  const families = themeFamilies(theme).join('|');
  useEffect(() => {
    let live = true;
    setFontsReady(false);
    ensureFonts(families.split('|'))
      .then(() => live && (setFontsReady(true), setFontError(undefined)))
      .catch((e: Error) => {
        // A font that can't be had doesn't blank the page: it is drawn without it and the reason is shown.
        if (!live) return;
        setFontError(e.message);
        setFontsReady(true);
      });
    return () => {
      live = false;
    };
  }, [families]);

  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !fontsReady || cssWidth === 0) return;
    const frame = requestAnimationFrame(() => {
      const started = performance.now();
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const pxPerMm = (cssWidth * dpr) / boxes.media.w;
      cv.width = Math.round(boxes.media.w * pxPerMm);
      cv.height = Math.round(boxes.media.h * pxPerMm);
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      const shown = { ...doc, theme };
      const r = doc.calendar
        ? renderCalendarPage(ctx, page as CalendarPageRef, shown, browserAssets, {
            pxPerMm,
            profile,
            mode: 'preview',
            guides,
          })
        : renderPage(ctx, page as PageRef, shown, browserAssets, {
            pxPerMm,
            side: page.side,
            profile,
            mode: 'preview',
            guides,
          });
      const js = performance.now() - started;
      // Counted on the element, so a test can check that an idle page is not being redrawn over and over.
      if (wrap.current) wrap.current.dataset.draws = String(++draws.current);
      // Two frames later the browser has turned the drawing into pixels, so this is the wait she feels.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => recordDraw(js, performance.now() - started)),
      );
      report.current?.(r);
    });
    return () => cancelAnimationFrame(frame);
  }, [
    doc,
    theme,
    page,
    guides,
    fontsReady,
    cssWidth,
    imagesVersion,
    boxes.media.w,
    boxes.media.h,
    profile,
  ]);

  return (
    <div
      ref={wrap}
      className={`page-preview ${className ?? ''}`}
      style={{ aspectRatio: `${boxes.media.w} / ${boxes.media.h}` }}
    >
      <canvas ref={canvas} role="img" aria-label={label} />
      {!fontsReady && !fontError && <p className="page-preview__note">Getting the page ready…</p>}
      {fontError && <p className="page-preview__note page-preview__note--bad">{fontError}</p>}
    </div>
  );
}
