import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

export interface AuthConfig {
  sessionSecret: string;
  username?: string;
  password?: string;
  demoLogin: boolean;
  /** Public origin, when known. https turns on the Secure cookie flag. */
  publicBaseUrl?: string;
}

export type AuthEnv = { Variables: { officer: string } };

const COOKIE = "starr_session";
const SESSION_SECONDS = 8 * 60 * 60;
export const DEMO_OFFICER = "Demo Officer";

export function authConfigFromEnv(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  let sessionSecret = env.SESSION_SECRET ?? "";
  if (!sessionSecret) {
    if (env.NODE_ENV === "production") throw new Error("SESSION_SECRET is required in production");
    // Development only: sessions end when the process restarts.
    sessionSecret = randomBytes(32).toString("hex");
  }
  return {
    sessionSecret,
    username: env.OFFICER_USERNAME || undefined,
    password: env.OFFICER_PASSWORD || undefined,
    demoLogin: env.DEMO_LOGIN === "true",
    publicBaseUrl: env.PUBLIC_BASE_URL || undefined,
  };
}

/** Fixed-window counter. In memory, so it is per API process. */
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (key: string): boolean => {
    const now = Date.now();
    if (hits.size > 10_000) hits.clear();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    return ++entry.count <= limit;
  };
}

/** Browsers send Origin on every non-GET request, so a missing one is refused too. */
export function originCheck(publicBaseUrl?: string) {
  const publicOrigin = publicBaseUrl ? URL.parse(publicBaseUrl)?.origin : undefined;
  return createMiddleware(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const origin = URL.parse(c.req.header("origin") ?? "");
      const host = c.req.header("host") ?? new URL(c.req.url).host;
      if (!origin || (origin.origin !== publicOrigin && origin.host !== host)) {
        return c.json({ error: "cross-origin request refused" }, 403);
      }
    }
    await next();
  });
}

async function readSession(c: Context, secret: string): Promise<string | null> {
  const value = await getSignedCookie(c, secret, COOKIE);
  if (!value) return null;
  try {
    const session = JSON.parse(value) as { officer: string; expiresAt: number };
    return session.expiresAt > Date.now() ? session.officer : null;
  } catch {
    return null;
  }
}

export function requireSession(config: AuthConfig) {
  return createMiddleware<AuthEnv>(async (c, next) => {
    const officer = await readSession(c, config.sessionSecret);
    if (!officer) return c.json({ error: "sign in required" }, 401);
    c.set("officer", officer);
    await next();
  });
}

const digest = (value: string) => createHash("sha256").update(value).digest();
const equals = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const loginSchema = z.object({ username: z.string().max(200), password: z.string().max(500) });

export function authRoutes(config: AuthConfig) {
  const perClient = rateLimiter(10, 5 * 60_000);
  const overall = rateLimiter(200, 5 * 60_000);
  const allow = (c: Context) => {
    // The proxy appends the real client address last.
    const client = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "direct";
    return perClient(client) && overall("all");
  };
  const tooMany = { error: "too many sign-in attempts, try again in a few minutes" };

  const start = async (c: Context, officer: string) => {
    const session = JSON.stringify({ officer, expiresAt: Date.now() + SESSION_SECONDS * 1000 });
    await setSignedCookie(c, COOKIE, session, config.sessionSecret, {
      httpOnly: true,
      sameSite: "Lax",
      secure: config.publicBaseUrl?.startsWith("https://") ?? false,
      path: "/api",
      maxAge: SESSION_SECONDS,
    });
    return c.json({ officer });
  };

  return new Hono()
    .get("/me", async (c) =>
      c.json({ officer: await readSession(c, config.sessionSecret), demoLogin: config.demoLogin }),
    )
    .post("/login", bodyLimit({ maxSize: 4096 }), async (c) => {
      if (!allow(c)) return c.json(tooMany, 429);
      const body = loginSchema.safeParse(await c.req.json().catch(() => undefined));
      const { username, password } = config;
      // Both comparisons always run, so timing does not reveal which one failed.
      const userOk = equals(body.data?.username ?? "", username ?? "");
      const passwordOk = equals(body.data?.password ?? "", password ?? "");
      if (!body.success || !username || !password || !userOk || !passwordOk) {
        return c.json({ error: "wrong username or password" }, 401);
      }
      return start(c, username);
    })
    .post("/demo", async (c) => {
      if (!config.demoLogin) return c.json({ error: "demo login is disabled" }, 404);
      if (!allow(c)) return c.json(tooMany, 429);
      return start(c, DEMO_OFFICER);
    })
    .post("/logout", (c) => {
      deleteCookie(c, COOKIE, { path: "/api" });
      return c.json({ officer: null });
    });
}
