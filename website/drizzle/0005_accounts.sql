CREATE TABLE orbit_users (id TEXT PRIMARY KEY NOT NULL, username TEXT NOT NULL COLLATE NOCASE, salt TEXT NOT NULL, password_hash TEXT NOT NULL, avatar TEXT, created_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE UNIQUE INDEX orbit_users_username_unique ON orbit_users(username);
--> statement-breakpoint
CREATE TABLE orbit_sessions (token_hash TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES orbit_users(id), expires_at INTEGER NOT NULL);
--> statement-breakpoint
ALTER TABLE uploaded_tracks ADD COLUMN owner_id TEXT REFERENCES orbit_users(id);
--> statement-breakpoint
ALTER TABLE uploaded_tracks ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public';
--> statement-breakpoint
CREATE TABLE community_playlists (id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES orbit_users(id), name TEXT NOT NULL, tracks TEXT NOT NULL, created_at INTEGER NOT NULL);
--> statement-breakpoint
CREATE INDEX uploads_owner ON uploaded_tracks(owner_id);
--> statement-breakpoint
CREATE INDEX sessions_user ON orbit_sessions(user_id);
--> statement-breakpoint
CREATE TABLE orbit_user_music (user_id TEXT PRIMARY KEY NOT NULL REFERENCES orbit_users(id), data TEXT NOT NULL);
