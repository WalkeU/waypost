import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { createApp } from "../src/server.ts";

const ADMIN = "admin.test";
const PASSWORD = "correct horse battery";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");

const dir = mkdtempSync(join(tmpdir(), "waypost-"));
const db = openDb(dir);
const app = createApp(db, loadConfig({ DATA_DIR: dir, ADMIN_HOST: ADMIN, MAX_UPLOAD_MB: "1", TRUST_PROXY: "1" }));
let port = 0;
let cookie = "";
let token = "";

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; text: string; json: any }
/** node:http instead of fetch, because the tests need to set the Host header. */
function call(method: string, path: string, opts: { host?: string; body?: unknown; headers?: Record<string, string>; anonymous?: boolean } = {}): Promise<Reply> {
  const raw = Buffer.isBuffer(opts.body) ? opts.body : opts.body === undefined ? undefined : Buffer.from(JSON.stringify(opts.body));
  return new Promise((resolve, reject) => {
    const req = request({ port, method, path, headers: { host: opts.host ?? ADMIN, "x-waypost": "1", ...(opts.anonymous ? {} : { cookie }), ...opts.headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json: any = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode!, headers: res.headers, text, json });
      });
    });
    req.on("error", reject);
    req.end(raw);
  });
}
const mcp = async (method: string, params: object = {}, headers: Record<string, string> = { authorization: `Bearer ${token}` }) =>
  call("POST", "/mcp", { anonymous: true, headers, body: { jsonrpc: "2.0", id: 1, method, params } });
const tool = async (name: string, args: object = {}) => {
  const { json } = await mcp("tools/call", { name, arguments: args });
  return { error: !!json.result.isError, text: json.result.content[0].text as string, data: json.result.isError ? null : JSON.parse(json.result.content[0].text) };
};
const makePage = async (slug: string, extra: object = {}) => {
  const res = await call("POST", "/api/pages", { body: { slug, title: slug, ...extra } });
  assert.equal(res.status, 201, res.text);
  return res.json as { id: number };
};
const uploadTo = (id: number, name: string, body: Buffer) => call("POST", `/api/pages/${id}/files?name=${encodeURIComponent(name)}`, { body });

before(async () => {
  await new Promise<void>((r) => app.server.listen(0, r));
  port = (app.server.address() as AddressInfo).port;
  const wrong = await call("POST", "/api/setup", { body: { code: "NOPE", name: "me", password: PASSWORD } });
  assert.equal(wrong.status, 403);
  const short = await call("POST", "/api/setup", { body: { code: app.auth.setupCode, name: "me", password: "short" } });
  assert.equal(short.status, 400);
  const res = await call("POST", "/api/setup", { body: { code: app.auth.setupCode, name: "me", password: PASSWORD }, headers: { "x-forwarded-proto": "https" } });
  assert.equal(res.status, 200);
  const set = String(res.headers["set-cookie"]);
  assert.match(set, /HttpOnly; SameSite=Strict/);
  assert.match(set, /Secure/);
  cookie = set.split(";")[0]!;
  token = (await call("POST", "/api/tokens", { body: { name: "test" } })).json.token;
});
after(() => {
  app.server.close();
  app.server.closeAllConnections();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the setup works only once", async () => {
  assert.equal((await call("POST", "/api/setup", { body: { code: "X", name: "x", password: PASSWORD } })).status, 409);
});

test("the API needs a login, and cookie writes need the CSRF header", async () => {
  assert.equal((await call("GET", "/api/pages", { anonymous: true })).status, 401);
  assert.equal((await call("POST", "/api/pages", { body: { slug: "csrf", title: "x" }, headers: { "x-waypost": "" } })).status, 403);
});

test("a token can edit pages but cannot manage tokens", async () => {
  const headers = { authorization: `Bearer ${token}` };
  assert.equal((await call("GET", "/api/pages", { anonymous: true, headers })).status, 200);
  assert.equal((await call("GET", "/api/tokens", { anonymous: true, headers })).status, 401);
  assert.equal((await call("GET", "/api/pages", { anonymous: true, headers: { authorization: "Bearer waypost_wrong" } })).status, 401);
});

test("a page is served on its own host only when it is published", async () => {
  const page = await makePage("shop", { host: "shop.test", bio: "Hello" });
  assert.equal((await call("GET", "/", { host: "shop.test", anonymous: true })).status, 404);
  await call("PATCH", `/api/pages/${page.id}`, { body: { published: true } });
  const res = await call("GET", "/", { host: "shop.test", anonymous: true });
  assert.equal(res.status, 200);
  assert.match(res.text, /<h1>shop<\/h1>/);
  assert.match(String(res.headers["content-security-policy"]), /default-src 'none'/);
});

test("the admin exists only on the admin host", async () => {
  await makePage("closed", { host: "closed.test", published: true });
  for (const host of ["closed.test", "unknown.test"]) {
    for (const path of ["/admin", "/api/state", "/assets/admin.js", "/closed"]) {
      assert.equal((await call("GET", path, { host })).status, 404, `${host}${path}`);
    }
  }
  assert.equal((await call("POST", "/mcp", { host: "closed.test", body: {} })).status, 405);
  assert.equal((await call("GET", "/closed", { anonymous: true })).status, 404);
  assert.equal((await call("GET", "/closed")).status, 200);
});

test("a page host does not serve files of another page", async () => {
  const a = await makePage("file-a", { host: "a.test", published: true });
  await makePage("file-b", { host: "b.test", published: true });
  const file = (await uploadTo(a.id, "naptár (1).pdf", PDF)).json;
  const ok = await call("GET", `/media/${file.id}/x`, { host: "a.test", anonymous: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], "application/pdf");
  assert.equal(ok.headers["content-disposition"], "inline; filename*=UTF-8''napt%C3%A1r%20%281%29.pdf");
  assert.equal((await call("GET", `/media/${file.id}/x`, { host: "b.test", anonymous: true })).status, 404);
  assert.equal((await call("GET", "/media/..%2f..%2fwaypost.db/x", { host: "a.test" })).status, 404);
});

test("uploads are checked by content and size", async () => {
  const page = await makePage("uploads");
  assert.equal((await uploadTo(page.id, "x.png", Buffer.from("<svg onload=alert(1)>"))).status, 415);
  assert.equal((await uploadTo(page.id, "x.pdf", Buffer.from("<html>"))).status, 415);
  assert.equal((await uploadTo(page.id, "big.pdf", Buffer.concat([PDF, Buffer.alloc(1024 * 1024)]))).status, 413);
  assert.equal((await uploadTo(page.id, "photo.png", PNG)).json.mime, "image/png");
});

test("text is escaped and dangerous addresses are refused", async () => {
  const page = await makePage("xss", { host: "xss.test", published: true, title: "<script>alert(1)</script>" });
  const block = (body: object) => call("POST", `/api/pages/${page.id}/blocks`, { body });
  assert.equal((await block({ type: "link", title: "x", url: "javascript:alert(1)" })).status, 400);
  assert.equal((await block({ type: "link", title: '"><img src=x>', url: "https://example.com/?a=1&b=2" })).status, 201);
  assert.equal((await call("PATCH", `/api/pages/${page.id}`, { body: { theme: { accent: "red;}" } } })).status, 400);
  const html = (await call("GET", "/", { host: "xss.test" })).text;
  assert.ok(!html.includes("<script>alert") && !html.includes("<img src=x>"));
  assert.match(html, /href="https:\/\/example\.com\/\?a=1&amp;b=2"/);
});

test("blocks: hidden and incomplete ones are not shown, order can change", async () => {
  const page = await makePage("order", { host: "order.test", published: true });
  const add = async (body: object) => (await call("POST", `/api/pages/${page.id}/blocks`, { body })).json.id as number;
  const one = await add({ type: "link", title: "One", url: "https://example.com/1" });
  const two = await add({ type: "link", title: "Two", url: "https://example.com/2" });
  const hidden = await add({ type: "link", title: "Hidden", url: "https://example.com/3", visible: false });
  const empty = await add({ type: "file", title: "Nofile" });
  assert.equal((await call("PUT", `/api/pages/${page.id}/order`, { body: { ids: [two, one] } })).status, 400);
  assert.equal((await call("PUT", `/api/pages/${page.id}/order`, { body: { ids: [two, one, hidden, empty] } })).status, 200);
  const html = (await call("GET", "/", { host: "order.test" })).text;
  assert.ok(html.indexOf("Two") < html.indexOf("One"));
  assert.ok(!html.includes("Hidden") && !html.includes("Nofile"));
});

test("clicks and views are counted, only for the blocks of the page", async () => {
  const page = await makePage("stats", { host: "stats.test", published: true });
  const block = (await call("POST", `/api/pages/${page.id}/blocks`, { body: { type: "link", title: "L", url: "https://example.com" } })).json.id;
  for (const b of [0, 0, block, 99999]) assert.equal((await call("POST", "/hit", { host: "stats.test", body: { page: 1, block: b } })).status, 204);
  const stats = (await call("GET", `/api/pages/${page.id}/stats`)).json;
  assert.deepEqual([stats.views, stats.clicks, stats.blocks[0].clicks], [2, 1, 1]);
});

test("slug and host must be unique and valid", async () => {
  await makePage("unique", { host: "unique.test" });
  const post = async (body: object) => (await call("POST", "/api/pages", { body: { title: "x", ...body } })).status;
  assert.equal(await post({ slug: "unique" }), 409);
  assert.equal(await post({ slug: "unique2", host: "unique.test" }), 409);
  assert.equal(await post({ slug: "admin" }), 400);
  assert.equal(await post({ slug: "ok", host: ADMIN }), 400);
  assert.equal(await post({ slug: "ok", host: "https://x.test/" }), 400);
});

test("MCP: handshake, auth and tool list", async () => {
  assert.equal((await mcp("initialize", {}, {})).status, 401);
  assert.equal((await mcp("initialize", {}, { authorization: `Bearer ${token}`, origin: "https://evil.test" })).status, 403);
  const init = (await mcp("initialize", { protocolVersion: "2025-06-18" })).json.result;
  assert.equal(init.protocolVersion, "2025-06-18");
  assert.equal(init.serverInfo.name, "waypost");
  const note = await call("POST", "/mcp", { anonymous: true, headers: { authorization: `Bearer ${token}` }, body: { jsonrpc: "2.0", method: "notifications/initialized" } });
  assert.equal(note.status, 202);
  assert.equal((await mcp("tools/list")).json.result.tools.length, 12);
  assert.equal((await mcp("nope")).json.error.code, -32601);
});

test("MCP: builds and deletes a whole page", async () => {
  const page = (await tool("create_page", { slug: "agent", title: "Agent", host: "agent.test", published: true })).data;
  const file = (await tool("upload_file", { page_id: page.id, name: "a.pdf", base64: PDF.toString("base64") })).data;
  const image = (await tool("upload_file", { page_id: page.id, name: "a.png", base64: PNG.toString("base64") })).data;
  await tool("add_block", { page_id: page.id, type: "file", title: "Free PDF", file_id: file.id, image_id: image.id, featured: true });
  await tool("update_page", { page_id: page.id, avatar_id: image.id, theme: { accent: "#ff0000" }, privacy: "Nothing is collected." });
  const html = (await call("GET", "/", { host: "agent.test", anonymous: true })).text;
  assert.match(html, /Free PDF/);
  assert.match(html, /--accent:#ff0000/);
  assert.match((await call("GET", "/privacy", { host: "agent.test", anonymous: true })).text, /Nothing is collected/);
  const bad = await tool("update_page", { page_id: page.id, avatar_id: file.id });
  assert.ok(bad.error && /must be an image/.test(bad.text));
  assert.ok((await tool("add_block", { page_id: "1", type: "link" })).error);
  await tool("delete_file", { file_id: image.id });
  assert.equal((await tool("get_page", { page_id: page.id })).data.avatar_id, null);
  await tool("delete_page", { page_id: page.id });
  assert.equal((await call("GET", "/", { host: "agent.test", anonymous: true })).status, 404);
});

test("login: logout ends the session, and wrong passwords are limited", async () => {
  const login = (password: string, ip: string) => call("POST", "/api/login", { anonymous: true, body: { name: "me", password }, headers: { "x-forwarded-for": `9.9.9.9, ${ip}` } });
  const res = await login(PASSWORD, "10.0.0.1");
  const session = String(res.headers["set-cookie"]).split(";")[0]!;
  assert.equal((await call("GET", "/api/pages", { anonymous: true, headers: { cookie: session } })).status, 200);
  await call("POST", "/api/logout", { anonymous: true, headers: { cookie: session } });
  assert.equal((await call("GET", "/api/pages", { anonymous: true, headers: { cookie: session } })).status, 401);
  const statuses = [];
  for (let i = 0; i < 11; i++) statuses.push((await login("wrong password here", "10.0.0.2")).status);
  assert.deepEqual([statuses[0], statuses[9], statuses[10]], [401, 401, 429]);
});
