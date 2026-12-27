import { createReadStream } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { FILE_ROOTS } from "./cases.ts";

const TYPES: Record<string, string> = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".png": "image/png" };

/**
 * Serves exactly the listed files, nothing else. `advertise` is the host name the
 * target uses to reach us (host.docker.internal for a target in Docker).
 */
export async function serveFiles(paths: string[], advertise = "127.0.0.1", port = 0) {
  const files = new Map(
    paths.map((path) => {
      const [root = "", ...rest] = path.split("/");
      return [`/${path}`, join(FILE_ROOTS[root]!, ...rest)];
    }),
  );
  const server = createServer((request, response) => {
    let file: string | undefined;
    try {
      file = files.get(decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname));
    } catch {
      file = undefined;
    }
    if (!file) return void response.writeHead(404).end();
    const stream = createReadStream(file);
    stream.on("error", () => (response.headersSent ? response.destroy() : void response.writeHead(404).end()));
    stream.once("open", () => {
      response.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream" });
      stream.pipe(response);
    });
  });
  const loopback = advertise === "127.0.0.1" || advertise === "localhost";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, loopback ? "127.0.0.1" : "0.0.0.0", resolve);
  });
  const address = server.address() as { port: number };
  return {
    url: `http://${advertise}:${address.port}`,
    close: () =>
      new Promise<void>((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}
