CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  email TEXT UNIQUE COLLATE NOCASE,
  password TEXT,
  created_at INTEGER NOT NULL,
  CHECK ((email IS NULL) = (password IS NULL))
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  digest TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
  expires INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);

CREATE TABLE IF NOT EXISTS communities (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  advisor TEXT NOT NULL,
  hosted INTEGER NOT NULL DEFAULT 0,
  faqs TEXT NOT NULL DEFAULT '[]',
  UNIQUE(account_id, id)
) STRICT;

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  community_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('pdf','url')),
  title TEXT NOT NULL,
  digest TEXT NOT NULL,
  document BLOB,
  links TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  UNIQUE(community_id, digest),
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id,community_id) REFERENCES communities(account_id,id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts ON DELETE CASCADE,
  source_id TEXT,
  asset TEXT NOT NULL,
  info TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('preview','changes','approved')),
  feedback TEXT NOT NULL DEFAULT '',
  UNIQUE(account_id, id),
  FOREIGN KEY(account_id,source_id) REFERENCES sources(account_id,id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS floor_designs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  url TEXT NOT NULL,
  listing TEXT NOT NULL,
  first_floor BLOB,
  second_floor BLOB,
  drawing_key TEXT,
  plan_id TEXT UNIQUE,
  UNIQUE(source_id, url),
  FOREIGN KEY(account_id,source_id) REFERENCES sources(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY(account_id,plan_id) REFERENCES plans(account_id,id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS placements (
  account_id TEXT NOT NULL,
  community_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  PRIMARY KEY(community_id, plan_id),
  FOREIGN KEY(account_id,community_id) REFERENCES communities(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY(account_id,plan_id) REFERENCES plans(account_id,id) ON DELETE CASCADE
) STRICT;

CREATE TABLE IF NOT EXISTS shortlists (
  token TEXT PRIMARY KEY,
  community_id TEXT NOT NULL REFERENCES communities ON DELETE CASCADE,
  advisor TEXT NOT NULL,
  plan_ids TEXT NOT NULL,
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL REFERENCES shortlists ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'New' CHECK(status IN ('New','Contacted','Visit booked','Closed')),
  created_at INTEGER NOT NULL,
  UNIQUE(token,email)
) STRICT;

CREATE TABLE IF NOT EXISTS usage (
  community_id TEXT NOT NULL REFERENCES communities ON DELETE CASCADE,
  month TEXT NOT NULL,
  answers INTEGER NOT NULL,
  PRIMARY KEY(community_id, month)
) STRICT;
