CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Lost', 'Found')),
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  location TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  question TEXT,
  answer_hash TEXT,
  photo TEXT,
  signature TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pickup', 'collected', 'recovered')),
  claim_owner TEXT,
  linked_lost TEXT REFERENCES reports(id),
  pickup_code TEXT,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS reports_owner ON reports(owner);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS reports_matching ON reports(status, type, category, date);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_pickup_per_loss ON reports(linked_lost) WHERE status = 'pickup';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS claim_attempts (
  account TEXT NOT NULL,
  found_id TEXT NOT NULL REFERENCES reports(id),
  window_start INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY(account, found_id)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS seen_matches (
  account TEXT NOT NULL,
  pair TEXT NOT NULL,
  PRIMARY KEY(account, pair)
);
