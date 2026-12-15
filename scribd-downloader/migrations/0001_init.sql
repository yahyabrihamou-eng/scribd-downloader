CREATE TABLE jobs (
  id            TEXT PRIMARY KEY,
  source_url    TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('direct','scribd')),
  status        TEXT NOT NULL,
  progress      INTEGER NOT NULL DEFAULT 0,
  title         TEXT,
  author        TEXT,
  meta_source   TEXT,
  size_bytes    INTEGER,
  r2_key        TEXT,
  official_url  TEXT,
  error_code    TEXT,
  error_message TEXT,
  ip_hash       TEXT,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX idx_jobs_expires ON jobs(expires_at);
CREATE INDEX idx_jobs_status_created ON jobs(status, created_at);

CREATE TABLE ads (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  network     TEXT NOT NULL,
  placement   TEXT NOT NULL CHECK (placement IN ('home','waiting','download')),
  code        TEXT NOT NULL,
  render_mode TEXT NOT NULL DEFAULT 'iframe' CHECK (render_mode IN ('iframe','inline')),
  height      INTEGER NOT NULL DEFAULT 250,
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_ads_placement ON ads(placement, enabled);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE stats_daily (
  day       TEXT PRIMARY KEY,
  jobs      INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  failed    INTEGER NOT NULL DEFAULT 0,
  downloads INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);

CREATE TABLE messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  message    TEXT NOT NULL,
  ip_hash    TEXT,
  created_at INTEGER NOT NULL,
  read       INTEGER NOT NULL DEFAULT 0
);
