import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { attributes, skills, type Character, type CharacterData, type Item, type ItemData,
  type WithId, type InventoryItem, type Player, type User, type State, type Roll, type Log,
  type EventData, type EventRun, type Shop, type Participant, type Combat, type Mode, type Check } from '../../shared/game.js';
import { amount } from '../../shared/schemas.js';
import { requireThat, resolveCheck, rollDice } from './rules.js';

type Row = Record<string, unknown>;
export type StoredCombat = Omit<Combat, 'canUndo'> & {
  recipients: string[] | null;
  undo: { id: string; hp: number; tempHp: number; afterHp: number; afterTempHp: number } | null;
};
type Table = 'characters' | 'items' | 'enemies' | 'shops' | 'combats' | 'events';
export const uuid = randomUUID;
export const mostPotentBrewKey = 'adventure:most-potent-brew';
const fromJson = <T>(value: unknown) => JSON.parse(String(value)) as T;
const now = () => new Date().toISOString();

export class Game {
  constructor(readonly db: DatabaseSync, readonly isOnline: (id: string) => boolean) {}

  hasMostPotentBrew() { return Boolean(this.get('SELECT key FROM settings WHERE key=?', mostPotentBrewKey)); }

  all(sql: string, ...args: SQLInputValue[]): Row[] { return this.db.prepare(sql).all(...args); }
  get(sql: string, ...args: SQLInputValue[]): Row | undefined { return this.db.prepare(sql).get(...args); }
  run(sql: string, ...args: SQLInputValue[]) { return this.db.prepare(sql).run(...args); }

  collection<T>(table: Table): WithId<T>[] {
    return this.all(`SELECT * FROM ${table} ORDER BY rowid`).map(row => ({
      ...fromJson<T>(row.data), id: String(row.id),
      ...(table === 'events' ? { createdAt: String(row.created_at) } : {})
    }));
  }

  entry<T>(table: Table, id: string): WithId<T> {
    const row = this.get(`SELECT data FROM ${table} WHERE id=?`, id);
    requireThat(row, 'Запись не найдена.', 404);
    return { ...fromJson<T>(row.data), id };
  }

  save(table: Table, data: object, id?: string): string {
    if (id) {
      requireThat(this.run(`UPDATE ${table} SET data=? WHERE id=?`, JSON.stringify(data), id).changes, 'Запись не найдена.', 404);
      return id;
    }
    const created = uuid();
    if (table === 'events') this.run('INSERT INTO events VALUES (?,?,?)', created, JSON.stringify(data), now());
    else this.run(`INSERT INTO ${table} (id,data) VALUES (?,?)`, created, JSON.stringify(data));
    return created;
  }

  player(id: string) {
    const row = this.get("SELECT id,name FROM users WHERE id=? AND role='PLAYER'", id);
    requireThat(row, 'Игрок не найден.', 404);
    return { id: String(row.id), name: String(row.name) };
  }

  players(): Player[] {
    return this.all("SELECT u.id,u.name,c.id AS character FROM users u LEFT JOIN characters c ON c.user_id=u.id WHERE u.role='PLAYER' ORDER BY u.name COLLATE NOCASE")
      .map(row => ({ id: String(row.id), name: String(row.name),
        characterId: row.character ? String(row.character) : null, online: this.isOnline(String(row.id)) }));
  }

  owned(userId: string): Character | null {
    const row = this.get('SELECT id,data FROM characters WHERE user_id=?', userId);
    return row ? this.character(String(row.id), fromJson<CharacterData>(row.data)) : null;
  }

  character(id: string, data: CharacterData = this.entry<CharacterData>('characters', id)): Character {
    return { ...data, id, inventory: this.inventory(id) };
  }

  writeCharacter(c: WithId<CharacterData> | Character) {
    const { id, inventory: _inventory, ...data } = c as WithId<CharacterData> & { inventory?: InventoryItem[] };
    this.save('characters', data, id);
  }

  owner(id: string): string | null {
    const row = this.get('SELECT user_id FROM characters WHERE id=?', id);
    return row?.user_id ? String(row.user_id) : null;
  }

  inventory(owner: string): InventoryItem[] {
    return this.all(`SELECT i.id,i.data,r.quantity,r.equipped FROM inventory_items r JOIN items i ON i.id=r.item_id
      WHERE r.owner=? ORDER BY r.rowid`, owner)
      .map(row => ({ item: { ...fromJson<ItemData>(row.data), id: String(row.id) },
        quantity: Number(row.quantity), equipped: Boolean(row.equipped) }));
  }

  inventoryRow(owner: string, itemId: string) {
    const row = this.get('SELECT quantity,equipped FROM inventory_items WHERE owner=? AND item_id=?', owner, itemId);
    return { quantity: Number(row?.quantity ?? 0), equipped: Boolean(row?.equipped) };
  }

  setQuantity(owner: string, itemId: string, quantity: number, equipped = this.inventoryRow(owner, itemId).equipped) {
    requireThat(amount.safeParse(quantity).success, 'Недостаточно предметов или превышен лимит.');
    this.entry<ItemData>('items', itemId);
    if (!quantity) {
      this.run('DELETE FROM inventory_items WHERE owner=? AND item_id=?', owner, itemId);
      return;
    }
    this.run(`INSERT INTO inventory_items VALUES (?,?,?,?,?) ON CONFLICT(owner,item_id)
      DO UPDATE SET quantity=excluded.quantity,equipped=excluded.equipped`,
    owner, owner === 'party' ? null : owner, itemId, quantity, Number(owner !== 'party' && equipped));
  }

  moveItem(from: string, to: string, itemId: string, quantity: number) {
    this.setQuantity(from, itemId, this.inventoryRow(from, itemId).quantity - quantity);
    this.setQuantity(to, itemId, this.inventoryRow(to, itemId).quantity + quantity);
  }

  partyGold() { return Number(this.get("SELECT value FROM settings WHERE key='partyGold'")?.value); }

  setPartyGold(value: number) {
    requireThat(amount.safeParse(value).success, 'Недостаточно золота или превышен лимит.');
    this.run("UPDATE settings SET value=? WHERE key='partyGold'", String(value));
  }

  changeCharacterValue(c: WithId<CharacterData>, key: 'gold' | 'xp', value: number) {
    requireThat(amount.safeParse(value).success, 'Недостаточно средств или превышен лимит.');
    c[key] = value;
    this.writeCharacter(c);
  }

  validateImage(imageId: string | null) {
    if (imageId) requireThat(this.get('SELECT id FROM images WHERE id=?', imageId), 'Изображение не найдено.', 404);
  }

  log(actor: string, type: string, text: string, visibility: Log['visibility'] = 'public',
    userId: string | null = null, roll: Roll | null = null) {
    this.run('INSERT INTO activity VALUES (?,?,?,?,?,?,?,?)', roll?.id ?? uuid(), roll?.time ?? now(), actor, type,
      text, visibility, userId, roll ? JSON.stringify(roll) : null);
  }

  roll(user: User, actor: string, check: Check, mode: Mode, label: string, hidden: boolean,
    character?: CharacterData, dc: number | null = null, privateRoll = false): Roll {
    const result = rollDice(resolveCheck(check, character), mode);
    const defaultLabel = check.type === 'formula' ? 'Бросок кубиков' : check.type === 'skill'
      ? skills[check.value] : (check.type === 'save' ? 'Спасбросок · ' : '') + attributes[check.value];
    const roll = { ...result, id: uuid(), actor, label: label || defaultLabel, hidden, time: now(), dc };
    this.log(actor, 'roll', `${roll.label} · ${roll.formula} = ${roll.total}`, hidden ? 'dm' : privateRoll ? 'private' : 'public', user.id, roll);
    return roll;
  }

  startEvent(eventId: string, data: EventData, recipients: string[]) {
    const id = uuid();
    this.run('INSERT INTO event_runs VALUES (?,?,?,?,NULL)', id, eventId, JSON.stringify(data), now());
    for (const recipient of recipients) this.run('INSERT INTO event_deliveries(run_id,user_id) VALUES (?,?)', id, recipient);
    return id;
  }

  events(user: User): EventRun[] {
    const isDM = user.role === 'DM';
    const rows = isDM ? this.all('SELECT * FROM event_runs ORDER BY rowid DESC') :
      this.all('SELECT e.*,d.responded FROM event_deliveries d JOIN event_runs e ON d.run_id=e.id WHERE d.user_id=? ORDER BY e.rowid DESC', user.id);
    return rows.map(row => {
      const data = fromJson<EventData>(row.data);
      const id = String(row.id);
      if (!isDM) data.recipients = null;
      return { id, eventId: String(row.event_id), data, startedAt: String(row.started_at),
        endedAt: row.ended_at ? String(row.ended_at) : null, responded: Boolean(row.responded),
        ...(isDM && data.type === 'ROLL_REQUEST' ? { responses: this.all('SELECT user_id FROM event_deliveries WHERE run_id=? AND responded=1', id).map(r => String(r.user_id)) } : {}) };
    });
  }

  storeIsOpen(userId: string, shopId: string) {
    return Boolean(this.get(`SELECT 1 FROM event_runs e JOIN event_deliveries d ON d.run_id=e.id
      WHERE d.user_id=? AND e.ended_at IS NULL AND json_extract(e.data,'$.type')='SHOP' AND json_extract(e.data,'$.shopId')=?`, userId, shopId));
  }

  activeCombat(): StoredCombat | null {
    const row = this.get("SELECT id,data FROM combats WHERE json_extract(data,'$.phase')='active' LIMIT 1");
    return row ? { ...fromJson<StoredCombat>(row.data), id: String(row.id) } : null;
  }

  participant(p: Participant): Participant {
    if (!p.characterId) return p;
    const c = this.entry<CharacterData>('characters', p.characterId);
    return { ...p, name: c.name, imageId: c.imageId, hp: c.hp, maxHp: c.maxHp, tempHp: c.tempHp, armor: c.armor };
  }

  state(user: User): State {
    const isDM = user.role === 'DM';
    const character = isDM ? null : this.owned(user.id);
    const party = { gold: this.partyGold(), inventory: this.inventory('party') };
    const activityWhere = isDM ? '' : " WHERE (visibility='public' OR (visibility='private' AND user_id=?))";
    const args = isDM ? [] : [user.id];
    const logs = this.all(`SELECT id,time,actor,type,text,visibility FROM activity${activityWhere} ORDER BY rowid DESC LIMIT 300`, ...args) as Log[];
    const rolls = this.all(`SELECT roll FROM activity${activityWhere ? activityWhere + ' AND' : ' WHERE'} roll IS NOT NULL ORDER BY rowid DESC LIMIT 150`, ...args)
      .map(row => fromJson<Roll>(row.roll));
    const events = this.events(user);
    const shopIds = [...new Set(events.filter(e => !e.endedAt && e.data.type === 'SHOP').map(e => e.data.shopId!))];
    const stores = shopIds.map(id => this.entry<Shop>('shops', id));
    const storeItems = [...new Set(stores.flatMap(s => s.stock.map(r => r.itemId)))].map(id => this.entry<ItemData>('items', id));
    const active = this.activeCombat();
    const combat = active && (isDM || active.recipients === null || active.recipients.includes(user.id)) ? {
      id: active.id, name: active.name, phase: active.phase, round: active.round, turnId: active.turnId,
      participants: active.participants.map(p => {
        const { id, name, initiative, hp, maxHp, tempHp, conditions } = this.participant(p);
        const ownCharacter = p.characterId && p.characterId === character?.id;
        return { id, name, initiative,
          ...(ownCharacter ? { hp, maxHp, tempHp, conditions } : {}),
          ...(p.enemyId && active.showEnemyHp ? { hp, maxHp } : {})
        };
      })
    } : null;
    const state: State = { user, character, party, rolls, logs, events, stores, storeItems, combat };
    if (isDM) state.dm = {
      mostPotentBrewInstalled: this.hasMostPotentBrew(),
      players: this.players(), characters: this.collection<CharacterData>('characters').map(c => this.character(c.id, c)),
      items: this.collection('items'), images: this.all('SELECT id,name FROM images ORDER BY rowid DESC') as { id: string; name: string }[],
      enemies: this.collection('enemies'), shops: this.collection('shops'), events: this.collection('events'),
      combats: this.collection<StoredCombat>('combats').map(({ id, name, phase, round, turnId, participants, undo, showEnemyHp }) =>
        ({ id, name, phase, round, turnId, participants: participants.map(p => this.participant(p)), canUndo: Boolean(undo), showEnemyHp: showEnemyHp ?? false }))
    };
    return state;
  }

  canSeeImage(user: User, id: string) {
    if (user.role === 'DM') return true;
    const character = this.owned(user.id);
    if (character?.imageId === id || character?.inventory.some(row => row.item.imageId === id) || this.inventory('party').some(row => row.item.imageId === id)) return true;
    const events = this.events(user);
    if (events.some(e => e.data.imageId === id)) return true;
    return events.some(e => {
      if (e.endedAt || e.data.type !== 'SHOP' || !e.data.shopId) return false;
      const shop = this.entry<Shop>('shops', e.data.shopId);
      return shop.imageId === id || shop.stock.some(row => this.entry<Item>('items', row.itemId).imageId === id);
    });
  }

  imageInUse(id: string) {
    for (const table of ['characters', 'items', 'enemies', 'shops', 'events', 'event_runs'] as const) {
      if (this.get(`SELECT 1 FROM ${table} WHERE json_extract(data,'$.imageId')=? LIMIT 1`, id)) return true;
    }
    return this.all('SELECT data FROM combats').some(row => fromJson<StoredCombat>(row.data).participants.some(p => p.imageId === id));
  }
}
