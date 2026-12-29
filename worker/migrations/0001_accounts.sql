-- The number of a deleted account is never given to another.
CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, made INTEGER NOT NULL);
-- One code at a time for an address; only its hash is kept.
CREATE TABLE codes (email TEXT PRIMARY KEY, hash TEXT NOT NULL, ends INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, sent INTEGER NOT NULL, hour INTEGER NOT NULL, count INTEGER NOT NULL);
CREATE TABLE sent (day INTEGER PRIMARY KEY, count INTEGER NOT NULL);
CREATE TABLE sessions (hash TEXT PRIMARY KEY, user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ends INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions(user);
-- Movements are counted by each browser for itself, so telling the same count twice changes nothing.
CREATE TABLE moves (user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, device TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (user, device));
CREATE TABLE best (user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, slot TEXT NOT NULL, score INTEGER NOT NULL, PRIMARY KEY (user, slot));
CREATE TABLE shifts (user INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, airport TEXT NOT NULL, rev INTEGER NOT NULL, at INTEGER NOT NULL, clock REAL NOT NULL, score REAL NOT NULL, PRIMARY KEY (user, airport));
-- A row of the database holds 2 MB at most, and a busy shift can come near it.
CREATE TABLE parts (user INTEGER NOT NULL, airport TEXT NOT NULL, rev INTEGER NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (user, airport, rev, n), FOREIGN KEY (user, airport) REFERENCES shifts(user, airport) ON DELETE CASCADE);
