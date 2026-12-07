import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankCharacter, checkBonus, modifier } from '../dist/shared/game.js';
import { resolveCheck, rollDice, updateHealth } from '../dist/server/src/rules.js';

test('modifiers, proficiencies and manual overrides', () => {
  assert.deepEqual([1, 8, 9, 10, 11, 12, 20].map(modifier), [-5, -1, -1, 0, 0, 1, 5]);
  const c = blankCharacter();
  c.attributes.dex = 16;
  c.skills.stealth.proficient = true;
  assert.equal(checkBonus(c, 'skill', 'stealth'), 5);
  assert.equal(resolveCheck({ type: 'save', value: 'dex' }, c), '1d20+3');
  c.skills.stealth.bonus = 0;
  assert.equal(checkBonus(c, 'skill', 'stealth'), 0);
});

test('server rolls support each die, bonuses and d20 modes', () => {
  for (const sides of [4, 6, 8, 10, 12, 20, 100]) {
    const roll = rollDice(`2d${sides}-3`, 'normal', (min, max) => {
      assert.equal(min, 1);
      assert.equal(max, sides + 1);
      return max - 1;
    });
    assert.deepEqual(roll.dice, [sides, sides]);
    assert.equal(roll.total, 2 * sides - 3);
  }
  for (const [mode, total] of [['advantage', 21], ['disadvantage', 6]]) {
    const rolls = [19, 4];
    assert.equal(rollDice('1d20+2', mode, () => rolls.shift()).total, total);
  }
  assert.throws(() => rollDice('2d20', 'advantage'));
  assert.throws(() => rollDice('1d3', 'normal'));
  assert.throws(() => rollDice('100d20', 'normal'));
});

test('combat consumes temporary HP first and respects HP bounds', () => {
  const hp = { hp: 7, maxHp: 10, tempHp: 3 };
  assert.deepEqual(updateHealth(hp, 'damage', 2), { hp: 7, tempHp: 1 });
  assert.deepEqual(updateHealth(hp, 'damage', 5), { hp: 5, tempHp: 0 });
  assert.deepEqual(updateHealth(hp, 'damage', 99), { hp: 0, tempHp: 0 });
  assert.deepEqual(updateHealth(hp, 'heal', 99), { hp: 10, tempHp: 3 });
  assert.deepEqual(updateHealth(hp, 'temp', 2), { hp: 7, tempHp: 2 });
});
