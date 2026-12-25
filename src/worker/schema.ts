/** 全部建表语句；由 Durable Object 的 SQLite 在首次启动时执行，幂等 */
export const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS authors (
    id          TEXT PRIMARY KEY,
    x_id        TEXT,
    handle      TEXT NOT NULL,
    name        TEXT,
    avatar_url  TEXT,
    bio         TEXT,
    followers   INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    updated_at  TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS posts (
    id          TEXT PRIMARY KEY,
    day         TEXT NOT NULL,
    author_id   TEXT NOT NULL,
    kind        TEXT NOT NULL,
    text        TEXT NOT NULL,
    url         TEXT,
    created_at  TEXT NOT NULL,
    created_ts  INTEGER NOT NULL,
    lang        TEXT,
    media       TEXT NOT NULL DEFAULT '[]',
    links       TEXT NOT NULL DEFAULT '[]',
    metrics     TEXT NOT NULL DEFAULT '{}',
    quote_id    TEXT,
    reply_to_id TEXT,
    ingested_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS posts_day_ts ON posts(day, created_ts DESC)`,
  `CREATE INDEX IF NOT EXISTS posts_author_day ON posts(author_id, day)`,
  `CREATE TABLE IF NOT EXISTS ratings (
    post_id    TEXT PRIMARY KEY,
    score      INTEGER NOT NULL CHECK (score BETWEEN 1 AND 10),
    note       TEXT,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS fetch_tasks (
    day        TEXT NOT NULL,
    author_id  TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'pending',
    attempts   INTEGER NOT NULL DEFAULT 0,
    posts      INTEGER NOT NULL DEFAULT 0,
    error      TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (day, author_id)
  )`,
  `CREATE INDEX IF NOT EXISTS tasks_day_status ON fetch_tasks(day, status)`,
  `CREATE TABLE IF NOT EXISTS digests (
    day        TEXT PRIMARY KEY,
    mode       TEXT NOT NULL,
    content    TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];
