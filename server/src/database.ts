import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { insertStarterCatalog } from './starter-catalog.js';

export function openDatabase(directory = process.env.DND_DATA_DIR ?? 'data') {
  const dataDir = resolve(directory);
  const uploadsDir = join(dataDir, 'uploads');
  const backupsDir = join(dataDir, 'backups');
  for (const dir of [uploadsDir, backupsDir]) mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'database.sqlite'));
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (version === 0) db.exec(`
    BEGIN;
    CREATE TABLE users (
      id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('DM','PLAYER')),
      name TEXT NOT NULL, login TEXT NOT NULL UNIQUE, password TEXT NOT NULL
    );
    CREATE UNIQUE INDEX one_dm ON users(role) WHERE role = 'DM';
    CREATE TABLE sessions (
      token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires INTEGER NOT NULL
    );
    CREATE TABLE images (id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL);
    CREATE TABLE characters (
      id TEXT PRIMARY KEY, user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL, data TEXT NOT NULL
    );
    CREATE TABLE items (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE inventory_items (
      owner TEXT NOT NULL, character_id TEXT REFERENCES characters(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES items(id), quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 1000000000),
      equipped INTEGER NOT NULL CHECK(equipped IN (0,1)), PRIMARY KEY(owner,item_id),
      CHECK((owner='party' AND character_id IS NULL AND equipped=0) OR (character_id IS NOT NULL AND owner=character_id))
    );
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES ('partyGold', '0');
    CREATE TABLE shops (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE enemies (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE combats (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE events (id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE event_runs (
      id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id),
      data TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT
    );
    CREATE TABLE event_deliveries (
      run_id TEXT NOT NULL REFERENCES event_runs(id), user_id TEXT NOT NULL REFERENCES users(id),
      responded INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(run_id,user_id)
    );
    CREATE INDEX recipient_events ON event_deliveries(user_id, run_id);
    CREATE TABLE activity (
      id TEXT PRIMARY KEY, time TEXT NOT NULL, actor TEXT NOT NULL, type TEXT NOT NULL,
      text TEXT NOT NULL, visibility TEXT NOT NULL CHECK(visibility IN ('public','private','dm')),
      user_id TEXT REFERENCES users(id), roll TEXT
    );
    PRAGMA user_version=1;
    COMMIT;
  `);
  if (version > 2) throw new Error('База создана более новой версией приложения.');
  if (version < 2) transaction(db, () => {
    if (Number(db.prepare('PRAGMA user_version').get()?.user_version) !== 1) return;
    insertStarterCatalog(db);
    db.exec('PRAGMA user_version=2');
  });
  return { db, dataDir, uploadsDir, backupsDir };
}

export function transaction<T>(db: DatabaseSync, callback: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = callback();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
