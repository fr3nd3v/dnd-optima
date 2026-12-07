import { randomInt } from 'node:crypto';
import { formulaPattern, checkBonus, signed, type CharacterData, type Check, type Mode } from '../../shared/game.js';

export class GameError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function requireThat(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new GameError(message, status);
}

export function resolveCheck(check: Check, character?: CharacterData): string {
  if (check.type === 'formula') return check.value;
  requireThat(character, 'Сначала назначьте персонажа.');
  return '1d20' + signed(checkBonus(character, check.type, check.value));
}

export function rollDice(formula: string, mode: Mode, random = randomInt) {
  const match = formulaPattern.exec(formula);
  requireThat(match, 'Недопустимая формула броска.');
  const count = Number(match[1]);
  const sides = Number(match[2]);
  const modifier = Number(match[3] ?? 0);
  requireThat(mode === 'normal' || (count === 1 && sides === 20), 'Преимущество и помеха доступны для 1d20.');
  const dice = Array.from({ length: mode === 'normal' ? count : 2 }, () => random(1, sides + 1));
  const kept = mode === 'advantage' ? Math.max(...dice) : mode === 'disadvantage'
    ? Math.min(...dice) : dice.reduce((a, b) => a + b, 0);
  return { formula, mode, dice, kept, modifier, total: kept + modifier };
}

export function updateHealth(current: { hp: number; maxHp: number; tempHp: number }, kind: 'damage' | 'heal' | 'temp', value: number) {
  if (kind === 'damage') {
    return { hp: Math.max(0, current.hp - Math.max(0, value - current.tempHp)), tempHp: Math.max(0, current.tempHp - value) };
  }
  if (kind === 'heal') return { hp: Math.min(current.maxHp, current.hp + value), tempHp: current.tempHp };
  return { hp: current.hp, tempHp: value };
}
