import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { AppError } from "./errors.ts";

const SESSION_DAYS = 30;
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await derive(password, salt)).toString("hex")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split(":");
  const actual = await derive(password, Buffer.from(salt!, "hex"));
  return timingSafeEqual(actual, Buffer.from(key!, "hex"));
}

export class RateLimiter {
  private hits = new Map<string, { count: number; reset: number }>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }
  /** Counts one attempt, returns false when the key is over its limit. */
  take(key: string): boolean {
    const now = Date.now();
    if (this.hits.size > 5000) for (const [k, v] of this.hits) if (v.reset < now) this.hits.delete(k);
    const entry = this.hits.get(key);
    if (!entry || entry.reset < now) {
      this.hits.set(key, { count: 1, reset: now + this.windowMs });
      return true;
    }
    return ++entry.count <= this.max;
  }
}

export interface TokenInfo {
  id: number;
  name: string;
  created: string;
  last_used: string | null;
}

export class Auth {
  /** One-time code for creating the first account, printed to the log. Null once an account exists. */
  setupCode: string | null = null;
  private db: DatabaseSync;
  private dummyHash = hashPassword("no such user");

  constructor(db: DatabaseSync) {
    this.db = db;
    if (!db.prepare("SELECT 1 FROM users LIMIT 1").get()) {
      this.setupCode = Array.from({ length: 10 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[randomInt(31)]).join("");
    }
  }

  async setup(code: unknown, name: unknown, password: unknown): Promise<string> {
    const expected = this.setupCode;
    if (!expected) throw new AppError(409, "An account already exists");
    if (typeof code !== "string" || sha256(code.trim().toUpperCase()) !== sha256(expected)) {
      throw new AppError(403, "Wrong setup code");
    }
    if (typeof name !== "string" || !name.trim() || name.length > 60) throw new AppError(400, "Enter a user name");
    if (typeof password !== "string" || password.length < 12 || password.length > 200) {
      throw new AppError(400, "The password must be at least 12 characters");
    }
    const pass = await hashPassword(password);
    if (!this.setupCode) throw new AppError(409, "An account already exists");
    this.setupCode = null;
    const res = this.db
      .prepare("INSERT INTO users (name, pass, created) VALUES (?, ?, ?)")
      .run(name.trim(), pass, new Date().toISOString());
    return this.createSession(Number(res.lastInsertRowid));
  }

  async login(name: unknown, password: unknown): Promise<string> {
    if (typeof name !== "string" || typeof password !== "string" || password.length > 200) {
      throw new AppError(400, "Enter a user name and a password");
    }
    const user = this.db.prepare("SELECT id, pass FROM users WHERE name = ?").get(name.trim()) as
      | { id: number; pass: string }
      | undefined;
    // Same work for an unknown name, so the answer time does not tell which names exist.
    const ok = await verifyPassword(password, user?.pass ?? (await this.dummyHash));
    if (!user || !ok) throw new AppError(401, "Wrong user name or password");
    return this.createSession(user.id);
  }

  private createSession(userId: number): string {
    const secret = randomBytes(32).toString("base64url");
    this.db.prepare("DELETE FROM sessions WHERE expires < ?").run(Date.now());
    this.db
      .prepare("INSERT INTO sessions (hash, user_id, expires) VALUES (?, ?, ?)")
      .run(sha256(secret), userId, Date.now() + SESSION_DAYS * 86400_000);
    return secret;
  }

  static readonly sessionSeconds = SESSION_DAYS * 86400;

  sessionUser(secret: string | undefined): string | null {
    if (!secret) return null;
    const row = this.db
      .prepare("SELECT u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ?")
      .get(sha256(secret), Date.now()) as { name: string } | undefined;
    return row?.name ?? null;
  }

  logout(secret: string | undefined): void {
    if (secret) this.db.prepare("DELETE FROM sessions WHERE hash = ?").run(sha256(secret));
  }

  listTokens(): TokenInfo[] {
    return this.db
      .prepare("SELECT id, name, created, last_used FROM tokens ORDER BY id")
      .all() as unknown as TokenInfo[];
  }

  createToken(name: unknown): { token: string } {
    if (typeof name !== "string" || !name.trim() || name.length > 60) throw new AppError(400, "Name the token");
    const token = `waypost_${randomBytes(32).toString("base64url")}`;
    this.db
      .prepare("INSERT INTO tokens (name, hash, created) VALUES (?, ?, ?)")
      .run(name.trim(), sha256(token), new Date().toISOString());
    return { token };
  }

  deleteToken(id: number): void {
    if (!this.db.prepare("DELETE FROM tokens WHERE id = ?").run(id).changes) throw new AppError(404, "No such token");
  }

  checkToken(token: string): boolean {
    return (
      Number(
        this.db
          .prepare("UPDATE tokens SET last_used = ? WHERE hash = ?")
          .run(new Date().toISOString(), sha256(token)).changes,
      ) > 0
    );
  }
}
