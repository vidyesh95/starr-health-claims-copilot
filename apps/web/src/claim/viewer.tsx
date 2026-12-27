import type { Provenance } from "@starr/contracts";
import { ChevronLeft, ChevronRight, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge, Button, cn } from "../components/ui.tsx";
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
    return <p className="p-8 text-center text-muted">No page images are available for this claim yet.</p>;
  }
  const index = pages.indexOf(current);
  const turned = rotation % 180 !== 0;
  const outerWidth = width * zoom;
  const outerHeight = outerWidth * (turned ? current.width / current.height : current.height / current.width);
  const pageName = (page: PageInfo) => (page.pageType ? humanise(page.pageType) : "Unclassified");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1">
        <Button variant="ghost" aria-label="Previous page" disabled={index <= 0} onClick={() => onSelect(pages[index - 1]!)}>
          <ChevronLeft aria-hidden className="size-4" />
        </Button>
        <span className="whitespace-nowrap">Page {index + 1} of {pages.length}</span>
        <Button variant="ghost" aria-label="Next page" disabled={index >= pages.length - 1} onClick={() => onSelect(pages[index + 1]!)}>
          <ChevronRight aria-hidden className="size-4" />
        </Button>
        <span className="min-w-0 truncate text-xs text-muted" title={current.fileName}>{current.fileName}</span>
        <div className="ml-auto flex items-center">
          <Button variant="ghost" aria-label="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom(zoom - 0.25)}>
            <ZoomOut aria-hidden className="size-4" />
          </Button>
          <button type="button" className="w-12 text-xs" title="Fit to width" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <Button variant="ghost" aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.25)}>
            <ZoomIn aria-hidden className="size-4" />
          </Button>
          <Button variant="ghost" aria-label="Rotate page" onClick={() => setRotation((rotation + 90) % 360)}>
            <RotateCw aria-hidden className="size-4" />
          </Button>
        </div>
      </div>

      {shown && (
        <div role="status" className="border-b border-line bg-warn-soft px-3 py-1.5">
          <p>
            <span className="text-xs font-semibold text-warn">{shown.bbox ? "Highlighted text" : "Quote from this page (position not located)"}: </span>
            <q lang={shown.translation ? "hi" : undefined}>{shown.verbatimQuote}</q>
          </p>
          {shown.translation && <p className="text-muted">English: {shown.translation}</p>}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <ul className="w-20 shrink-0 space-y-2 overflow-auto border-r border-line p-1.5">
          {pages.map((page, i) => (
            <li key={page.id}>
              <button
                type="button"
                onClick={() => onSelect(page)}
                aria-current={page.id === current.id ? "page" : undefined}
                aria-label={`Page ${i + 1}, ${pageName(page)}`}
                className={cn("w-full rounded border p-0.5 text-center", page.id === current.id ? "border-accent bg-accent-soft ring-1 ring-accent" : "border-line")}
              >
                <img src={pageImage(page.id)} alt="" loading="lazy" className="h-20 w-full object-contain" />
                <span className="block text-[11px] leading-tight">{i + 1}. {pageName(page)}</span>
                {page.duplicate && <Badge tone="warn">Repeat</Badge>}
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0 flex-1 overflow-auto bg-surface p-3 [scrollbar-gutter:stable]" tabIndex={0} role="region" aria-label="Page image">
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
                      className="absolute rounded-sm border-2 border-[#b45309] bg-[#facc15]/35"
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
