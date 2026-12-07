import { randomBytes, scryptSync, createHash, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import type { User } from '../../shared/game.js';
import { Game } from './game.js';

const cookieName = 'dnd_session';
const lifespan = 7 * 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
export const loginName = (name: string) => name.trim().normalize('NFKC').toLocaleLowerCase('ru');

export function passwordHash(secret: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(secret, salt, 64).toString('hex');
}

const dummyHash = passwordHash('invalid');
export function passwordMatches(secret: string, stored?: string) {
  const [salt, hex] = (stored ?? dummyHash).split(':');
  return timingSafeEqual(scryptSync(secret, salt, 64), Buffer.from(hex, 'hex')) && Boolean(stored);
}

export function sessionKey(cookie?: string) {
  const match = cookie?.match(/(?:^|;\s*)dnd_session=([a-f0-9]{64})(?=;|$)/);
  return match ? digest(match[1]) : null;
}

export function sessionUser(game: Game, cookie?: string): User | null {
  const token = sessionKey(cookie);
  if (!token) return null;
  const row = game.get('SELECT u.id,u.role,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?', token, Date.now());
  return row ? row as User : null;
}

export function issueSession(game: Game, res: Response, userId: string, secure: boolean, previous?: string) {
  const token = randomBytes(32).toString('hex');
  game.run('DELETE FROM sessions WHERE expires<=? OR token=?', Date.now(), sessionKey(previous));
  game.run('INSERT INTO sessions VALUES (?,?,?)', digest(token), userId, Date.now() + lifespan);
  res.cookie(cookieName, token, { httpOnly: true, sameSite: 'strict', path: '/', maxAge: lifespan, secure });
}

export function revokeSession(game: Game, res: Response, cookie?: string) {
  game.run('DELETE FROM sessions WHERE token=?', sessionKey(cookie));
  res.clearCookie(cookieName, { path: '/' });
}
