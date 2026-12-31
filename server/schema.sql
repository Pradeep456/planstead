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

CREATE TABLE IF NOT EXISTS tour_reviews (
  plan_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  original_asset TEXT NOT NULL,
  original_info TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  turns TEXT NOT NULL DEFAULT '[]',
  edits TEXT NOT NULL DEFAULT '[]',
  processing_since INTEGER,
  FOREIGN KEY(account_id,plan_id) REFERENCES plans(account_id,id) ON DELETE CASCADE
);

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
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS usage (
  community_id TEXT NOT NULL REFERENCES communities ON DELETE CASCADE,
  month TEXT NOT NULL,
  answers INTEGER NOT NULL,
  PRIMARY KEY(community_id, month)
) STRICT;

-- A target is one immutable PDF or one pair of drawing sheets. A new
-- fingerprint invalidates both the extraction and the editor's approval.
CREATE TABLE IF NOT EXISTS plan_reviews (
  target TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources ON DELETE CASCADE,
  fingerprint TEXT NOT NULL,
  model TEXT NOT NULL,
  analysis TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL DEFAULT 1
) STRICT;

CREATE TABLE IF NOT EXISTS widgets (
  token TEXT PRIMARY KEY REFERENCES shortlists ON DELETE CASCADE,
  community_id TEXT NOT NULL REFERENCES communities ON DELETE CASCADE,
  origin TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1))
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS active_widget ON widgets(community_id) WHERE active=1;

-- A website can advertise a whole catalog. Save the homes the buyer actually
-- selected for follow-up separately from the plans available on that site.
CREATE TABLE IF NOT EXISTS lead_plans (
  lead_id TEXT NOT NULL REFERENCES leads ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES plans ON DELETE CASCADE,
  PRIMARY KEY(lead_id,plan_id)
) STRICT;

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  token TEXT NOT NULL REFERENCES shortlists ON DELETE CASCADE,
  visitor_hash TEXT NOT NULL,
  channel TEXT NOT NULL CHECK(channel IN ('Website','Buyer link','Showroom')),
  lead_id TEXT REFERENCES leads ON DELETE SET NULL
) STRICT;
CREATE INDEX IF NOT EXISTS conversation_share ON conversations(token);

CREATE TABLE IF NOT EXISTS turns (
  conversation_id TEXT NOT NULL REFERENCES conversations ON DELETE CASCADE,
  id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES plans ON DELETE CASCADE,
  plan_name TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  source TEXT,
  engine TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY(conversation_id, id)
) STRICT;
CREATE INDEX IF NOT EXISTS conversation_history ON turns(conversation_id,created_at);
