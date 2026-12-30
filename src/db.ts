import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, pass TEXT NOT NULL, created TEXT NOT NULL
  );
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL
  );
  CREATE TABLE tokens (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created TEXT NOT NULL, last_used TEXT
  );
  CREATE TABLE pages (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    host TEXT UNIQUE,
    title TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    lang TEXT NOT NULL DEFAULT 'en',
    footer TEXT NOT NULL DEFAULT '',
    privacy TEXT NOT NULL DEFAULT '',
    theme TEXT NOT NULL DEFAULT '{}',
    socials TEXT NOT NULL DEFAULT '[]',
    avatar_id TEXT REFERENCES files(id) ON DELETE SET NULL,
    banner_id TEXT REFERENCES files(id) ON DELETE SET NULL,
    published INTEGER NOT NULL DEFAULT 0,
    noindex INTEGER NOT NULL DEFAULT 0,
    created TEXT NOT NULL,
    updated TEXT NOT NULL
  );
  CREATE TABLE files (
    id TEXT PRIMARY KEY,
    page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created TEXT NOT NULL
  );
  CREATE TABLE blocks (
    id INTEGER PRIMARY KEY,
    page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('link','file','heading','text')),
    title TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    file_id TEXT REFERENCES files(id) ON DELETE SET NULL,
    image_id TEXT REFERENCES files(id) ON DELETE SET NULL,
    featured INTEGER NOT NULL DEFAULT 0,
    visible INTEGER NOT NULL DEFAULT 1,
    position INTEGER NOT NULL
  );
  CREATE INDEX blocks_page ON blocks(page_id, position);
  CREATE INDEX files_page ON files(page_id);
  -- block_id 0 is a page view. Only daily totals are kept, nothing about the visitor.
  CREATE TABLE stats (
    page_id INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    block_id INTEGER NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL,
    PRIMARY KEY (page_id, block_id, day)
  ) WITHOUT ROWID;
  `,
];

export function openDb(dataDir: string): DatabaseSync {
  mkdirSync(join(dataDir, "files"), { recursive: true });
  const db = new DatabaseSync(join(dataDir, "waypost.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  const version = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[v]!);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
  return db;
}
