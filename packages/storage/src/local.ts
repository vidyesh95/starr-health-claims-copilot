import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";

export interface Storage {
  put(key: string, data: Uint8Array): Promise<void>;
  get(key: string): Promise<Buffer>;
  /** Absolute path of a key, for tools that need a file (poppler, tesseract). */
  path(key: string): string;
}

/** Keys are "/"-separated segments of [A-Za-z0-9._-]; no segment may start with a dot. */
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

export function createLocalStorage(root = process.env.STORAGE_DIR || ".local-state/storage"): Storage {
  const base = resolve(root);
  const path = (key: string) => {
    if (!key.split("/").every((s) => SEGMENT.test(s))) throw new Error(`Invalid storage key: ${JSON.stringify(key)}`);
    const full = resolve(base, key);
    if (!full.startsWith(base + sep)) throw new Error(`Storage key escapes root: ${JSON.stringify(key)}`);
    return full;
  };
  return {
    path,
    async put(key, data) {
      const target = path(key);
      await mkdir(dirname(target), { recursive: true });
      const temp = `${target}.${randomUUID()}.tmp`;
      try {
        await writeFile(temp, data);
        await rename(temp, target);
      } finally {
        await rm(temp, { force: true });
      }
    },
    get: async (key) => readFile(path(key)),
  };
}
