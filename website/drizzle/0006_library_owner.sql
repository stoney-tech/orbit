CREATE TABLE IF NOT EXISTS orbit_owner_claim (id TEXT PRIMARY KEY NOT NULL, username TEXT NOT NULL, token_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, user_id TEXT REFERENCES orbit_users(id));
