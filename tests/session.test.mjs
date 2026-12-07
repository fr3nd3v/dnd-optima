import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { io } from 'socket.io-client';
import { blankCharacter } from '../dist/shared/game.js';

const plainItem = { name: 'Факел', description: 'Освещает дорогу', imageId: null, category: 'Обычный предмет', rarity: 'Обычный', price: 4, weight: 1, equippable: true, consumable: true };
const event = (type, options = {}) => ({ type, name: type, description: '', imageId: null, recipients: null,
  sender: '', shopId: null, combatId: null, reward: { itemId: null, quantity: 1, xp: 0, gold: 0, inspiration: false },
  check: { type: 'formula', value: '1d20' }, dc: null, ...options });

async function freePort() {
  const listener = createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  listener.close();
  await once(listener, 'close');
  return port;
}

async function start(dir, port) {
  const child = spawn(process.execPath, ['dist/server/src/index.js'], {
    env: { ...process.env, DND_DATA_DIR: dir, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe']
  });
  const errors = [];
  child.stderr.on('data', chunk => errors.push(String(chunk)));
  let timer;
  try {
    await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Server did not start: ' + errors.join(''))), 8000);
      child.on('error', reject);
      child.on('exit', code => reject(new Error('Server exited: ' + code + ' ' + errors.join(''))));
      child.stdout.on('data', chunk => { if (String(chunk).includes('localhost:')) resolve(); });
    });
  } catch (error) {
    child.kill();
    throw error;
  } finally { clearTimeout(timer); }
  return async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  };
}

function browser(base) {
  let cookie = '';
  async function api(path, body, status = 200, method = body === undefined ? 'GET' : 'POST', headers = {}) {
    const response = await fetch(base + '/api' + path, { method,
      headers: { cookie, ...(body === undefined || Buffer.isBuffer(body) ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body) });
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = (response.headers.get('content-type') ?? '').includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, status, `${method} ${path} · ${data?.error ?? ''}`);
    return data;
  }
  return {
    api, cookie: () => cookie, state: () => api('/state'),
    action: async (name, data, status) => (await api('/actions/' + name, data, status ?? 200)).result,
    create: async (name, data, status) => (await api('/entities/' + name, data, status ?? 201)).result,
    edit: async (name, id, data, status) => (await api('/entities/' + name + '/' + id, data, status ?? 200, 'PUT')).result
  };
}

test('campaign end to end through HTTP, SQLite and Socket.IO', { timeout: 35000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'dnd-test-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let stop = async () => {};
  const sockets = [];
  t.after(async () => {
    for (const socket of sockets) socket.disconnect();
    await stop();
    rmSync(dir, { recursive: true, force: true });
  });
  stop = await start(dir, port);
  const dm = browser(base);
  const alice = browser(base);
  const bob = browser(base);
  const anonymous = browser(base);
  const resourceId = randomUUID();
  const spellId = randomUUID();
  let aliceId, bobId, charA, charB, item, image, combat, shop;

  await t.test('setup, authorization and character assignment', async () => {
    assert.equal((await anonymous.api('/session')).needsSetup, true);
    await anonymous.api('/state', undefined, 401);
    await dm.api('/setup', { name: 'Ведущий', secret: 'auth-test' }, 201);
    await anonymous.api('/setup', { secret: 'no-second-dm' }, 409);
    await anonymous.api('/login', { role: 'DM', secret: 'wrong' }, 401);
    const c = { ...blankCharacter(), name: 'Алиса', gold: 40, tempHp: 3,
      resources: [{ id: resourceId, name: 'Заряды', description: '', current: 2, max: 2 }],
      abilities: [{ id: spellId, name: 'Искра', description: '', type: 'Заклинание', formula: '1d4+1' }] };
    charA = await dm.create('characters', c);
    charB = await dm.create('characters', { ...blankCharacter(), name: 'Бор', gold: 40 });
    aliceId = await dm.action('player.save', { name: 'Алиса', pin: '1234', characterId: charA });
    bobId = await dm.action('player.save', { name: 'Бор', pin: '5678', characterId: charB });
    await alice.api('/login', { role: 'PLAYER', name: 'АЛИСА', secret: '1234' });
    await bob.api('/login', { role: 'PLAYER', name: 'Бор', secret: '5678' });
    const view = await alice.state();
    assert.equal(view.character.id, charA);
    assert.equal(view.dm, undefined);
    assert.equal(view.user.id, aliceId);
    await alice.edit('characters', charB, { hp: 0 }, 403);
    await alice.action('combat.create', { name: 'Нельзя' }, 403);
    await alice.api('/characters/' + charB + '/export', undefined, 403);
    await alice.api('/backup', {}, 403);
    await alice.api('/actions/roll', {}, 403, 'POST', { origin: 'https://other.invalid' });
    const check = new DatabaseSync(join(dir, 'database.sqlite'), { readOnly: true });
    assert.match(check.prepare("SELECT password FROM users WHERE id=?").get(aliceId).password, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
    check.close();
  });

  await t.test('Socket.IO reconnect, authenticated presence, live edits and dice visibility', async () => {
    const socket = io(base, { transports: ['websocket'], extraHeaders: { Cookie: alice.cookie() }, autoConnect: false });
    sockets.push(socket);
    const connected = once(socket, 'connect');
    socket.connect();
    await connected;
    assert.equal((await dm.state()).dm.players.find(p => p.id === aliceId).online, true);
    const changed = once(socket, 'state:changed');
    const attributes = { ...blankCharacter().attributes, str: 16 };
    await dm.edit('characters', charA, { attributes });
    await changed;
    assert.equal((await alice.state()).character.attributes.str, 16);
    const rolled = await alice.action('roll', { check: { type: 'attribute', value: 'str' }, label: 'Дверь', mode: 'advantage', result: 9999 });
    assert.equal(rolled.dice.length, 2);
    assert.ok(rolled.total >= 4 && rolled.total <= 23);
    assert.equal((await dm.state()).rolls[0].id, rolled.id);
    assert.equal((await bob.state()).rolls[0].id, rolled.id);
    await dm.action('roll', { check: { type: 'formula', value: '1d20' }, label: 'Скрытый ход', hidden: true, mode: 'normal' });
    assert.equal((await dm.state()).rolls[0].hidden, true);
    assert.equal((await bob.state()).rolls.some(r => r.hidden), false);
    assert.equal((await bob.state()).logs.some(l => l.text.includes('Скрытый ход')), false);
    const noCookie = io(base, { transports: ['websocket'], autoConnect: false, reconnection: false });
    sockets.push(noCookie);
    const refused = once(noCookie, 'connect_error');
    noCookie.connect();
    const [error] = await refused;
    assert.match(error.message, /Войдите/);
    socket.disconnect();
    const reconnection = once(socket, 'connect');
    socket.connect();
    await reconnection;
    assert.equal((await alice.state()).character.attributes.str, 16);
  });

  await t.test('inventory, atomic transfers, XP, inspiration, resources and abilities', async () => {
    item = await dm.create('items', plainItem);
    await dm.action('inventory.edit', { owner: charA, itemId: item, quantity: 3, add: false });
    await alice.action('inventory.equip', { itemId: item });
    assert.equal((await alice.state()).character.inventory[0].equipped, true);
    await alice.action('inventory.use', { itemId: item });
    await alice.action('party.item', { itemId: item, quantity: 1, deposit: true });
    assert.equal((await bob.state()).party.inventory[0].quantity, 1);
    await bob.action('party.item', { itemId: item, quantity: 2, deposit: false }, 400);
    assert.equal((await bob.state()).party.inventory[0].quantity, 1);
    await bob.action('party.item', { itemId: item, quantity: 1, deposit: false });
    await alice.action('party.gold', { quantity: 4, deposit: true });
    await bob.action('party.gold', { quantity: 4, deposit: false });
    assert.equal((await bob.state()).character.gold, 44);
    await dm.action('character.adjust', { ids: [charA, charB], key: 'xp', delta: 20, enabled: true });
    await dm.action('character.adjust', { ids: [charA], key: 'inspiration', delta: 0, enabled: true });
    assert.equal((await alice.state()).character.inspiration, true);
    await alice.action('inspiration.spend', {});
    await alice.action('resource.spend', { id: resourceId, quantity: 1 });
    await alice.action('resource.spend', { id: resourceId, quantity: 2 }, 400);
    const current = (await alice.state()).character;
    assert.equal(current.resources[0].current, 1);
    assert.equal(current.xp, 20);
    assert.equal(current.inspiration, false);
    assert.equal((await alice.action('ability.roll', { id: spellId })).formula, '1d4+1');
    assert.equal((await bob.state()).logs.some(l => l.text.includes('Заряды')), false);
  });

  await t.test('private letters, protected files, story, rewards and roll requests', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==', 'base64');
    const headers = { 'content-type': 'image/png', 'x-image-name': encodeURIComponent('Локация') };
    await dm.api('/images', Buffer.from('not-an-image'), 400, 'POST', headers);
    image = (await dm.api('/images', png, 201, 'POST', headers)).result;
    await alice.api('/images/' + image, undefined, 404);
    const letter = await dm.create('events', event('SECRET_LETTER', { name: 'Личное письмо', description: 'секрет-999', sender: 'Король', imageId: image, recipients: [aliceId] }));
    const letterRun = await dm.action('event.start', { id: letter });
    assert.equal((await alice.state()).events[0].data.description, 'секрет-999');
    assert.deepEqual(await alice.api('/images/' + image), png);
    assert.equal(JSON.stringify(await bob.state()).includes('секрет-999'), false);
    await bob.api('/images/' + image, undefined, 404);
    await dm.action('event.end', { id: letterRun });
    assert.equal((await alice.state()).events[0].endedAt !== null, true);
    const story = await dm.create('events', event('IMAGE', { name: 'Общая иллюстрация', imageId: image }));
    await dm.action('event.start', { id: story });
    assert.deepEqual(await bob.api('/images/' + image), png);
    await dm.api('/images/' + image, undefined, 409, 'DELETE');
    const reward = await dm.create('events', event('REWARD', { recipients: [bobId], reward: { itemId: item, quantity: 1, xp: 5, gold: 1, inspiration: true }}));
    await dm.action('event.start', { id: reward });
    assert.equal((await bob.state()).character.xp, 25);
    assert.equal((await bob.state()).character.inventory[0].quantity, 2);
    const request = await dm.create('events', event('ROLL_REQUEST', { recipients: [aliceId], check: { type: 'skill', value: 'perception' }, dc: 13 }));
    const reqId = await dm.action('event.start', { id: request });
    await bob.action('event.roll', { id: reqId }, 404);
    const result = await alice.action('event.roll', { id: reqId });
    assert.equal(result.dc, 13);
    await alice.action('event.roll', { id: reqId }, 404);
    assert.equal((await dm.state()).rolls[0].id, result.id);
    assert.equal((await bob.state()).rolls.some(r => r.id === result.id), false);
  });

  await t.test('shop access, simultaneous purchases and selling', async () => {
    const stock = [{ itemId: item, quantity: 1, buy: 4, sell: 2 }];
    shop = await dm.create('shops', { name: 'Торговец', description: '', imageId: null, stock });
    const trade = { shopId: shop, itemId: item, quantity: 1, sell: false, expectedPrice: 4 };
    await alice.action('shop.trade', trade, 403);
    const shopEvent = await dm.create('events', event('SHOP', { shopId: shop }));
    const run = await dm.action('event.start', { id: shopEvent });
    const response = await Promise.all([alice, bob].map(client => fetch(base + '/api/actions/shop.trade', {
      method: 'POST', body: JSON.stringify(trade), headers: { cookie: client.cookie(), 'content-type': 'application/json' }
    })));
    assert.deepEqual(response.map(r => r.status).sort(), [200, 409]);
    const winner = response[0].ok ? alice : bob;
    assert.equal((await winner.state()).stores[0].stock[0].quantity, 0);
    await dm.edit('shops', shop, { name: 'Торговец', description: 'старый редактор', imageId: null, stock, expectedStock: stock }, 409);
    await winner.action('shop.trade', { ...trade, sell: true, expectedPrice: 4 }, 409);
    const before = (await winner.state()).character.gold;
    await winner.action('shop.trade', { ...trade, sell: true, expectedPrice: 2 });
    assert.equal((await winner.state()).character.gold, before + 2);
    assert.equal((await alice.state()).stores[0].stock[0].quantity, 1);
    await dm.action('event.end', { id: run });
    await bob.action('shop.trade', trade, 403);
  });

  await t.test('combat duplicates have independent health, and players see their own HP only', async () => {
    const enemy = await dm.create('enemies', { name: 'Гоблин', imageId: null, maxHp: 8, armor: 12, initiative: 2,
      description: 'Страж', notes: 'attack-secret', attacks: [] });
    const clone = await dm.action('enemy.clone', { id: enemy });
    assert.notEqual(clone, enemy);
    combat = await dm.action('combat.create', { name: 'Дорога' });
    await dm.action('combat.add', { id: combat, enemyId: enemy, count: 2 });
    await dm.action('combat.add', { id: combat, characterId: charA, count: 1 });
    const encounter = (await dm.state()).dm.combats.find(c => c.id === combat);
    const [e1, e2, a] = encounter.participants;
    assert.deepEqual([e1.name, e2.name], ['Гоблин №1', 'Гоблин №2']);
    await dm.action('combat.order', { id: combat, participantId: e2.id, direction: -1 });
    await dm.action('combat.initiative', { id: combat, participantId: e1.id, value: 10 });
    await dm.action('combat.start', { id: combat });
    await dm.action('combat.hp', { id: combat, participantId: e1.id, mode: 'damage', quantity: 3, source: 'Тест' });
    await dm.action('combat.hp', { id: combat, participantId: a.id, mode: 'damage', quantity: 5, source: 'Тест' });
    const view = await alice.state();
    assert.equal(view.character.hp, 8);
    assert.equal(view.character.tempHp, 0);
    assert.equal(view.combat.participants.find(p => p.id === a.id).hp, 8);
    assert.equal(view.combat.participants.find(p => p.id === e1.id).hp, undefined);
    assert.equal(JSON.stringify(view).includes('attack-secret'), false);
    await alice.action('combat.enemyHp', { id: combat, visible: true }, 403);
    await dm.action('combat.enemyHp', { id: combat, visible: true });
    const revealed = await alice.state();
    const enemyView = revealed.combat.participants.find(p => p.id === e1.id);
    assert.equal(enemyView.hp, 5);
    assert.equal(enemyView.maxHp, 8);
    assert.equal(enemyView.tempHp, undefined);
    assert.equal(JSON.stringify(revealed).includes('attack-secret'), false);
    await dm.action('combat.enemyHp', { id: combat, visible: false });
    assert.equal((await alice.state()).combat.participants.find(p => p.id === e1.id).hp, undefined);
    assert.equal((await bob.state()).combat.participants.find(p => p.id === a.id).hp, undefined);
    const dmCombat = (await dm.state()).dm.combats[0];
    assert.equal(dmCombat.participants.find(p => p.id === e1.id).hp, 5);
    assert.equal(dmCombat.participants.find(p => p.id === e2.id).hp, 8);
    assert.equal((await dm.state()).dm.enemies.find(e => e.id === enemy).maxHp, 8);
    await dm.action('combat.undo', { id: combat });
    assert.equal((await alice.state()).character.hp, 10);
    await dm.action('combat.condition', { id: combat, participantId: a.id, label: 'Напуган', remove: false });
    assert.deepEqual((await alice.state()).combat.participants.find(p => p.id === a.id).conditions, ['Напуган']);
    await dm.action('combat.turn', { id: combat, direction: 1 });
    await dm.action('combat.turn', { id: combat, direction: 1 });
    assert.equal((await alice.state()).combat.turnId, a.id);
    assert.equal((await alice.state()).logs[0].type, 'turn');
    await dm.action('combat.turn', { id: combat, direction: 1 });
    assert.equal((await alice.state()).combat.round, 2);
    await dm.action('combat.end', { id: combat });
    const eventId = await dm.create('events', event('COMBAT', { combatId: combat, recipients: [aliceId] }));
    const run = await dm.action('event.start', { id: eventId });
    assert.equal((await bob.state()).combat, null);
    await dm.action('event.end', { id: run });
    assert.equal((await alice.state()).combat, null);
  });

  await t.test('export, validated import, backups and restart', async () => {
    const data = await dm.api('/characters/' + charA + '/export');
    assert.equal(data.schemaVersion, 1);
    assert.equal(data.character.imageId, null);
    assert.equal(JSON.stringify(data).includes('секрет-999'), false);
    await dm.action('character.import', { ...data, schemaVersion: 2 }, 400);
    await dm.action('character.import', { ...data, character: { ...data.character, hp: -3 } }, 400);
    const imported = await dm.action('character.import', {
      ...data,
      character: { ...data.character, imageId: '../../ignored.png' },
      inventory: data.inventory.map(row => ({ ...row, item: { ...row.item, imageId: 'https://ignored.invalid/image' } }))
    });
    const c = (await dm.state()).dm.characters.find(c => c.id === imported);
    assert.notEqual(imported, charA);
    assert.equal(c.imageId, null);
    assert.notEqual(c.resources[0].id, data.character.resources[0].id);
    assert.equal(c.inventory[0].quantity, data.inventory[0].quantity);
    assert.equal(c.inventory[0].equipped, data.inventory[0].equipped);
    assert.equal(c.inventory[0].item.name, data.inventory[0].item.name);
    await dm.api('/backup', {});
    const backups = join(dir, 'backups');
    const copy = join(backups, readdirSync(backups)[0]);
    assert.ok(existsSync(join(copy, 'database.sqlite')));
    assert.ok(existsSync(join(copy, 'uploads', image)));
    const snapshot = new DatabaseSync(join(copy, 'database.sqlite'), { readOnly: true });
    assert.equal(snapshot.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(snapshot.prepare('SELECT count(*) AS total FROM characters').get().total, 3);
    snapshot.close();
    for (const socket of sockets) socket.disconnect();
    await stop();
    stop = await start(dir, port);
    assert.equal((await alice.state()).character.id, charA);
    assert.equal((await alice.state()).character.xp, 20);
    assert.equal((await dm.state()).dm.characters.length, 3);
  });

  await t.test('adventure import preserves the campaign and leaves encounters and handouts pending', async () => {
    await anonymous.api('/adventures/most-potent-brew/guide', undefined, 401);
    await alice.api('/adventures/most-potent-brew/guide', undefined, 403);
    const guide = await dm.api('/adventures/most-potent-brew/guide');
    assert.match(guide.toString(), /А2, Б3, В1, Г4/);
    await alice.action('adventure.installMostPotentBrew', {}, 403);

    const duplicate = await dm.create('characters', { ...blankCharacter(), name: 'ЭЛИАН НОКТЭРН' });
    const first = await dm.create('characters', { ...blankCharacter(), name: 'Элиан Ноктэрн', hp: 3, gold: 6 });
    await dm.action('adventure.installMostPotentBrew', {}, 409);
    assert.equal((await dm.state()).dm.mostPotentBrewInstalled, false);
    assert.equal((await dm.state()).dm.characters.some(c => c.name === 'Круск'), false);
    await dm.edit('characters', duplicate, { name: 'Другой Элиан' });

    const before = await dm.state();
    const install = await dm.action('adventure.installMostPotentBrew', {});
    assert.deepEqual(install, { characters: 3, combats: 3 });
    await dm.action('adventure.installMostPotentBrew', {}, 409);
    const after = await dm.state();
    assert.equal(after.dm.mostPotentBrewInstalled, true);
    assert.equal(after.dm.characters.length, before.dm.characters.length + 2);
    assert.deepEqual(after.dm.characters.find(c => c.id === first), before.dm.characters.find(c => c.id === first));
    assert.deepEqual(after.party, before.party);
    assert.deepEqual(after.rolls, before.rolls);
    assert.deepEqual(after.events, before.events);
    assert.equal(after.combat, null);
    const monk = after.dm.characters.find(c => c.name.startsWith('Каэлен'));
    const barbarian = after.dm.characters.find(c => c.name === 'Круск');
    assert.equal(monk.skills.perception.proficient, true);
    assert.equal(monk.inventory.find(r => r.item.name === 'Дротик').quantity, 10);
    assert.equal(barbarian.hp, 14);
    assert.equal(barbarian.resources.find(r => r.name === 'Ярость').current, 2);
    assert.equal(barbarian.inventory.find(r => r.item.name === 'Метательное копьё').quantity, 4);
    assert.equal(barbarian.inventory.some(r => r.item.name === 'Зелье лечения'), false);
    const combats = after.dm.combats.filter(c => c.name.startsWith('Особо крепкое пиво'));
    assert.equal(combats.length, 3);
    assert.ok(combats.every(c => c.phase === 'draft' && c.participants.some(p => p.characterId === first)));
    assert.deepEqual(combats.map(c => c.participants.filter(p => p.enemyId).map(p => p.hp)), [[7, 7], [4, 4], [22]]);
    const drafts = after.dm.events.filter(e => e.name.startsWith('Особо крепкое пиво'));
    assert.equal(drafts.length, 21);
    const mosaic = drafts.find(e => e.name.includes('Четыре времени'));
    assert.ok(mosaic);
    assert.equal(JSON.stringify(await alice.state()).includes('Четыре времени'), false);
    await dm.action('event.start', { id: mosaic.id });
    const handout = (await alice.state()).events.find(e => e.eventId === mosaic.id);
    assert.match(handout.data.description, /На рассвете ветер/);
    assert.doesNotMatch(handout.data.description, /А2/);
  });

});
