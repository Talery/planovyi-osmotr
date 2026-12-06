CREATE TABLE profiles (
  user_id TEXT PRIMARY KEY,
  nickname TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE lobbies (
  code TEXT PRIMARY KEY,
  host_id TEXT NOT NULL REFERENCES profiles(user_id),
  guest_id TEXT REFERENCES profiles(user_id),
  status TEXT NOT NULL DEFAULT 'waiting',
  expires_at INTEGER NOT NULL,
  match_no INTEGER NOT NULL DEFAULT 0,
  host_fighter TEXT NOT NULL DEFAULT 'lenin',
  guest_fighter TEXT NOT NULL DEFAULT 'malyshev',
  host_ready INTEGER NOT NULL DEFAULT 0,
  guest_ready INTEGER NOT NULL DEFAULT 0,
  host_signal TEXT,
  guest_signal TEXT,
  host_packet TEXT,
  guest_packet TEXT,
  host_report INTEGER,
  guest_report INTEGER,
  CHECK (host_id <> guest_id)
);
--> statement-breakpoint
CREATE INDEX lobbies_host ON lobbies(host_id, expires_at);
--> statement-breakpoint
CREATE TABLE match_results (
  lobby_code TEXT NOT NULL,
  match_no INTEGER NOT NULL,
  winner_id TEXT NOT NULL REFERENCES profiles(user_id),
  loser_id TEXT NOT NULL REFERENCES profiles(user_id),
  finished_at INTEGER NOT NULL,
  PRIMARY KEY (lobby_code, match_no),
  CHECK (winner_id <> loser_id)
);
--> statement-breakpoint
CREATE INDEX results_winner ON match_results(winner_id);
--> statement-breakpoint
CREATE INDEX results_loser ON match_results(loser_id);
