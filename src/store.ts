import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { AppError } from "./errors.ts";
import { detectMime, safeFileName } from "./files.ts";

export const FONTS = ["archivo", "system", "serif"] as const;
export const LANGS = ["en", "hu"] as const;
export const BLOCK_TYPES = ["link", "file", "heading", "text"] as const;

export interface Theme {
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  font: (typeof FONTS)[number];
}
export const DEFAULT_THEME: Theme = {
  background: "#f3f5f1",
  surface: "#ffffff",
  text: "#18211c",
  muted: "#59655e",
  accent: "#1f6b4a",
  font: "archivo",
};

export interface Social {
  label: string;
  url: string;
}
export interface Page {
  id: number;
  slug: string;
  host: string | null;
  title: string;
  bio: string;
  description: string;
  lang: (typeof LANGS)[number];
  footer: string;
  privacy: string;
  theme: Theme;
  socials: Social[];
  avatar_id: string | null;
  banner_id: string | null;
  published: boolean;
  noindex: boolean;
  created: string;
  updated: string;
}
export interface Block {
  id: number;
  page_id: number;
  type: (typeof BLOCK_TYPES)[number];
  title: string;
  text: string;
  url: string;
  file_id: string | null;
  image_id: string | null;
  featured: boolean;
  visible: boolean;
  position: number;
}
export interface FileInfo {
  id: string;
  page_id: number;
  name: string;
  mime: string;
  size: number;
  created: string;
}
export interface FullPage extends Page {
  blocks: Block[];
  files: FileInfo[];
}

type Input = Record<string, unknown>;
type Row = Record<string, SQLInputValue>;

const RESERVED = new Set(["admin", "api", "mcp", "media", "assets", "hit", "healthz", "privacy", "robots.txt", "favicon.ico"]);

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new AppError(400, `${field} must be text`);
  if (value.length > max) throw new AppError(400, `${field} can be at most ${max} characters`);
  return value.trim();
}
function bool(value: unknown, field: string): number {
  if (typeof value !== "boolean") throw new AppError(400, `${field} must be true or false`);
  return value ? 1 : 0;
}
function oneOf<T extends string>(value: unknown, field: string, options: readonly T[]): T {
  if (!options.includes(value as T)) throw new AppError(400, `${field} must be one of: ${options.join(", ")}`);
  return value as T;
}
export function checkUrl(value: unknown, field = "url"): string {
  const raw = text(value, field, 2000);
  if (!raw) return "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError(400, `${field} must be a full address, for example https://example.com`);
  }
  if (!["https:", "http:", "mailto:", "tel:"].includes(url.protocol)) {
    throw new AppError(400, `${field} must start with https://, http://, mailto: or tel:`);
  }
  return url.href;
}
function slug(value: unknown): string {
  const s = text(value, "slug", 60).toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s) || RESERVED.has(s)) {
    throw new AppError(400, "slug can only have letters a-z, digits and hyphens, and cannot be a reserved word");
  }
  return s;
}
function host(value: unknown): string | null {
  if (value === null) return null;
  const h = text(value, "host", 253).toLowerCase();
  if (!h) return null;
  if (!/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(h)) {
    throw new AppError(400, "host must be a bare host name, for example links.example.com");
  }
  return h;
}

export class Store {
  db: DatabaseSync;
  private dir: string;
  private adminHost: string;

  constructor(db: DatabaseSync, dataDir: string, adminHost = "") {
    this.db = db;
    this.dir = join(dataDir, "files");
    this.adminHost = adminHost;
  }

  // Pages

  private toPage(row: Row): Page {
    return {
      ...(row as unknown as Page),
      theme: { ...DEFAULT_THEME, ...JSON.parse(row.theme as string) },
      socials: JSON.parse(row.socials as string),
      published: !!row.published,
      noindex: !!row.noindex,
    };
  }

  listPages(): Page[] {
    return (this.db.prepare("SELECT * FROM pages ORDER BY title COLLATE NOCASE").all() as Row[]).map((r) => this.toPage(r));
  }

  private pageBy(column: "id" | "slug" | "host", value: string | number): Page | null {
    const row = this.db.prepare(`SELECT * FROM pages WHERE ${column} = ?`).get(value) as Row | undefined;
    return row ? this.toPage(row) : null;
  }
  findBySlug = (s: string) => this.pageBy("slug", s);
  findByHost = (h: string) => this.pageBy("host", h);

  getPage(id: number): Page {
    const page = this.pageBy("id", id);
    if (!page) throw new AppError(404, "No such page");
    return page;
  }

  full(page: Page): FullPage {
    return { ...page, blocks: this.listBlocks(page.id), files: this.listFiles(page.id) };
  }

  private pageFields(input: Input, pageId: number | null): Row {
    const out: Row = {};
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined) continue;
      switch (key) {
        case "slug": out.slug = slug(value); break;
        case "host": {
          out.host = host(value);
          if (out.host && out.host === this.adminHost) throw new AppError(400, "This host is used by the admin");
          break;
        }
        case "title": {
          out.title = text(value, "title", 100);
          if (!out.title) throw new AppError(400, "title cannot be empty");
          break;
        }
        case "bio": out.bio = text(value, "bio", 600); break;
        case "description": out.description = text(value, "description", 300); break;
        case "footer": out.footer = text(value, "footer", 300); break;
        case "privacy": out.privacy = text(value, "privacy", 30000); break;
        case "lang": out.lang = oneOf(value, "lang", LANGS); break;
        case "published": out.published = bool(value, "published"); break;
        case "noindex": out.noindex = bool(value, "noindex"); break;
        case "avatar_id":
        case "banner_id": out[key] = this.fileRef(value, pageId, key, true); break;
        case "theme": out.theme = JSON.stringify(this.theme(value, pageId)); break;
        case "socials": out.socials = JSON.stringify(this.socials(value)); break;
        default: throw new AppError(400, `Unknown field: ${key}`);
      }
    }
    return out;
  }

  private theme(value: unknown, pageId: number | null): Theme {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new AppError(400, "theme must be an object");
    const theme: Theme = pageId ? this.getPage(pageId).theme : { ...DEFAULT_THEME };
    for (const [key, v] of Object.entries(value)) {
      if (key === "font") theme.font = oneOf(v, "font", FONTS);
      else if (key === "background" || key === "surface" || key === "text" || key === "muted" || key === "accent") {
        if (typeof v !== "string" || !/^#[0-9a-f]{6}$/i.test(v)) throw new AppError(400, `${key} must be a colour like #1f6b4a`);
        theme[key] = v.toLowerCase();
      } else throw new AppError(400, `Unknown theme field: ${key}`);
    }
    return theme;
  }

  private socials(value: unknown): Social[] {
    if (!Array.isArray(value) || value.length > 12) throw new AppError(400, "socials must be a list of at most 12 items");
    return value.map((item) => {
      const label = text(item?.label, "social label", 40);
      const url = checkUrl(item?.url, "social url");
      if (!label || !url) throw new AppError(400, "Every social link needs a label and a url");
      return { label, url };
    });
  }

  private unique<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      const message = String((err as Error).message);
      if (message.includes("pages.slug")) throw new AppError(409, "Another page already uses this slug");
      if (message.includes("pages.host")) throw new AppError(409, "Another page already uses this host");
      throw err;
    }
  }

  createPage(input: Input): FullPage {
    const fields = this.pageFields(input, null);
    if (!fields.slug || !fields.title) throw new AppError(400, "slug and title are required");
    fields.created = fields.updated = new Date().toISOString();
    const keys = Object.keys(fields);
    const res = this.unique(() =>
      this.db
        .prepare(`INSERT INTO pages (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
        .run(...Object.values(fields)),
    );
    return this.full(this.getPage(Number(res.lastInsertRowid)));
  }

  updatePage(id: number, input: Input): FullPage {
    this.getPage(id);
    const fields = this.pageFields(input, id);
    fields.updated = new Date().toISOString();
    const set = Object.keys(fields).map((k) => `${k} = ?`).join(", ");
    this.unique(() => this.db.prepare(`UPDATE pages SET ${set} WHERE id = ?`).run(...Object.values(fields), id));
    return this.full(this.getPage(id));
  }

  deletePage(id: number): void {
    this.getPage(id);
    const files = this.listFiles(id);
    this.db.prepare("DELETE FROM pages WHERE id = ?").run(id);
    for (const f of files) rmSync(this.filePath(f.id), { force: true });
  }

  private touch(pageId: number): void {
    this.db.prepare("UPDATE pages SET updated = ? WHERE id = ?").run(new Date().toISOString(), pageId);
  }

  // Blocks

  private toBlock = (row: Row): Block => ({ ...(row as unknown as Block), featured: !!row.featured, visible: !!row.visible });

  listBlocks(pageId: number): Block[] {
    return (this.db.prepare("SELECT * FROM blocks WHERE page_id = ? ORDER BY position, id").all(pageId) as Row[]).map(this.toBlock);
  }

  getBlock(id: number): Block {
    const row = this.db.prepare("SELECT * FROM blocks WHERE id = ?").get(id) as Row | undefined;
    if (!row) throw new AppError(404, "No such block");
    return this.toBlock(row);
  }

  private blockFields(input: Input, pageId: number): Row {
    const out: Row = {};
    for (const [key, value] of Object.entries(input)) {
      if (value === undefined) continue;
      switch (key) {
        case "type": out.type = oneOf(value, "type", BLOCK_TYPES); break;
        case "title": out.title = text(value, "title", 140); break;
        case "text": out.text = text(value, "text", 2000); break;
        case "url": out.url = checkUrl(value); break;
        case "file_id": out.file_id = this.fileRef(value, pageId, key, false); break;
        case "image_id": out.image_id = this.fileRef(value, pageId, key, true); break;
        case "featured": out.featured = bool(value, "featured"); break;
        case "visible": out.visible = bool(value, "visible"); break;
        default: throw new AppError(400, `Unknown field: ${key}`);
      }
    }
    return out;
  }

  addBlock(pageId: number, input: Input): Block {
    this.getPage(pageId);
    const fields = this.blockFields(input, pageId);
    if (!fields.type) throw new AppError(400, "type is required");
    const last = this.db.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(position), 0) AS p FROM blocks WHERE page_id = ?").get(pageId) as { n: number; p: number };
    if (last.n >= 200) throw new AppError(400, "A page can have at most 200 blocks");
    fields.page_id = pageId;
    fields.position = last.p + 1;
    const keys = Object.keys(fields);
    const res = this.db
      .prepare(`INSERT INTO blocks (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`)
      .run(...Object.values(fields));
    this.touch(pageId);
    return this.getBlock(Number(res.lastInsertRowid));
  }

  updateBlock(id: number, input: Input): Block {
    const block = this.getBlock(id);
    const fields = this.blockFields(input, block.page_id);
    const keys = Object.keys(fields);
    if (keys.length) {
      this.db.prepare(`UPDATE blocks SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...Object.values(fields), id);
      this.touch(block.page_id);
    }
    return this.getBlock(id);
  }

  deleteBlock(id: number): void {
    const block = this.getBlock(id);
    this.db.prepare("DELETE FROM blocks WHERE id = ?").run(id);
    this.touch(block.page_id);
  }

  reorder(pageId: number, ids: unknown): Block[] {
    const current = this.listBlocks(pageId).map((b) => b.id);
    if (!Array.isArray(ids) || ids.length !== current.length || new Set(ids).size !== ids.length || !ids.every((i) => current.includes(i))) {
      throw new AppError(400, "ids must list every block of the page exactly once");
    }
    const stmt = this.db.prepare("UPDATE blocks SET position = ? WHERE id = ?");
    this.db.exec("BEGIN");
    ids.forEach((id, i) => stmt.run(i + 1, id));
    this.db.exec("COMMIT");
    this.touch(pageId);
    return this.listBlocks(pageId);
  }

  // Files

  filePath(id: string): string {
    if (!/^[a-zA-Z0-9_-]{16}$/.test(id)) throw new AppError(404, "No such file");
    return join(this.dir, id);
  }

  private fileRef(value: unknown, pageId: number | null, field: string, image: boolean): string | null {
    if (value === null || value === "") return null;
    const file = typeof value === "string" ? this.findFile(value) : null;
    if (!file || file.page_id !== pageId) throw new AppError(400, `${field}: no such file on this page`);
    if (image && !file.mime.startsWith("image/")) throw new AppError(400, `${field} must be an image`);
    return file.id;
  }

  findFile(id: string): FileInfo | null {
    return (this.db.prepare("SELECT * FROM files WHERE id = ?").get(id) as unknown as FileInfo | undefined) ?? null;
  }

  listFiles(pageId: number): FileInfo[] {
    return this.db.prepare("SELECT * FROM files WHERE page_id = ? ORDER BY created DESC, id").all(pageId) as unknown as FileInfo[];
  }

  addFile(pageId: number, name: unknown, data: Buffer): FileInfo {
    this.getPage(pageId);
    const clean = safeFileName(name);
    const mime = detectMime(data, clean);
    if (!mime) throw new AppError(415, "Only PNG, JPEG, GIF, WebP, PDF, ZIP, DOCX, XLSX and PPTX files can be uploaded");
    const id = randomBytes(12).toString("base64url");
    writeFileSync(this.filePath(id), data, { flag: "wx" });
    this.db
      .prepare("INSERT INTO files (id, page_id, name, mime, size, created) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, pageId, clean, mime, data.length, new Date().toISOString());
    return this.findFile(id)!;
  }

  deleteFile(id: string): void {
    const file = this.findFile(id);
    if (!file) throw new AppError(404, "No such file");
    this.db.prepare("DELETE FROM files WHERE id = ?").run(id);
    rmSync(this.filePath(id), { force: true });
    this.touch(file.page_id);
  }

  // Stats

  hit(pageId: number, blockId: number): void {
    if (blockId && !this.db.prepare("SELECT 1 FROM blocks WHERE id = ? AND page_id = ?").get(blockId, pageId)) return;
    this.db
      .prepare("INSERT INTO stats VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET count = count + 1")
      .run(pageId, blockId, new Date().toISOString().slice(0, 10));
  }

  stats(pageId: number, days = 30) {
    this.getPage(pageId);
    if (!Number.isInteger(days) || days < 1 || days > 730) throw new AppError(400, "days must be between 1 and 730");
    const since = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
    const daily = this.db
      .prepare("SELECT day, SUM(IIF(block_id = 0, count, 0)) AS views, SUM(IIF(block_id > 0, count, 0)) AS clicks FROM stats WHERE page_id = ? AND day >= ? GROUP BY day ORDER BY day")
      .all(pageId, since) as { day: string; views: number; clicks: number }[];
    const blocks = this.db
      .prepare("SELECT b.id, b.title, b.type, COALESCE(SUM(s.count), 0) AS clicks FROM blocks b LEFT JOIN stats s ON s.block_id = b.id AND s.day >= ? WHERE b.page_id = ? AND b.type IN ('link','file') GROUP BY b.id ORDER BY clicks DESC, b.position")
      .all(since, pageId) as { id: number; title: string; type: string; clicks: number }[];
    const sum = (k: "views" | "clicks") => daily.reduce((n, d) => n + d[k], 0);
    return { since, views: sum("views"), clicks: sum("clicks"), daily, blocks };
  }
}
