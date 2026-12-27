import { useEffect, useRef } from "react";

let opened = false;

/**
 * Names the browser tab after the page and, when the user moves between pages, puts focus on its heading.
 * Without this, keyboard and screen reader users are left on a link that no longer exists.
 */
export function usePageHeading(title: string | undefined) {
  const heading = useRef<HTMLHeadingElement>(null);
  const ready = title !== undefined;
  useEffect(() => {
    if (title) document.title = `${title} | Starr Claims`;
  }, [title]);
  useEffect(() => {
    if (!ready) return;
    // The first page keeps the browser's own starting point.
    if (opened) heading.current?.focus({ preventScroll: true });
    opened = true;
  }, [ready]);
  return heading;
}
