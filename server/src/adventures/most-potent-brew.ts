import type { CharacterData, EventData, ItemData, User } from '../../../shared/game.js';
import { character, enemy, event, item } from '../../../shared/schemas.js';
import { combatAction } from '../combat.js';
import { mostPotentBrewKey, type Game } from '../game.js';
import { requireThat } from '../rules.js';
import { brewHeroes } from './brew-heroes.js';
import { brewEnemies, checks, handouts, scenes } from './brew-scenes.js';

const prefix = 'Особо крепкое пиво';

// Called inside the game action's transaction. All campaign records load together.
export function installMostPotentBrew(game: Game, actor: User) {
  requireThat(!game.hasMostPotentBrew(), 'Приключение уже загружено в эту кампанию.', 409);

  const normalize = (name: string) => name.trim().normalize('NFC').toLocaleLowerCase('ru');
  const existingCharacters = game.collection<CharacterData>('characters');

  const equipment = new Map(game.collection<ItemData>('items').map(i => [i.name, i.id]));
  function addItem(name: string, category: ItemData['category'], description: string) {
    const existing = equipment.get(name);
    if (existing) return existing;
    const id = game.save('items', item.parse({ name, description, category, imageId: null, rarity: 'Обычный', price: 0, weight: 0,
      equippable: category === 'Оружие', consumable: category === 'Зелье' }));
    equipment.set(name, id);
    return id;
  }

  const characterIds = brewHeroes().map(({ sheet, gear }) => {
    const matches = existingCharacters.filter(c => normalize(c.name) === normalize(sheet.name));
    requireThat(matches.length < 2, `Найдено несколько листов «${sheet.name}». Уточните имена перед загрузкой приключения.`, 409);
    if (matches[0]) return matches[0].id;
    const id = game.save('characters', character.parse(sheet));
    for (const [name, category, description, quantity = 1] of gear)
      game.setQuantity(id, addItem(name, category, description), quantity);
    return id;
  });
  addItem('Зелье лечения', 'Зелье', 'Восстанавливает 2d4+2 HP.');
  for (const [name, text] of handouts.slice(1, 5)) addItem(name, 'Квестовый предмет', text);
  addItem('Расписка Борина', 'Квестовый предмет', 'Расписка об оплате после выполнения работы. Впишите согласованную сумму.');

  function draft(name: string, description: string, fields: Partial<EventData> = {}) {
    game.save('events', event.parse({
      type: 'STORY', name: `${prefix} · ${name}`, description, imageId: null, recipients: null,
      sender: '', shopId: null, combatId: null, reward: { itemId: null, quantity: 1, gold: 0, xp: 0, inspiration: false },
      check: { type: 'formula', value: '1d20' }, dc: null, ...fields
    }));
  }
  for (const [name, text] of scenes) draft(name, text);
  for (const [name, text] of handouts) draft(name, text);
  for (const [name, check, dc] of checks) draft('Проверка · ' + name, '', { type: 'ROLL_REQUEST', check, dc });

  for (const [index, count, template] of [[1, 2, brewEnemies[0]], [3, 2, brewEnemies[1]], [5, 1, brewEnemies[2]]] as const) {
    const enemyId = game.save('enemies', enemy.parse(template));
    const [sceneName] = scenes[index];
    const combatId = combatAction(game, actor, 'combat.create', { name: `${prefix} · ${sceneName}` })!;
    for (const characterId of characterIds) combatAction(game, actor, 'combat.add', { id: combatId, characterId, count: 1 });
    combatAction(game, actor, 'combat.add', { id: combatId, enemyId, count });
  }

  game.run('INSERT INTO settings (key,value) VALUES (?,?)', mostPotentBrewKey, '1');
  game.log(actor.name, 'event', `${prefix} · старт в таверне. Герои знакомы, задание ещё не принято. Зелья и улики не выданы.`, 'dm');
  return { characters: characterIds.length, combats: 3 };
}
