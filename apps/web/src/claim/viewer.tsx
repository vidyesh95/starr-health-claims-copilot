import type { Provenance } from "@starr/contracts";
import { ChevronLeft, ChevronRight, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, cn, iconButton } from "../components/ui.tsx";
import { type PageInfo, pageImage } from "../lib/api.ts";
import { humanise } from "../lib/format.ts";

interface Props {
  pages: PageInfo[];
  current: PageInfo | undefined;
  source: Provenance | null;
  onSelect: (page: PageInfo) => void;
}

export function Viewer({ pages, current, source, onSelect }: Props) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState<string>();
  const frame = useRef<HTMLDivElement>(null);
  const mark = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [current === undefined]);

  useEffect(() => setRotation(0), [current?.id]);

  const shown = source && current && source.fileId === current.fileId && source.pageNumber === current.pageNumber ? source : null;
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [shown, current?.id, width, zoom, rotation]);

  if (!current) {
    return <p className="p-8 text-center text-muted">The papers will appear here once they are opened.</p>;
  }
  const index = pages.indexOf(current);
  const turned = rotation % 180 !== 0;
  const outerWidth = width * zoom;
  const outerHeight = outerWidth * (turned ? current.width / current.height : current.height / current.width);
  const pageName = (page: PageInfo) => (page.pageType === "id_card" ? "ID card" : page.pageType ? humanise(page.pageType) : "Other page");

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <Button variant="ghost" className={iconButton} aria-label="Previous page" disabled={index <= 0} onClick={() => onSelect(pages[index - 1]!)}>
          <ChevronLeft aria-hidden className="size-5" />
        </Button>
        <span className="font-medium whitespace-nowrap">Page {index + 1} of {pages.length}</span>
        <Button variant="ghost" className={iconButton} aria-label="Next page" disabled={index >= pages.length - 1} onClick={() => onSelect(pages[index + 1]!)}>
          <ChevronRight aria-hidden className="size-5" />
        </Button>
        <span className="min-w-0 truncate pl-2 text-muted @max-xl:hidden" title={current.fileName}>{pageName(current)}</span>
        <div className="ml-auto flex items-center">
          <Button variant="ghost" className={iconButton} aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)}>
            <ZoomOut aria-hidden className="size-5" />
          </Button>
          <button type="button" className="h-11 w-14 rounded-full text-sm hover:bg-accent-soft @max-md:hidden" title="Fit to width" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <Button variant="ghost" className={iconButton} aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)}>
            <ZoomIn aria-hidden className="size-5" />
          </Button>
          <Button variant="ghost" className={iconButton} aria-label="Rotate page" onClick={() => setRotation((rotation + 90) % 360)}>
            <RotateCw aria-hidden className="size-5" />
          </Button>
        </div>
      </div>

      {shown && (
        <div role="status" className="bg-warn-soft px-4 py-2">
          <p>
            <span className="font-semibold text-warn">{shown.bbox ? "Marked on the page" : "Written on this page"}: </span>
            <q lang={shown.translation ? "hi" : undefined}>{shown.verbatimQuote}</q>
          </p>
          {shown.translation && <p className="text-muted">English: {shown.translation}</p>}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col @xl:flex-row">
        {/* Narrow: a strip along the top, so the page gets the full width. */}
        <ul className="flex shrink-0 gap-2 overflow-auto overscroll-contain p-2 @xl:block @xl:w-28 @xl:space-y-2">
          {pages.map((page, i) => (
            <li key={page.id} className="w-22 shrink-0 @xl:w-auto">
              <button
                type="button"
                onClick={() => onSelect(page)}
                aria-current={page.id === current.id ? "page" : undefined}
                aria-label={`Page ${i + 1}, ${pageName(page)}`}
                className={cn("w-full rounded-xl border p-1 text-center transition-colors duration-150", page.id === current.id ? "border-accent bg-accent-soft ring-1 ring-accent" : "border-line hover:border-accent")}
              >
                <img src={pageImage(page.id)} alt="" loading="lazy" className="h-12 w-full object-contain @xl:h-20" />
                <span className="block pt-1 text-xs leading-tight font-medium">{pageName(page)}</span>
                {page.duplicate && <Badge tone="warn">Repeat</Badge>}
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0 flex-1 min-h-0 overflow-auto overscroll-contain bg-surface p-3 @max-xl:p-2 @xl:rounded-tl-2xl [scrollbar-gutter:stable]" tabIndex={0} role="region" aria-label="Page image">
          <div ref={frame}>
            {failed === current.id ? (
              <p role="alert" className="p-4 text-bad">This page image could not be loaded.</p>
            ) : (
              <div className="relative mx-auto" style={{ width: outerWidth, height: outerHeight }}>
                <div
                  className="absolute top-1/2 left-1/2 bg-white shadow"
                  style={{
                    width: turned ? outerHeight : outerWidth,
                    height: turned ? outerWidth : outerHeight,
                    transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                  }}
                >
                  <img
                    src={pageImage(current.id)}
                    alt={`${pageName(current)}, page ${index + 1}`}
                    className="size-full"
                    onError={() => setFailed(current.id)}
                  />
                  {shown?.bbox && (
                    <div
                      ref={mark}
                      data-testid="highlight"
                      className="absolute rounded-sm border-2 border-bad-solid bg-warn-solid/35"
                      style={{
                        left: `${shown.bbox.x * 100}%`,
                        top: `${shown.bbox.y * 100}%`,
                        width: `${shown.bbox.width * 100}%`,
                        height: `${shown.bbox.height * 100}%`,
                      }}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
