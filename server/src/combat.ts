import { z } from 'zod';
import { signed, type CharacterData, type EnemyData, type Participant, type User } from '../../shared/game.js';
import { amount, bonus, description, id, name, positive } from '../../shared/schemas.js';
import { Game, uuid, type StoredCombat } from './game.js';
import { requireThat, rollDice, updateHealth } from './rules.js';

function sortParticipants(combat: StoredCombat) {
  combat.participants.sort((a, b) => b.initiative - a.initiative);
}

function writeHealth(game: Game, participant: Participant, hp: number, tempHp: number) {
  if (participant.characterId) {
    const character = game.entry<CharacterData>('characters', participant.characterId);
    game.writeCharacter({ ...character, hp, tempHp });
  } else {
    participant.hp = hp;
    participant.tempHp = tempHp;
  }
}

function notifyTurn(game: Game, actor: User, combat: StoredCombat) {
  const next = combat.participants.find(p => p.id === combat.turnId);
  if (!next?.characterId) return;
  const owner = game.owner(next.characterId);
  if (owner && (combat.recipients === null || combat.recipients.includes(owner)))
    game.log(actor.name, 'turn', `Ваш ход · ${game.participant(next).name} · Раунд ${combat.round}`, 'private', owner);
}

function addEnemy(combat: StoredCombat, enemy: EnemyData & { id: string }, count: number) {
  const prefix = enemy.name + ' №';
  let index = Math.max(0, ...combat.participants.filter(p => p.name.startsWith(prefix))
    .map(p => Number(p.name.slice(prefix.length)) || 0));
  for (let i = 0; i < count; i++) {
    combat.participants.push({
      id: uuid(), characterId: null, enemyId: enemy.id, name: prefix + ++index,
      initiative: 0, initiativeBonus: enemy.initiative, imageId: enemy.imageId, maxHp: enemy.maxHp, hp: enemy.maxHp,
      tempHp: 0, armor: enemy.armor, description: enemy.description, notes: enemy.notes,
      conditions: [], attacks: enemy.attacks
    });
  }
}

export function combatAction(game: Game, actor: User, action: string, input: unknown, recipients: string[] | null = null) {
  if (action === 'combat.create') {
    const data = z.object({ name }).parse(input);
    return game.save('combats', { name: data.name, phase: 'draft', round: 1, turnId: null, participants: [], undo: null, recipients: null });
  }
  const ref = z.object({ id, participantId: id.optional() }).parse(input);
  const combat = game.entry<StoredCombat>('combats', ref.id);
  const participant = combat.participants.find(p => p.id === ref.participantId);
  const log = (message: string) => game.log(actor.name, 'combat', `${combat.name} · ${message}`, 'dm');
  const playerHealthLog = (p: Participant, message: string) => {
    const owner = p.characterId ? game.owner(p.characterId) : null;
    if (owner) game.log(actor.name, 'hp', message, 'private', owner);
  };
  if (combat.phase === 'ended') requireThat(action === 'combat.start', 'Сражение завершено.');
  switch (action) {
    case 'combat.add': {
      const data = z.object({ characterId: id.optional(), enemyId: id.optional(), count: positive.max(50) }).parse(input);
      requireThat(Boolean(data.characterId) !== Boolean(data.enemyId), 'Выберите персонажа или противника.');
      requireThat(combat.participants.length + data.count <= 200, 'В сражении может быть до 200 участников.');
      if (data.enemyId) addEnemy(combat, game.entry('enemies', data.enemyId), data.count);
      if (data.characterId) {
        const c = game.entry<CharacterData>('characters', data.characterId);
        requireThat(!combat.participants.some(p => p.characterId === c.id), 'Персонаж уже участвует в сражении.');
        combat.participants.push({
          id: uuid(), characterId: c.id, enemyId: null, name: c.name, initiative: 0, initiativeBonus: c.initiative,
          imageId: null, hp: 0, maxHp: 0, tempHp: 0, armor: 0, description: '', notes: '', attacks: [], conditions: []
        });
      }
      sortParticipants(combat);
      if (combat.phase === 'active' && !combat.turnId) {
        combat.turnId = combat.participants[0]?.id ?? null;
        notifyTurn(game, actor, combat);
      }
      break;
    }
    case 'combat.remove': {
      requireThat(participant, 'Участник не найден.', 404);
      const index = combat.participants.indexOf(participant);
      combat.participants.splice(index, 1);
      if (combat.undo?.id === participant.id) combat.undo = null;
      if (combat.turnId === participant.id) {
        combat.turnId = combat.participants[index]?.id ?? combat.participants[0]?.id ?? null;
        if (!combat.participants[index] && combat.turnId) combat.round += 1;
        notifyTurn(game, actor, combat);
      }
      break;
    }
    case 'combat.initiative': {
      const data = z.object({ value: bonus.nullable() }).parse(input);
      const selected = participant ? [participant] : combat.participants;
      requireThat(!ref.participantId || participant, 'Участник не найден.', 404);
      for (const p of selected) {
        const initiative = p.characterId ? game.entry<CharacterData>('characters', p.characterId).initiative : p.initiativeBonus;
        p.initiative = data.value ?? rollDice('1d20' + signed(initiative), 'normal').total;
      }
      sortParticipants(combat);
      break;
    }
    case 'combat.order': {
      const { direction } = z.object({ direction: z.union([z.literal(-1), z.literal(1)]) }).parse(input);
      requireThat(participant, 'Участник не найден.', 404);
      const index = combat.participants.indexOf(participant);
      const neighbor = combat.participants[index + direction];
      requireThat(neighbor?.initiative === participant.initiative, 'Можно поменять местами участников с равной инициативой.');
      combat.participants[index] = neighbor;
      combat.participants[index + direction] = participant;
      break;
    }
    case 'combat.start':
      requireThat(combat.phase !== 'active' && !game.activeCombat(), 'Сначала завершите текущий бой.', 409);
      requireThat(combat.participants.length, 'Добавьте участников.');
      combat.phase = 'active';
      combat.round = 1;
      combat.undo = null;
      combat.recipients = recipients;
      combat.turnId = combat.participants[0].id;
      log('Сражение началось.');
      notifyTurn(game, actor, combat);
      break;
    case 'combat.turn': {
      const { direction } = z.object({ direction: z.union([z.literal(-1), z.literal(1)]) }).parse(input);
      requireThat(combat.phase === 'active' && combat.participants.length, 'Нет активного боя с участниками.');
      const index = combat.participants.findIndex(p => p.id === combat.turnId) + direction;
      if (index < 0 && combat.round === 1) break;
      if (index >= combat.participants.length) combat.round += 1;
      if (index < 0) combat.round -= 1;
      combat.turnId = combat.participants.at(index % combat.participants.length)!.id;
      notifyTurn(game, actor, combat);
      break;
    }
    case 'combat.enemyHp': {
      const { visible } = z.object({ visible: z.boolean() }).parse(input);
      combat.showEnemyHp = visible;
      break;
    }
    case 'combat.round': {
      const { round } = z.object({ round: positive }).parse(input);
      requireThat(combat.phase === 'active', 'Сражение ещё не началось.');
      combat.round = round;
      break;
    }
    case 'combat.hp': {
      requireThat(combat.phase === 'active' && participant, 'Участник активного боя не найден.', 404);
      const { mode, quantity, source } = z.object({ mode: z.enum(['damage', 'heal', 'temp']), quantity: amount, source: description }).parse(input);
      const p = game.participant(participant);
      const result = updateHealth(p, mode, quantity);
      writeHealth(game, participant, result.hp, result.tempHp);
      combat.undo = { id: p.id, hp: p.hp, tempHp: p.tempHp, afterHp: result.hp, afterTempHp: result.tempHp };
      const labels = { damage: 'Урон', heal: 'Лечение', temp: 'Временные HP' };
      const message = `${p.name} · ${labels[mode]} ${quantity} · HP ${result.hp}/${p.maxHp} · временные HP ${result.tempHp}`;
      log(message + (source.trim() ? ' · ' + source.trim() : ''));
      playerHealthLog(p, message);
      break;
    }
    case 'combat.undo': {
      const undo = combat.undo;
      requireThat(undo && combat.phase === 'active', 'Нет изменения HP для отмены.');
      const target = combat.participants.find(p => p.id === undo.id);
      requireThat(target, 'Участник не найден.');
      const p = game.participant(target);
      requireThat(p.hp === undo.afterHp && p.tempHp === undo.afterTempHp && undo.hp <= p.maxHp, 'Здоровье уже изменилось в листе персонажа.');
      writeHealth(game, target, undo.hp, undo.tempHp);
      const message = `${p.name} · Изменение HP отменено · ${undo.hp}/${p.maxHp}`;
      log(message);
      playerHealthLog(p, message);
      combat.undo = null;
      break;
    }
    case 'combat.condition': {
      const { label, remove } = z.object({ label: name, remove: z.boolean() }).parse(input);
      requireThat(participant, 'Участник не найден.', 404);
      requireThat(remove || participant.conditions.length < 50, 'Слишком много состояний.');
      participant.conditions = remove ? participant.conditions.filter(c => c !== label) : [...new Set([...participant.conditions, label])];
      log(`${game.participant(participant).name} · ${remove ? 'Снято' : 'Добавлено'} состояние «${label}»`);
      break;
    }
    case 'combat.end': {
      requireThat(combat.phase === 'active', 'Сражение не активно.');
      combat.phase = 'ended';
      combat.turnId = null;
      combat.undo = null;
      const endedAt = new Date().toISOString();
      const runs = game.all(`SELECT id,data FROM event_runs WHERE ended_at IS NULL
        AND json_extract(data,'$.type')='COMBAT' AND json_extract(data,'$.combatId')=?`, combat.id);
      for (const run of runs) {
        game.run('UPDATE event_runs SET ended_at=? WHERE id=?', endedAt, String(run.id));
        const data = JSON.parse(String(run.data)) as { name: string };
        game.log(actor.name, 'event', `Завершено · ${data.name}`, 'dm');
        for (const row of game.all('SELECT user_id FROM event_deliveries WHERE run_id=?', String(run.id)))
          game.log(actor.name, 'event', `Завершено · ${data.name}`, 'private', String(row.user_id));
      }
      log('Сражение завершено.');
      break;
    }
    default: requireThat(false, 'Неизвестное действие.', 404);
  }
  game.save('combats', combat, combat.id);
}
