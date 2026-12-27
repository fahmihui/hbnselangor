// SQLite via Node's built-in node:sqlite (Node 22.13+). DB_FILE and UPLOAD_DIR
// must live outside the deploy folder so Hostinger redeploys keep them.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { EDITIONS, BLANK, FIRST_ACTIVE } = require('./seed');
const NEWS = require('./news-seed');
const { seedAdmin } = require('./auth');
const { loadKey } = require('./profil');

const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA secure_delete = ON;

CREATE TABLE IF NOT EXISTS admins (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);

-- One row per year. Exactly one is active: the front page.
CREATE TABLE IF NOT EXISTS editions (
  year      INTEGER PRIMARY KEY,
  status    TEXT NOT NULL CHECK (status IN ('active','archived')),
  data      TEXT NOT NULL,              -- JSON, shape in seed.js
  edited    INTEGER NOT NULL DEFAULT 0, -- 1 = seed.js no longer overwrites it
  closed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active ON editions(status) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS announcements (
  id         INTEGER PRIMARY KEY,
  year       INTEGER NOT NULL REFERENCES editions(year),
  ms         TEXT NOT NULL,
  en         TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- News and media reports, each linking to the original. seed is the key in news-seed.js;
-- a removed seed row stays, hidden, so a restart does not bring it back.
CREATE TABLE IF NOT EXISTS news (
  id       INTEGER PRIMARY KEY,
  seed     TEXT UNIQUE,
  date     TEXT NOT NULL,
  source   TEXT NOT NULL,
  url      TEXT NOT NULL,
  title_ms TEXT NOT NULL,
  title_en TEXT NOT NULL DEFAULT '',
  sum_ms   TEXT NOT NULL DEFAULT '',
  sum_en   TEXT NOT NULL DEFAULT '',
  img      TEXT NOT NULL DEFAULT '',
  edited   INTEGER NOT NULL DEFAULT 0,
  hidden   INTEGER NOT NULL DEFAULT 0
);

-- Akses HBN pre-registration. token opens the visitor's passport page; code is the
-- short number printed on it. email and phone are for programme notifications only.
CREATE TABLE IF NOT EXISTS passes (
  id         INTEGER PRIMARY KEY,
  year       INTEGER NOT NULL REFERENCES editions(year),
  code       TEXT NOT NULL,
  token      TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  age        TEXT NOT NULL,              -- age group, '' until the profile is filled in
  district   TEXT NOT NULL,
  email      TEXT NOT NULL,
  phone      TEXT NOT NULL,
  source     TEXT NOT NULL,              -- how they heard about HBN
  notify     INTEGER NOT NULL DEFAULT 1,
  lang       TEXT NOT NULL DEFAULT 'ms',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (year, code)
);

-- Activities, each a stamp station. key opens the crew's scan link; day 0 means every day.
CREATE TABLE IF NOT EXISTS stations (
  id       INTEGER PRIMARY KEY,
  year     INTEGER NOT NULL REFERENCES editions(year),
  key      TEXT NOT NULL UNIQUE,
  name_ms  TEXT NOT NULL,
  name_en  TEXT NOT NULL DEFAULT '',
  about_ms TEXT NOT NULL DEFAULT '',
  about_en TEXT NOT NULL DEFAULT '',
  place    TEXT NOT NULL DEFAULT '',
  day      INTEGER NOT NULL DEFAULT 0,
  "start"  TEXT NOT NULL DEFAULT '',
  "end"    TEXT NOT NULL DEFAULT '',
  mark     INTEGER NOT NULL DEFAULT 0,
  ink      INTEGER NOT NULL DEFAULT 0,
  "show"   INTEGER NOT NULL DEFAULT 1,
  scan     INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS stamps (
  pass_id    INTEGER NOT NULL REFERENCES passes(id) ON DELETE CASCADE,
  station_id INTEGER NOT NULL REFERENCES stations(id),
  at         TEXT NOT NULL,
  PRIMARY KEY (pass_id, station_id)
);
-- Lucky draw. A draw outlives the visitor's details, so the log stays complete without naming anyone.
-- status: baru = drawn, waiting for the organiser; sah = confirmed winner; batal = absent or not eligible.
CREATE TABLE IF NOT EXISTS prizes (
  id         INTEGER PRIMARY KEY,
  year       INTEGER NOT NULL REFERENCES editions(year),
  name_ms    TEXT NOT NULL,
  name_en    TEXT NOT NULL DEFAULT '',
  qty        INTEGER NOT NULL DEFAULT 1,
  min_stamps INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS draws (
  id       INTEGER PRIMARY KEY,
  prize_id INTEGER NOT NULL REFERENCES prizes(id),
  pass_id  INTEGER UNIQUE REFERENCES passes(id) ON DELETE SET NULL,
  pool     INTEGER NOT NULL,             -- how many were eligible
  by       TEXT NOT NULL,
  at       TEXT NOT NULL,
  status   TEXT NOT NULL CHECK (status IN ('baru','sah','batal'))
);
-- Rewards for collecting stamps. kind: gift = handed over at the counter; draw = one more lucky draw
-- entry; serta = certificate of participation; sijil = certificate for active visitors. All but gifts open by themselves. A claim outlives the visitor's details, so the stock count stays right.
CREATE TABLE IF NOT EXISTS rewards (
  id      INTEGER PRIMARY KEY,
  year    INTEGER NOT NULL REFERENCES editions(year),
  name_ms TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  need    INTEGER NOT NULL,             -- stamps
  kind    TEXT NOT NULL DEFAULT 'gift' CHECK (kind IN ('gift','draw','serta','sijil')),
  stock   INTEGER                       -- NULL = no limit
);
CREATE TABLE IF NOT EXISTS claims (
  id        INTEGER PRIMARY KEY,
  reward_id INTEGER NOT NULL REFERENCES rewards(id),
  pass_id   INTEGER REFERENCES passes(id) ON DELETE SET NULL,
  at        TEXT NOT NULL,
  UNIQUE (reward_id, pass_id)
);
-- Signatures and the JBSN logo on the certificate. Kept here, not in the public upload folder.
CREATE TABLE IF NOT EXISTS signatures (
  year INTEGER NOT NULL REFERENCES editions(year),
  who  TEXT NOT NULL CHECK (who IN ('mbs','jbsn','logo')),
  name TEXT NOT NULL,
  ext  TEXT NOT NULL,
  img  BLOB NOT NULL,
  PRIMARY KEY (year, who)
);
-- The rewards counter's crew link, one for each edition.
CREATE TABLE IF NOT EXISTS counters (
  year   INTEGER PRIMARY KEY REFERENCES editions(year),
  key    TEXT NOT NULL UNIQUE,
  "open" INTEGER NOT NULL DEFAULT 1
);
-- What is left of an edition once its visitors' details are deleted (simpan.js): counts only.
CREATE TABLE IF NOT EXISTS visitor_totals (
  year       INTEGER PRIMARY KEY REFERENCES editions(year),
  data       TEXT NOT NULL,
  deleted_on TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS stamps_station ON stamps(station_id, at);
`;

// Profile columns, added to databases made before 28 Dec 2026. id_enc holds the encrypted
// identity number and date of birth; id_hash (keyed) stops one number registering twice.
const PROFILE = { id_enc: 'TEXT', id_hash: 'TEXT', gender: 'TEXT', ethnic: 'TEXT', avatar: 'TEXT', profile_at: 'TEXT' };

// Roles and one-time links, added to databases made before 28 Dec 2026.
const ROLES = { role: "TEXT NOT NULL DEFAULT 'urusetia'", org: "TEXT NOT NULL DEFAULT ''", invite_hash: 'TEXT', invite_until: 'TEXT', can_list: 'INTEGER NOT NULL DEFAULT 0' };

function openDb(file = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'hbn.db'), env = process.env) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  for (const [table, cols] of [['passes', PROFILE], ['admins', ROLES]]) {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [c, type] of Object.entries(cols)) if (!have.has(c)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${type}`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS one_id_a_year ON passes(year, id_hash)');
  db.piiKey = loadKey(file);
  const put = db.prepare(`INSERT INTO editions (year, status, data) VALUES (?, 'archived', ?)
    ON CONFLICT(year) DO UPDATE SET data = excluded.data WHERE edited = 0`);
  for (const [year, data] of Object.entries(EDITIONS)) put.run(Number(year), JSON.stringify({ ...BLANK, ...data }));
  const news = db.prepare(`INSERT INTO news (seed, date, source, url, title_ms, title_en, sum_ms, sum_en, img) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(seed) DO UPDATE SET date = excluded.date, source = excluded.source, url = excluded.url, title_ms = excluded.title_ms, title_en = excluded.title_en, sum_ms = excluded.sum_ms, sum_en = excluded.sum_en, img = excluded.img WHERE edited = 0`);
  for (const [key, date, source, url, title, sum, img] of NEWS) news.run(key, date, source, url, ...(Array.isArray(title) ? title : [title, '']), ...sum, img ? `/img/${img}` : '');
  if (!db.prepare("SELECT 1 FROM editions WHERE status = 'active'").get()) {
    db.prepare("INSERT INTO editions (year, status, data, edited) VALUES (?, 'active', ?, 1)").run(FIRST_ACTIVE, JSON.stringify(BLANK));
  }
  seedAdmin(db, env);
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

module.exports = { openDb, tx };
