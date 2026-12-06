CREATE TABLE wrestling_rooms (
  code TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES profiles(user_id),
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','playing','closed')),
  expires_at INTEGER NOT NULL,
  match_no INTEGER NOT NULL DEFAULT 0,
  fill_bots INTEGER NOT NULL DEFAULT 1,
  snapshot TEXT
);
--> statement-breakpoint
CREATE TABLE wrestling_players (
  room TEXT NOT NULL REFERENCES wrestling_rooms(code) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES profiles(user_id),
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 3),
  fighter TEXT NOT NULL CHECK (fighter IN ('lenin','malyshev','plod','dummy')),
  seen_at INTEGER NOT NULL,
  input TEXT,
  PRIMARY KEY (room, user_id),
  UNIQUE (room, slot)
);
--> statement-breakpoint
CREATE INDEX wrestling_rooms_owner ON wrestling_rooms(owner, expires_at);
