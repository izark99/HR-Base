-- Draft: a single row. base_version = published version the draft derives from; revision = save counter (optimistic lock).
CREATE TABLE IF NOT EXISTS config_draft (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  bundle TEXT NOT NULL,
  base_version INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO config_draft (id, bundle, base_version, revision, updated_by, updated_at)
VALUES (1, '{"schema_version":1,"pipeline":{},"semantic":{},"report":{},"dashboard":{},"i18n":{}}', 0, 0, NULL, 0);

CREATE TABLE IF NOT EXISTS config_versions (
  version INTEGER PRIMARY KEY,
  bundle TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  published_by TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  schema_version INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
