import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../dist/server/src/database.js';

const count = (db, table) => db.prepare(`SELECT count(*) AS total FROM ${table}`).get().total;

test('new campaigns get 20 items and 20 enemy templates across restarts', t => {
  const directory = mkdtempSync(join(tmpdir(), 'dnd-catalog-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (let i = 0; i < 2; i++) {
    const { db } = openDatabase(directory);
    try {
      assert.equal(count(db, 'items'), 20);
      assert.equal(count(db, 'enemies'), 20);
      assert.equal(db.prepare('PRAGMA user_version').get().user_version, 2);
    } finally { db.close(); }
  }
});

test('upgrading a v1 campaign preserves existing records and skips matching names', t => {
  const directory = mkdtempSync(join(tmpdir(), 'dnd-catalog-v1-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const original = openDatabase(directory).db;
  const itemId = randomUUID();
  const enemyId = randomUUID();
  const customItem = { name: 'КИНЖАЛ', price: 99 };
  const customEnemy = { name: 'Сторож ворот', maxHp: 52 };
  try {
    original.exec('DELETE FROM items; DELETE FROM enemies; PRAGMA user_version=1');
    original.prepare('INSERT INTO items VALUES (?,?)').run(itemId, JSON.stringify(customItem));
    original.prepare('INSERT INTO enemies VALUES (?,?)').run(enemyId, JSON.stringify(customEnemy));
    original.prepare("INSERT INTO inventory_items VALUES ('party',NULL,?,2,0)").run(itemId);
  } finally { original.close(); }
  const upgraded = openDatabase(directory).db;
  try {
    assert.equal(count(upgraded, 'items'), 20);
    assert.equal(count(upgraded, 'enemies'), 21);
    assert.deepEqual(JSON.parse(upgraded.prepare('SELECT data FROM items WHERE id=?').get(itemId).data), customItem);
    assert.deepEqual(JSON.parse(upgraded.prepare('SELECT data FROM enemies WHERE id=?').get(enemyId).data), customEnemy);
    assert.equal(upgraded.prepare('SELECT quantity FROM inventory_items WHERE item_id=?').get(itemId).quantity, 2);
  } finally { upgraded.close(); }
});
