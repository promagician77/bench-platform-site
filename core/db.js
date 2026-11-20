// The data model. Written in plain SQL so the same schema runs on SQLite (the demo
// and tests) and moves to Azure SQL with type changes only.
//
// Key idea: a metric (stable key, unit, direction, formula) is separate from the
// question that collects it in a given year. Questions can be reworded, moved or
// added each year; trends follow the metric key, so year-over-year stays comparable.

export const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','analyst','company_lead','company_contributor')),
  company_id INTEGER REFERENCES companies(id),
  password_hash TEXT, active INTEGER NOT NULL DEFAULT 1, failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT, last_login TEXT, created_at TEXT NOT NULL,
  CHECK ((role IN ('company_lead','company_contributor')) = (company_id IS NOT NULL)));
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS metrics (
  key TEXT PRIMARY KEY, label TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('currency','percent','number','count','choice','text','days','ratio')),
  direction TEXT NOT NULL DEFAULT 'neutral' CHECK (direction IN ('higher','lower','neutral')),
  formula TEXT, benchmark INTEGER NOT NULL DEFAULT 0, section TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS surveys (
  id INTEGER PRIMARY KEY, year INTEGER NOT NULL UNIQUE, title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','open','closed')), published_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY, survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  title TEXT NOT NULL, intro TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY, survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL REFERENCES metrics(key), label TEXT NOT NULL, help TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL CHECK (type IN ('number','currency','percent','dropdown','text')),
  required INTEGER NOT NULL DEFAULT 1, min REAL, max REAL, decimals INTEGER NOT NULL DEFAULT 0, options TEXT,
  position INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, UNIQUE (survey_id, metric_key));
CREATE TABLE IF NOT EXISTS rules (
  id INTEGER PRIMARY KEY, survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  expr TEXT NOT NULL, message TEXT NOT NULL, severity TEXT NOT NULL CHECK (severity IN ('error','warning')), position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS segments (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, label TEXT NOT NULL, partition TEXT, rule TEXT NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY, survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  company_id INTEGER NOT NULL REFERENCES companies(id),
  status TEXT NOT NULL CHECK (status IN ('in_progress','submitted')), progress REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL, updated_by INTEGER REFERENCES users(id), submitted_at TEXT, submitted_by INTEGER REFERENCES users(id),
  UNIQUE (survey_id, company_id));
CREATE TABLE IF NOT EXISTS response_values (
  response_id INTEGER NOT NULL REFERENCES responses(id) ON DELETE CASCADE,
  metric_key TEXT NOT NULL REFERENCES metrics(key), value_enc TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (response_id, metric_key));
CREATE TABLE IF NOT EXISTS data_keys (survey_id INTEGER PRIMARY KEY REFERENCES surveys(id) ON DELETE CASCADE, wrapped TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS snapshots (
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE, segment_id INTEGER NOT NULL REFERENCES segments(id),
  metric_key TEXT NOT NULL REFERENCES metrics(key), n INTEGER NOT NULL,
  mean REAL, median REAL, p10 REAL, p25 REAL, p75 REAL, p90 REAL, hidden TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (survey_id, segment_id, metric_key));
CREATE TABLE IF NOT EXISTS positions (
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE, segment_id INTEGER NOT NULL REFERENCES segments(id),
  company_id INTEGER NOT NULL REFERENCES companies(id), metric_key TEXT NOT NULL REFERENCES metrics(key), pct_rank REAL,
  PRIMARY KEY (survey_id, segment_id, company_id, metric_key));
CREATE TABLE IF NOT EXISTS memberships (
  survey_id INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE, segment_id INTEGER NOT NULL REFERENCES segments(id),
  company_id INTEGER NOT NULL REFERENCES companies(id), PRIMARY KEY (survey_id, segment_id, company_id));
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_users_company ON users(company_id);
CREATE INDEX IF NOT EXISTS idx_responses_company ON responses(company_id);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
`;

// node:sqlite (Node 22) -> common interface
export function wrapNode(db) {
  return {
    all: (sql, p = []) => db.prepare(sql).all(...p),
    get: (sql, p = []) => db.prepare(sql).get(...p),
    run: (sql, p = []) => { const r = db.prepare(sql).run(...p); return { changes: Number(r.changes), id: Number(r.lastInsertRowid) }; },
    exec: (sql) => db.exec(sql),
  };
}

// sql.js (SQLite compiled to WebAssembly, used by the in-browser demo) -> same interface
export function wrapSqlJs(db) {
  const rows = (sql, p) => {
    const st = db.prepare(sql);
    st.bind(p.map((v) => (v === undefined ? null : v)));
    const out = [];
    while (st.step()) out.push(st.getAsObject());
    st.free();
    return out;
  };
  return {
    all: (sql, p = []) => rows(sql, p),
    get: (sql, p = []) => rows(sql, p)[0],
    run: (sql, p = []) => {
      db.run(sql, p.map((v) => (v === undefined ? null : v)));
      const changes = db.getRowsModified();
      const id = db.exec('SELECT last_insert_rowid() AS id')[0].values[0][0];
      return { changes, id: Number(id) };
    },
    exec: (sql) => db.exec(sql),
  };
}
