import type { z } from 'zod';
import type { character, characterFile, check, enemy, event, item, rollMode, shop } from './schemas.js';

export const attributes = {
  str: 'Сила', dex: 'Ловкость', con: 'Телосложение',
  int: 'Интеллект', wis: 'Мудрость', cha: 'Харизма'
} as const;
export const skills = {
  athletics: 'Атлетика', acrobatics: 'Акробатика', sleight: 'Ловкость рук',
  stealth: 'Скрытность', arcana: 'Магия', history: 'История',
  investigation: 'Расследование', nature: 'Природа', religion: 'Религия',
  animal: 'Уход за животными', insight: 'Проницательность', medicine: 'Медицина',
  perception: 'Восприятие', survival: 'Выживание', deception: 'Обман',
  intimidation: 'Запугивание', performance: 'Выступление', persuasion: 'Убеждение'
} as const;
export const skillAttributes: Record<keyof typeof skills, keyof typeof attributes> = {
  athletics: 'str', acrobatics: 'dex', sleight: 'dex', stealth: 'dex', arcana: 'int',
  history: 'int', investigation: 'int', nature: 'int', religion: 'int', animal: 'wis',
  insight: 'wis', medicine: 'wis', perception: 'wis', survival: 'wis', deception: 'cha',
  intimidation: 'cha', performance: 'cha', persuasion: 'cha'
};

export const categories = ['Оружие', 'Броня', 'Зелье', 'Расходник', 'Артефакт', 'Квестовый предмет', 'Обычный предмет', 'Другое'] as const;
export const rarities = ['Обычный', 'Необычный', 'Редкий', 'Очень редкий', 'Легендарный', 'Уникальный'] as const;
export const abilityTypes = ['Способность', 'Заклинание', 'Пассивный эффект', 'Другое'] as const;
export const eventTypes = {
  IMAGE: 'Изображение', STORY: 'Сюжетное событие', SHOP: 'Магазин', COMBAT: 'Сражение',
  REWARD: 'Награда', ROLL_REQUEST: 'Запрос броска', SECRET_LETTER: 'Секретное письмо'
} as const;
export const modifier = (score: number) => Math.floor((score - 10) / 2);
export const signed = (n: number) => n >= 0 ? '+' + n : String(n);
export const formulaPattern = /^([1-9]\d?)d(100|20|12|10|8|6|4)([+-]\d{1,4})?$/i;

export type Check = z.infer<typeof check>;
export type Mode = z.infer<typeof rollMode>;
export type CharacterData = z.infer<typeof character>;
export type ItemData = z.infer<typeof item>;
export type ShopData = z.infer<typeof shop>;
export type EnemyData = z.infer<typeof enemy>;
export type EventData = z.infer<typeof event>;
export type CharacterFile = z.infer<typeof characterFile>;
export type WithId<T> = T & { id: string };
export type Character = WithId<CharacterData> & { inventory: InventoryItem[] };
export type Item = WithId<ItemData>;
export type InventoryItem = { item: Item; quantity: number; equipped: boolean };
export type Shop = WithId<ShopData>;
export type Enemy = WithId<EnemyData>;
export type EventDraft = WithId<EventData> & { createdAt: string };
export type EventRun = {
  id: string; eventId: string; data: EventData; startedAt: string; endedAt: string | null;
  responded: boolean; responses?: string[];
};
export type Player = { id: string; name: string; characterId: string | null; online: boolean };
export type User = { id: string; name: string; role: 'DM' | 'PLAYER' };
export type Picture = { id: string; name: string };
export type Roll = { id: string; time: string; actor: string; label: string; formula: string;
  dice: number[]; kept: number; modifier: number; total: number; mode: Mode; hidden: boolean; dc: number | null };
export type Log = { id: string; time: string; type: string; actor: string; text: string; visibility: 'public' | 'private' | 'dm' };
export type Participant = {
  id: string; characterId: string | null; enemyId: string | null; name: string; initiative: number;
  initiativeBonus: number; imageId: string | null; hp: number; maxHp: number; tempHp: number;
  armor: number; description: string; notes: string; attacks: EnemyData['attacks']; conditions: string[];
};
export type Combat = { id: string; name: string; phase: 'draft' | 'active' | 'ended'; round: number;
  turnId: string | null; participants: Participant[]; canUndo?: boolean; showEnemyHp?: boolean };
export type VisibleParticipant = Pick<Participant, 'id' | 'name' | 'initiative'> & Partial<Pick<Participant, 'hp' | 'maxHp' | 'tempHp' | 'conditions'>>;
export type VisibleCombat = Omit<Combat, 'participants'> & { participants: VisibleParticipant[] };
export type State = {
  user: User; character: Character | null; party: { gold: number; inventory: InventoryItem[] };
  rolls: Roll[]; logs: Log[]; events: EventRun[]; stores: Shop[]; storeItems: Item[];
  combat: VisibleCombat | null;
  dm?: { mostPotentBrewInstalled: boolean; players: Player[]; characters: Character[]; items: Item[]; images: Picture[]; enemies: Enemy[];
    shops: Shop[]; events: EventDraft[]; combats: Combat[] };
};

export function blankCharacter(): CharacterData {
  return {
    name: '', race: '', className: '', subclass: '', imageId: null, level: 1, description: '',
    hp: 10, maxHp: 10, tempHp: 0, armor: 10, speed: 30, initiative: 0, proficiency: 2,
    xp: 0, nextXp: 300, gold: 0, inspiration: false, resources: [], abilities: [],
    attributes: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    skills: Object.fromEntries(Object.keys(skills).map(key => [key, { proficient: false, bonus: null }])) as CharacterData['skills'],
    saves: Object.fromEntries(Object.keys(attributes).map(key => [key, { proficient: false, bonus: null }])) as CharacterData['saves']
  };
}

export function checkBonus(c: CharacterData, type: 'attribute' | 'skill' | 'save', key: string): number {
  if (type === 'attribute') return modifier(c.attributes[key as keyof typeof attributes]);
  const stat = type === 'skill' ? skillAttributes[key as keyof typeof skills] : key as keyof typeof attributes;
  const training = type === 'skill' ? c.skills[key as keyof typeof skills] : c.saves[stat];
  return training.bonus ?? (modifier(c.attributes[stat]) + (training.proficient ? c.proficiency : 0));
}
