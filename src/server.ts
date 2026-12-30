import { randomBytes } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { extname } from "node:path";
import { pipeline } from "node:stream";
import type { DatabaseSync } from "node:sqlite";
import { Auth, RateLimiter } from "./auth.ts";
import type { Config } from "./config.ts";
import { AppError } from "./errors.ts";
import { handleMcp } from "./mcp.ts";
import { renderNotFound, renderPage, renderPrivacy } from "./render.ts";
import { Store } from "./store.ts";
import type { Page } from "./store.ts";

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;
const COOKIE = "waypost_session";

const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".html": "text/html; charset=utf-8",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8",
};
const asset = (path: string) => ({ body: readFileSync(new URL(`../public/${path}`, import.meta.url)), type: TYPES[extname(path)]! });
const PUBLIC_ASSETS = new Map(
  ["page.css", "page.js", "fonts/archivo-latin.woff2", "fonts/archivo-latin-ext.woff2", "fonts/OFL.txt"].map((p) => [`/assets/${p}`, asset(p)]),
);
const ADMIN_ASSETS = new Map(["admin.css", "admin.js", "i18n.js", "logo.svg"].map((p) => [`/assets/${p}`, asset(p)]));
const ADMIN_HTML = asset("admin.html");

export function createApp(db: DatabaseSync, config: Config): { server: Server; auth: Auth; store: Store } {
  const auth = new Auth(db);
  const store = new Store(db, config.dataDir, config.adminHost);
  const loginPerIp = new RateLimiter(10, 15 * 60_000);
  const loginTotal = new RateLimiter(200, 15 * 60_000);
  const hitPerIp = new RateLimiter(60, 60_000);

  const forwarded = (req: IncomingMessage, name: string) =>
    config.trustProxy ? String(req.headers[name] ?? "").split(",").pop()!.trim() : "";
  const clientIp = (req: IncomingMessage) => forwarded(req, "x-forwarded-for") || req.socket.remoteAddress || "";
  const isHttps = (req: IncomingMessage) => forwarded(req, "x-forwarded-proto") === "https";

  function send(res: ServerResponse, status: number, body: string | Buffer, type: string, headers: Record<string, string> = {}): void {
    res.writeHead(status, { "content-type": type, "content-length": Buffer.byteLength(body), ...headers });
    res.end(res.req.method === "HEAD" ? undefined : body);
  }
  const json = (res: ServerResponse, status: number, body: unknown) =>
    send(res, status, JSON.stringify(body), "application/json; charset=utf-8", { "cache-control": "no-store" });
  const notFound = (res: ServerResponse) => send(res, 404, renderNotFound(), TYPES[".html"]!);

  async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
    if (Number(req.headers["content-length"] ?? 0) > max) throw new AppError(413, "Too large");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > max) throw new AppError(413, "Too large");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  async function readJson(req: IncomingMessage, max = 256 * 1024): Promise<Record<string, unknown>> {
    let value: unknown;
    try {
      value = JSON.parse((await readBody(req, max)).toString("utf8"));
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(400, "The body is not valid JSON");
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AppError(400, "The body must be a JSON object");
    return value as Record<string, unknown>;
  }

  const sessionSecret = (req: IncomingMessage) =>
    /(?:^|;\s*)waypost_session=([A-Za-z0-9_-]+)/.exec(req.headers.cookie ?? "")?.[1];
  const bearerOk = (req: IncomingMessage) => {
    const token = /^Bearer (waypost_[A-Za-z0-9_-]+)$/.exec(req.headers.authorization ?? "")?.[1];
    return !!token && auth.checkToken(token);
  };
  function setSession(req: IncomingMessage, res: ServerResponse, secret: string): void {
    const age = secret ? Auth.sessionSeconds : 0;
    res.setHeader("set-cookie", `${COOKIE}=${secret}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${isHttps(req) ? "; Secure" : ""}`);
  }

  function serveMedia(req: IncomingMessage, res: ServerResponse, path: string, page: Page | null, admin: boolean): void {
    const id = path.split("/")[2] ?? "";
    const file = store.findFile(id);
    // A page host serves only its own files, so two brands on one server cannot be linked through them.
    if (!file || (page && file.page_id !== page.id) || (!admin && !page?.published)) return notFound(res);
    const etag = `"${file.id}"`;
    const shown = file.mime.startsWith("image/") || file.mime === "application/pdf";
    const headers: Record<string, string | number> = {
      "content-type": file.mime,
      "content-length": file.size,
      "content-disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()]/g, escape)}`,
      "cache-control": page?.published ? "public, max-age=86400" : "private, no-cache",
      etag,
    };
    if (req.headers["if-none-match"] === etag) return void res.writeHead(304, { etag }).end();
    res.writeHead(200, headers);
    if (req.method === "HEAD") return void res.end();
    pipeline(createReadStream(store.filePath(file.id)), res, () => {});
  }

  function servePage(req: IncomingMessage, res: ServerResponse, page: Page, base: string, sub: string, preview: boolean): void {
    if (sub !== "/" && !(sub === "/privacy" && page.privacy)) return notFound(res);
    const nonce = randomBytes(16).toString("base64");
    const origin = `${isHttps(req) ? "https" : "http"}://${page.host ?? req.headers.host}`;
    const html = sub === "/" ? renderPage(store.full(page), { nonce, origin, base, preview }) : renderPrivacy(page, nonce, base);
    send(res, 200, html, TYPES[".html"]!, {
      "cache-control": preview ? "no-store" : "public, max-age=60",
      "content-security-policy": `default-src 'none'; img-src 'self'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors ${preview ? "'self'" : "'none'"}`,
    });
  }

  async function serveApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const method = req.method!;
    const parts = url.pathname.split("/").slice(2);
    const [area, idPart, sub] = parts;
    const user = auth.sessionUser(sessionSecret(req));

    // A page on another site cannot send this header without a CORS preflight, which is never allowed.
    if (method !== "GET" && !req.headers.authorization && req.headers["x-waypost"] !== "1") throw new AppError(403, "Missing X-Waypost header");

    if (area === "state" && method === "GET") return json(res, 200, { user, setup: !!auth.setupCode, version: VERSION, adminHost: config.adminHost });
    if ((area === "setup" || area === "login") && method === "POST") {
      const body = await readJson(req, 4096);
      if (!loginPerIp.take(clientIp(req)) || !loginTotal.take("all")) throw new AppError(429, "Too many attempts, try again in 15 minutes");
      const secret = area === "setup" ? await auth.setup(body.code, body.name, body.password) : await auth.login(body.name, body.password);
      setSession(req, res, secret);
      return json(res, 200, { ok: true });
    }
    if (area === "logout" && method === "POST") {
      auth.logout(sessionSecret(req));
      setSession(req, res, "");
      return json(res, 200, { ok: true });
    }

    if (area === "tokens") {
      if (!user) throw new AppError(401, "Log in first"); // A token cannot make more tokens.
      if (method === "GET") return json(res, 200, auth.listTokens());
      if (method === "POST") return json(res, 201, auth.createToken((await readJson(req)).name));
      if (method === "DELETE") return auth.deleteToken(Number(idPart)), json(res, 200, { ok: true });
    }

    if (!user && !bearerOk(req)) throw new AppError(401, "Log in first");
    const id = Number(idPart);
    if (area === "pages") {
      if (idPart === undefined) {
        if (method === "GET") return json(res, 200, store.listPages());
        if (method === "POST") return json(res, 201, store.createPage(await readJson(req)));
      } else if (sub === undefined) {
        if (method === "GET") return json(res, 200, store.full(store.getPage(id)));
        if (method === "PATCH") return json(res, 200, store.updatePage(id, await readJson(req)));
        if (method === "DELETE") return store.deletePage(id), json(res, 200, { ok: true });
      } else if (sub === "blocks" && method === "POST") return json(res, 201, store.addBlock(id, await readJson(req)));
      else if (sub === "order" && method === "PUT") return json(res, 200, store.reorder(id, (await readJson(req)).ids));
      else if (sub === "files" && method === "GET") return json(res, 200, store.listFiles(store.getPage(id).id));
      else if (sub === "files" && method === "POST") {
        store.getPage(id);
        return json(res, 201, store.addFile(id, url.searchParams.get("name"), await readBody(req, config.maxUploadBytes)));
      } else if (sub === "stats" && method === "GET") return json(res, 200, store.stats(id, Number(url.searchParams.get("days") ?? 30)));
    }
    if (area === "blocks" && method === "PATCH") return json(res, 200, store.updateBlock(id, await readJson(req)));
    if (area === "blocks" && method === "DELETE") return store.deleteBlock(id), json(res, 200, { ok: true });
    if (area === "files" && idPart && method === "DELETE") return store.deleteFile(idPart), json(res, 200, { ok: true });
    throw new AppError(404, "Not found");
  }

  async function serveMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== "POST") return send(res, 405, "", "text/plain", { allow: "POST" });
    if (req.headers.origin && URL.parse(req.headers.origin)?.host !== req.headers.host) throw new AppError(403, "Wrong origin");
    if (!bearerOk(req)) {
      res.setHeader("www-authenticate", "Bearer");
      throw new AppError(401, "Send an API token: Authorization: Bearer waypost_...");
    }
    const reply = handleMcp(store, await readJson(req, Math.ceil(config.maxUploadBytes * 1.4) + 65536), VERSION);
    if (reply) json(res, 200, reply);
    else res.writeHead(202).end();
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? "GET";
    const url = URL.parse(req.url ?? "/", "http://localhost");
    if (!url) throw new AppError(400, "Bad address");
    const path = url.pathname;
    const read = method === "GET" || method === "HEAD";
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("referrer-policy", "strict-origin-when-cross-origin");

    if (path === "/healthz") return send(res, 200, "ok", "text/plain");

    const host = (req.headers.host ?? "").toLowerCase().replace(/:\d+$/, "");
    const page = store.findByHost(host);
    const isAdmin = config.adminHost ? host === config.adminHost : !page;

    const file = PUBLIC_ASSETS.get(path) ?? (isAdmin ? ADMIN_ASSETS.get(path) : undefined);
    if (file && read) return send(res, 200, file.body, file.type, { "cache-control": path.includes("/fonts/") ? "public, max-age=2592000" : "public, max-age=300" });

    if (path === "/hit" && method === "POST") {
      const body = await readJson(req, 512);
      const target = page ?? (isAdmin && Number.isInteger(body.page) ? store.getPage(body.page as number) : null);
      if (target?.published && Number.isInteger(body.block) && hitPerIp.take(clientIp(req))) store.hit(target.id, body.block as number);
      return void res.writeHead(204).end();
    }

    if (page && !isAdmin) {
      if (!read) throw new AppError(405, "Method not allowed");
      if (path.startsWith("/media/")) return serveMedia(req, res, path, page, false);
      if (path === "/robots.txt") return send(res, 200, `User-agent: *\n${page.published ? "Allow" : "Disallow"}: /\n`, TYPES[".txt"]!);
      return page.published ? servePage(req, res, page, "", path, false) : notFound(res);
    }
    if (!isAdmin) return notFound(res);

    if (path.startsWith("/api/")) return serveApi(req, res, url);
    if (path === "/mcp") return serveMcp(req, res);
    if (!read) throw new AppError(405, "Method not allowed");
    if (path === "/") return void res.writeHead(302, { location: "/admin" }).end();
    if (path === "/robots.txt") return send(res, 200, `User-agent: *\n${config.adminHost ? "Disallow" : "Allow"}: /\n`, TYPES[".txt"]!);
    if (path === "/admin") {
      return send(res, 200, ADMIN_HTML.body, ADMIN_HTML.type, {
        "cache-control": "no-store",
        "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      });
    }
    const loggedIn = !!auth.sessionUser(sessionSecret(req));
    if (path.startsWith("/media/")) {
      const owner = store.findFile(path.split("/")[2] ?? "");
      return serveMedia(req, res, path, owner ? store.getPage(owner.page_id) : null, loggedIn);
    }
    const [, slug, ...rest] = path.split("/");
    const target = store.findBySlug(slug!);
    // With a separate admin host, the pages behind it are visible only to the admin.
    if (!target || (!loggedIn && (config.adminHost || !target.published))) return notFound(res);
    return servePage(req, res, target, `/${slug}`, `/${rest.join("/")}`, loggedIn);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      const known = err instanceof AppError;
      if (!known) console.error(err);
      if (res.headersSent) return void res.destroy();
      if (known && err.status === 413) res.setHeader("connection", "close");
      json(res, known ? err.status : 500, { error: known ? err.message : "Something went wrong" });
    });
  });
  return { server, auth, store };
}
