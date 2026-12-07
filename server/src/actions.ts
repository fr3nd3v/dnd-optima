import { z } from 'zod';
import type { CharacterData, EventData, ItemData, ShopData, User, WithId } from '../../shared/game.js';
import { ability, adjustment, amount, character, characterFile, check, enemy, event, id,
  item, name, positive, possibleId, resource, rollMode, shop } from '../../shared/schemas.js';
import { loginName, passwordHash } from './auth.js';
import { transaction } from './database.js';
import { Game, uuid } from './game.js';
import { requireThat } from './rules.js';
import { installMostPotentBrew } from './adventures/most-potent-brew.js';
import { combatAction } from './combat.js';

const pin = z.string().regex(/^\d{4,12}$/, 'PIN должен содержать от 4 до 12 цифр.');
const targets = z.array(id).min(1).max(100);

export function saveEntity(game: Game, actor: User, kind: string, value: unknown, entityId?: string) {
  requireThat(actor.role === 'DM', 'Доступно только мастеру.', 403);
  return transaction(game.db, () => {
    switch (kind) {
      case 'characters': {
        const current = entityId ? game.entry<CharacterData>('characters', entityId) : undefined;
        const patch = entityId ? z.object(character.shape).partial().parse(value) : undefined;
        const c = character.parse(current ? { ...current, ...patch } : value);
        game.validateImage(c.imageId);
        if (entityId) {
          const previous = game.entry<CharacterData>('characters', entityId);
          const owner = game.owner(entityId);
          if (previous.hp !== c.hp || previous.tempHp !== c.tempHp || previous.maxHp !== c.maxHp)
            game.log(actor.name, 'hp', `${c.name} · HP ${previous.hp} → ${c.hp}/${c.maxHp}, временные HP ${c.tempHp}`, owner ? 'private' : 'dm', owner);
          if (previous.xp !== c.xp) game.log(actor.name, 'xp', `${c.name} · Опыт ${previous.xp} → ${c.xp}`, owner ? 'private' : 'dm', owner);
          if (previous.inspiration !== c.inspiration) game.log(actor.name, 'inspiration', `${c.name} · ${c.inspiration ? 'Получено вдохновение' : 'Вдохновение снято'}`, owner ? 'private' : 'dm', owner);
        }
        return game.save(kind, c, entityId);
      }
      case 'items': {
        const data = item.parse(value);
        game.validateImage(data.imageId);
        const saved = game.save(kind, data, entityId);
        if (!data.equippable) game.run('UPDATE inventory_items SET equipped=0 WHERE item_id=?', saved);
        return saved;
      }
      case 'enemies': {
        const data = enemy.parse(value);
        game.validateImage(data.imageId);
        return game.save(kind, data, entityId);
      }
      case 'shops': {
        const data = shop.parse(value);
        const expected = z.object({ expectedStock: shop.shape.stock.optional() }).parse(value).expectedStock;
        if (entityId && expected) {
          requireThat(JSON.stringify(game.entry<ShopData>('shops', entityId).stock) === JSON.stringify(expected),
            'Ассортимент изменился. Откройте редактор заново.', 409);
        }
        game.validateImage(data.imageId);
        for (const row of data.stock) game.entry<ItemData>('items', row.itemId);
        return game.save(kind, data, entityId);
      }
      case 'events': {
        const data = event.parse(value);
        game.validateImage(data.imageId);
        for (const recipient of data.recipients ?? []) game.player(recipient);
        if (data.type === 'SHOP') game.entry('shops', data.shopId!);
        if (data.type === 'COMBAT') game.entry('combats', data.combatId!);
        if (data.type === 'REWARD' && data.reward.itemId) game.entry('items', data.reward.itemId);
        return game.save(kind, data, entityId);
      }
      default: requireThat(false, 'Раздел не найден.', 404);
    }
  });
}

function updateResource(game: Game, actor: User, c: WithId<CharacterData>, resourceId: string, mode: 'remove' | 'restore' | 'spend', count = 0) {
  const resource = c.resources.find(r => r.id === resourceId);
  requireThat(resource, 'Ресурс не найден.', 404);
  if (mode === 'remove') c.resources = c.resources.filter(r => r.id !== resourceId);
  if (mode === 'restore') resource.current = resource.max;
  if (mode === 'spend') {
    requireThat(resource.current >= count, 'Недостаточно ресурса.');
    resource.current -= count;
  }
  game.writeCharacter(c);
  const owner = game.owner(c.id);
  game.log(actor.name, 'resource', `${c.name} · ${resource.name} · ${mode === 'remove' ? 'удалён' : resource.current + '/' + resource.max}`, owner ? 'private' : 'dm', owner);
}

function launchEvent(game: Game, actor: User, eventId: string) {
  const { id: _id, ...data } = game.entry<EventData>('events', eventId);
  const recipients = [...new Set(data.recipients ?? game.players().map(p => p.id))];
  for (const recipient of recipients) game.player(recipient);
  requireThat(recipients.length > 0, 'Сначала создайте игрока.');
  const prior = game.get('SELECT id FROM event_runs WHERE event_id=? AND ended_at IS NULL', eventId);
  requireThat(!prior, 'Сначала завершите предыдущий запуск события.', 409);
  if (data.type === 'ROLL_REQUEST' && data.check.type !== 'formula')
    requireThat(recipients.every(id => game.owned(id)), 'Для проверок назначьте персонажей всем получателям.');
  if (data.type === 'REWARD') {
    const { itemId, quantity, xp, gold, inspiration } = data.reward;
    for (const id of recipients) {
      const c = game.owned(id);
      requireThat(c, 'Для награды назначьте персонажей всем получателям.');
      if (itemId) game.setQuantity(c.id, itemId, game.inventoryRow(c.id, itemId).quantity + quantity);
      if (gold) game.changeCharacterValue(c, 'gold', c.gold + gold);
      if (xp) {
        game.changeCharacterValue(c, 'xp', c.xp + xp);
        game.log(actor.name, 'xp', `${c.name} · Получено ${xp} XP`, 'private', id);
      }
      if (inspiration && !c.inspiration) {
        c.inspiration = true;
        game.writeCharacter(c);
        game.log(actor.name, 'inspiration', `${c.name} · Получено вдохновение`, 'private', id);
      }
    }
  }
  const run = game.startEvent(eventId, data, recipients);
  if (data.type === 'COMBAT') combatAction(game, actor, 'combat.start', { id: data.combatId }, recipients);
  game.log(actor.name, 'event', `Запущено · ${data.name}`, 'dm');
  if (data.type !== 'SECRET_LETTER') for (const id of recipients) game.log(actor.name, 'event', `Запущено · ${data.name}`, 'private', id);
  return run;
}

function endEvent(game: Game, actor: User, runId: string) {
  const run = game.events(actor).find(r => r.id === runId);
  requireThat(run && !run.endedAt, 'Активное событие не найдено.', 404);
  game.run("UPDATE event_runs SET ended_at=? WHERE id=?", new Date().toISOString(), runId);
  if (run.data.type === 'COMBAT' && game.activeCombat()?.id === run.data.combatId)
    combatAction(game, actor, 'combat.end', { id: run.data.combatId });
  game.log(actor.name, 'event', `Завершено · ${run.data.name}`, 'dm');
  if (run.data.type !== 'SECRET_LETTER') {
    for (const row of game.all('SELECT user_id FROM event_deliveries WHERE run_id=?', runId))
      game.log(actor.name, 'event', `Завершено · ${run.data.name}`, 'private', String(row.user_id));
  }
}

function playerAction(game: Game, user: User, action: string, input: unknown) {
  const character = game.owned(user.id);
  if (action === 'roll') {
    const data = z.object({ check, mode: rollMode, label: z.string().max(100) }).parse(input);
    return game.roll(user, character?.name ?? user.name, data.check, data.mode, data.label, false, character ?? undefined);
  }
  if (action === 'event.roll') {
    const { id: runId } = z.object({ id }).parse(input);
    const run = game.events(user).find(r => r.id === runId);
    requireThat(run?.data.type === 'ROLL_REQUEST' && !run.endedAt && !run.responded, 'Запрос броска недоступен.', 404);
    const roll = game.roll(user, character?.name ?? user.name, run.data.check, 'normal', run.data.name, false,
      character ?? undefined, run.data.dc, true);
    game.run('UPDATE event_deliveries SET responded=1 WHERE run_id=? AND user_id=?', runId, user.id);
    return roll;
  }
  const c = character;
  requireThat(c, 'Мастер ещё не назначил персонажа.', 403);
  switch (action) {
    case 'inspiration.spend':
      requireThat(c.inspiration, 'У персонажа нет вдохновения.');
      c.inspiration = false;
      game.writeCharacter(c);
      game.log(c.name, 'inspiration', 'Вдохновение потрачено.', 'private', user.id);
      return;
    case 'resource.spend': {
      const data = z.object({ id, quantity: positive }).parse(input);
      return updateResource(game, user, c, data.id, 'spend', data.quantity);
    }
    case 'ability.roll': {
      const value = z.object({ id }).parse(input);
      const ability = c.abilities.find(a => a.id === value.id);
      requireThat(ability?.formula, 'У способности нет формулы.');
      return game.roll(user, c.name, { type: 'formula', value: ability.formula }, 'normal', ability.name, false);
    }
    case 'inventory.equip':
    case 'inventory.use': {
      const { itemId } = z.object({ itemId: id }).parse(input);
      const item = game.entry<ItemData>('items', itemId);
      const row = game.inventoryRow(c.id, itemId);
      requireThat(row.quantity > 0, 'Предмета нет в инвентаре.');
      const equip = action === 'inventory.equip';
      requireThat(equip ? item.equippable : item.consumable, 'Действие недоступно для этого предмета.');
      game.setQuantity(c.id, itemId, row.quantity - Number(!equip), equip ? !row.equipped : row.equipped);
      game.log(c.name, 'inventory', `${equip ? row.equipped ? 'Снято' : 'Экипировано' : 'Использовано'} · ${item.name}`, 'private', user.id);
      return;
    }
    case 'party.item': {
      const { itemId, quantity, deposit } = z.object({ itemId: id, quantity: positive, deposit: z.boolean() }).parse(input);
      const item = game.entry<ItemData>('items', itemId);
      game.moveItem(deposit ? c.id : 'party', deposit ? 'party' : c.id, itemId, quantity);
      game.log(c.name, 'party', `${deposit ? 'В общую сумку' : 'Из общей сумки'} · ${item.name} × ${quantity}`);
      return;
    }
    case 'party.gold': {
      const { quantity, deposit } = z.object({ quantity: positive, deposit: z.boolean() }).parse(input);
      const change = deposit ? quantity : -quantity;
      game.changeCharacterValue(c, 'gold', c.gold - change);
      game.setPartyGold(game.partyGold() + change);
      game.log(c.name, 'party', `${deposit ? 'В общий кошелёк' : 'Из общего кошелька'} · ${quantity} зм.`);
      return;
    }
    case 'shop.trade': {
      const { shopId, itemId, quantity, sell, expectedPrice } = z.object({ shopId: id, itemId: id, quantity: positive, sell: z.boolean(), expectedPrice: amount.optional() }).parse(input);
      requireThat(game.storeIsOpen(user.id, shopId), 'Магазин закрыт.', 403);
      const shop = game.entry<ShopData>('shops', shopId);
      const row = shop.stock.find(r => r.itemId === itemId);
      requireThat(row && (!sell || row.sell !== null), 'Товар недоступен.');
      const delta = sell ? quantity : -quantity;
      const price = sell ? row.sell! : row.buy;
      requireThat(expectedPrice === undefined || expectedPrice === price, 'Цена изменилась. Откройте сделку заново.', 409);
      requireThat(amount.safeParse(row.quantity + delta).success, 'Недостаточно товара или превышен лимит.', 409);
      requireThat(amount.safeParse(price * quantity).success, 'Сумма превышает лимит.');
      game.changeCharacterValue(c, 'gold', c.gold + price * delta);
      game.setQuantity(c.id, itemId, game.inventoryRow(c.id, itemId).quantity - delta);
      row.quantity += delta;
      game.save('shops', shop, shop.id);
      const item = game.entry<ItemData>('items', itemId);
      game.log(c.name, 'trade', `${sell ? 'Продано' : 'Куплено'} · ${item.name} × ${quantity} за ${price * quantity} зм.`, 'private', user.id);
      return;
    }
    default: requireThat(false, 'Действие доступно только мастеру.', 403);
  }
}

function dmAction(game: Game, actor: User, action: string, input: unknown) {
  switch (action) {
    case 'adventure.installMostPotentBrew':
      return installMostPotentBrew(game, actor);
    case 'player.save': {
      const data = z.object({ id: id.optional(), name, pin: pin.optional(), characterId: possibleId }).parse(input);
      const login = 'p:' + loginName(data.name);
      const duplicate = game.get('SELECT id FROM users WHERE login=?', login);
      requireThat(!duplicate || duplicate.id === data.id, 'Имя игрока уже занято.', 409);
      const playerId = data.id ?? uuid();
      if (data.id) {
        game.player(data.id);
        game.run('UPDATE users SET name=?,login=? WHERE id=?', data.name, login, data.id);
        if (data.pin) {
          game.run('UPDATE users SET password=? WHERE id=?', passwordHash(data.pin), data.id);
          game.run('DELETE FROM sessions WHERE user_id=?', data.id);
        }
      } else {
        requireThat(data.pin, 'Укажите PIN игрока.');
        game.run("INSERT INTO users VALUES (?,'PLAYER',?,?,?)", playerId, data.name, login, passwordHash(data.pin));
      }
      if (data.characterId) {
        game.entry('characters', data.characterId);
        const owner = game.owner(data.characterId);
        requireThat(!owner || owner === playerId, 'У этого персонажа уже есть игрок.', 409);
      }
      game.run('UPDATE characters SET user_id=NULL WHERE user_id=?', playerId);
      if (data.characterId) game.run('UPDATE characters SET user_id=? WHERE id=?', playerId, data.characterId);
      return playerId;
    }
    case 'character.adjust': {
      const data = z.object({ ids: targets, key: z.enum(['gold', 'xp', 'inspiration']), delta: adjustment, enabled: z.boolean() }).parse(input);
      for (const id of new Set(data.ids)) {
        const c = game.entry<CharacterData>('characters', id);
        const owner = game.owner(id);
        if (data.key === 'inspiration') {
          if (c.inspiration === data.enabled) continue;
          c.inspiration = data.enabled;
          game.writeCharacter(c);
          game.log(actor.name, 'inspiration', `${c.name} · ${data.enabled ? 'Получено вдохновение' : 'Вдохновение снято'}`, owner ? 'private' : 'dm', owner);
        } else {
          game.changeCharacterValue(c, data.key, c[data.key] + data.delta);
          const label = data.key === 'xp' ? 'XP' : 'зм.';
          game.log(actor.name, data.key, `${c.name} · ${data.delta > 0 ? '+' : ''}${data.delta} ${label}`, owner ? 'private' : 'dm', owner);
        }
      }
      return;
    }
    case 'character.import': {
      const file = characterFile.parse(input);
      const c = file.character;
      c.imageId = null;
      c.resources = c.resources.map(r => ({ ...r, id: uuid() }));
      c.abilities = c.abilities.map(a => ({ ...a, id: uuid() }));
      const characterId = game.save('characters', c);
      for (const row of file.inventory) {
        const itemId = game.save('items', { ...row.item, imageId: null });
        game.setQuantity(characterId, itemId, row.quantity, row.equipped && row.item.equippable);
      }
      return characterId;
    }
    case 'character.resource': {
      const data = z.object({ characterId: id, resource, existing: z.boolean(), expectedCurrent: amount.optional() }).parse(input);
      const c = game.entry<CharacterData>('characters', data.characterId);
      const previous = c.resources.find(r => r.id === data.resource.id);
      requireThat(data.existing === Boolean(previous) && (data.expectedCurrent === undefined || data.expectedCurrent === previous?.current),
        'Ресурс изменился. Откройте редактор заново.', 409);
      c.resources = character.shape.resources.parse([...c.resources.filter(r => r.id !== data.resource.id), data.resource]);
      game.writeCharacter(c);
      const owner = game.owner(c.id);
      game.log(actor.name, 'resource', `${c.name} · ${data.resource.name} · ${data.resource.current}/${data.resource.max}`, owner ? 'private' : 'dm', owner);
      return;
    }
    case 'character.resourceChange': {
      const data = z.object({ characterId: id, resourceId: id, mode: z.enum(['remove', 'restore']) }).parse(input);
      return updateResource(game, actor, game.entry('characters', data.characterId), data.resourceId, data.mode);
    }
    case 'character.ability': {
      const data = z.object({ characterId: id, ability }).parse(input);
      const c = game.entry<CharacterData>('characters', data.characterId);
      c.abilities = character.shape.abilities.parse([...c.abilities.filter(a => a.id !== data.ability.id), data.ability]);
      game.writeCharacter(c);
      return;
    }
    case 'character.abilityRemove': {
      const data = z.object({ characterId: id, abilityId: id }).parse(input);
      const c = game.entry<CharacterData>('characters', data.characterId);
      c.abilities = c.abilities.filter(a => a.id !== data.abilityId);
      game.writeCharacter(c);
      return;
    }
    case 'inventory.edit': {
      const data = z.object({ owner: id.or(z.literal('party')), itemId: id, quantity: amount, add: z.boolean() }).parse(input);
      const target = data.owner === 'party' ? null : game.entry<CharacterData>('characters', data.owner);
      const item = game.entry<ItemData>('items', data.itemId);
      const quantity = data.quantity + (data.add ? game.inventoryRow(data.owner, data.itemId).quantity : 0);
      game.setQuantity(data.owner, data.itemId, quantity);
      const owner = target ? game.owner(target.id) : null;
      game.log(actor.name, target ? 'inventory' : 'party', `${target?.name ?? 'Общая сумка'} · ${item.name} × ${quantity}`,
        target ? owner ? 'private' : 'dm' : 'public', owner);
      return;
    }
    case 'party.setGold': {
      const { gold } = z.object({ gold: amount }).parse(input);
      game.setPartyGold(gold);
      game.log(actor.name, 'party', `Общий кошелёк · ${gold} зм.`);
      return;
    }
    case 'enemy.clone': {
      const data = z.object({ id }).parse(input);
      const source = game.entry<z.infer<typeof enemy>>('enemies', data.id);
      return game.save('enemies', enemy.parse({ ...source, name: source.name.slice(0, 90) + ' (копия)' }));
    }
    case 'event.start':
      return launchEvent(game, actor, z.object({ id }).parse(input).id);
    case 'event.end':
      return endEvent(game, actor, z.object({ id }).parse(input).id);
    case 'roll': {
      const data = z.object({ check, mode: rollMode, label: z.string().max(100), hidden: z.boolean().default(false), characterId: possibleId.default(null) }).parse(input);
      const c = data.characterId ? game.entry<CharacterData>('characters', data.characterId) : undefined;
      return game.roll(actor, c?.name ?? actor.name, data.check, data.mode, data.label, data.hidden, c);
    }
    default:
      if (action.startsWith('combat.')) return combatAction(game, actor, action, input);
      requireThat(false, 'Неизвестное действие.', 404);
  }
}

export function gameAction(game: Game, actor: User, action: string, input: unknown) {
  return transaction(game.db, () => actor.role === 'DM'
    ? dmAction(game, actor, action, input) : playerAction(game, actor, action, input));
}
