import { z } from 'zod';
import { abilityTypes, attributes, categories, eventTypes, formulaPattern, rarities, skills } from './game.js';

export const name = z.string().trim().min(1).max(100);
export const description = z.string().max(8000);
export const id = z.uuid();
export const possibleId = id.nullable();
export const amount = z.int().min(0).max(1_000_000_000);
export const positive = amount.min(1);
export const adjustment = z.int().min(-1_000_000_000).max(1_000_000_000);
export const bonus = z.int().min(-999).max(999);
export const formula = z.string().trim().refine(value => formulaPattern.test(value), 'Формула должна иметь вид 1d20+3.');
export const rollMode = z.enum(['normal', 'advantage', 'disadvantage']);
export const check = z.discriminatedUnion('type', [
  z.object({ type: z.literal('formula'), value: formula }),
  z.object({ type: z.enum(['attribute', 'save']), value: z.enum(Object.keys(attributes) as [keyof typeof attributes]) }),
  z.object({ type: z.literal('skill'), value: z.enum(Object.keys(skills) as [keyof typeof skills]) })
]);
const score = z.int().min(1).max(99);
const training = z.object({ proficient: z.boolean(), bonus: bonus.nullable() });
export const resource = z.object({ id, name, description, current: amount, max: amount })
  .refine(r => r.current <= r.max, 'Ресурс превышает максимум.');
export const ability = z.object({ id, name, description, type: z.enum(abilityTypes), formula: formula.or(z.literal('')) });
export const character = z.object({
  name, imageId: possibleId, race: z.string().max(100), className: z.string().max(100),
  subclass: z.string().max(100), level: z.int().min(1).max(20), description,
  attributes: z.record(z.enum(Object.keys(attributes) as [keyof typeof attributes]), score),
  skills: z.record(z.enum(Object.keys(skills) as [keyof typeof skills]), training),
  saves: z.record(z.enum(Object.keys(attributes) as [keyof typeof attributes]), training),
  hp: amount, maxHp: positive, tempHp: amount, armor: amount, speed: amount,
  initiative: bonus, proficiency: bonus, xp: amount, nextXp: amount, inspiration: z.boolean(),
  gold: amount, resources: z.array(resource).max(100), abilities: z.array(ability).max(100)
}).refine(c => c.hp <= c.maxHp, 'Здоровье превышает максимум.')
  .refine(c => new Set(c.resources.map(r => r.id)).size === c.resources.length &&
    new Set(c.abilities.map(a => a.id)).size === c.abilities.length, 'Повторяющийся идентификатор.');
export const item = z.object({
  name, description, imageId: possibleId, category: z.enum(categories), rarity: z.enum(rarities),
  price: amount, weight: z.number().min(0).max(1_000_000), equippable: z.boolean(), consumable: z.boolean()
});
export const shop = z.object({ name, description, imageId: possibleId, stock: z.array(z.object({
  itemId: id, quantity: amount, buy: amount, sell: amount.nullable()
})).max(500) }).refine(s => new Set(s.stock.map(r => r.itemId)).size === s.stock.length, 'Товар уже добавлен.');
export const enemy = z.object({
  name, description, imageId: possibleId, maxHp: positive, armor: amount, initiative: bonus, notes: description,
  attacks: z.array(z.object({ name, description, attack: formula.or(z.literal('')), damage: formula.or(z.literal('')) })).max(50)
});
export const event = z.object({
  type: z.enum(Object.keys(eventTypes) as [keyof typeof eventTypes]), name, description, imageId: possibleId,
  recipients: z.array(id).max(100).nullable(), sender: z.string().max(100), shopId: possibleId, combatId: possibleId,
  reward: z.object({ itemId: possibleId, quantity: positive, gold: amount, xp: amount, inspiration: z.boolean() }),
  check, dc: amount.nullable()
}).superRefine((entry, ctx) => {
  const fail = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
  if (entry.recipients?.length === 0 || (entry.type === 'SECRET_LETTER' && !entry.recipients)) fail('recipients', 'Выберите получателей.');
  if (entry.type === 'SECRET_LETTER' && !entry.sender.trim()) fail('sender', 'Укажите отправителя.');
  if (entry.type === 'IMAGE' && !entry.imageId) fail('imageId', 'Выберите изображение.');
  if (entry.type === 'SHOP' && !entry.shopId) fail('shopId', 'Выберите магазин.');
  if (entry.type === 'COMBAT' && !entry.combatId) fail('combatId', 'Выберите сражение.');
});
function omitImage(value: unknown) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value, imageId: null } : value;
}
export const characterFile = z.object({
  schemaVersion: z.literal(1, { error: 'Поддерживается версия экспорта 1.' }),
  character: z.preprocess(omitImage, character),
  inventory: z.array(z.object({ item: z.preprocess(omitImage, item), quantity: positive, equipped: z.boolean() })).max(500)
});
