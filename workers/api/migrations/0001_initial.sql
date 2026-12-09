-- Migration 0001: Starter Backend Schema (Users, Auth Tokens, Sync Codes, Bounds, Scores, Feedback, Error Telemetry)

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT 'Player',
  avatar_color TEXT NOT NULL DEFAULT '#38bdf8',
  last_submit_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS device_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'web',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens (user_id);

CREATE TABLE IF NOT EXISTS link_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS level_bounds (
  board_key TEXT PRIMARY KEY,
  cells INTEGER NOT NULL,
  par_moves INTEGER NOT NULL,
  max_score INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scores (
  board_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  stars INTEGER NOT NULL,
  max_streak INTEGER NOT NULL,
  clean_pct INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (board_key, user_id),
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_scores_rank
  ON scores (board_key, score DESC, stars DESC, max_streak DESC, updated_at ASC);

CREATE INDEX IF NOT EXISTS idx_scores_user
  ON scores (user_id, board_key);

CREATE TABLE IF NOT EXISTS feedback_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  client_hash TEXT NOT NULL,
  category TEXT NOT NULL,
  message TEXT NOT NULL,
  display_name TEXT NOT NULL DEFAULT '',
  app_version TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  diagnostics_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  github_issue_number INTEGER,
  github_issue_url TEXT,
  created_at INTEGER NOT NULL,
  synced_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_feedback_status ON feedback_reports (status, created_at ASC);

CREATE TABLE IF NOT EXISTS client_errors (
  fingerprint TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  stack TEXT NOT NULL DEFAULT '',
  first_version TEXT NOT NULL DEFAULT '',
  last_version TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  screen TEXT NOT NULL DEFAULT '',
  request_id TEXT NOT NULL DEFAULT '',
  count INTEGER NOT NULL DEFAULT 1,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  github_issue_number INTEGER,
  github_issue_url TEXT,
  reported_count INTEGER NOT NULL DEFAULT 0,
  synced_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_client_errors_status ON client_errors (status, last_seen DESC);
