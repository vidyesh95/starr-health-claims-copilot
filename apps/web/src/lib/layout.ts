import { useSyncExternalStore } from "react";

/** The same condition as the `phone` variant in styles.css. */
const query = window.matchMedia("(width < 48rem), (width < 64rem) and (height < 37.5rem)");

const subscribe = (onChange: () => void) => {
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** True when the claim shows one thing at a time and the papers open over it. */
export const useIsPhone = () => useSyncExternalStore(subscribe, () => query.matches);
