import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io } from 'socket.io-client';
import { ApiError, json, request } from './api.js';
import type { State, User } from '../../shared/game.js';

type Notice = { id: string; text: string; eventId?: string; error?: boolean };
type GameSession = {
  state: State; connected: boolean; go: (page: string) => void;
  notify: (text: string, error?: boolean) => void;
  action: <T = unknown>(key: string, payload?: object) => Promise<T>;
  save: (kind: string, payload: object, id?: string) => Promise<string>;
  write: <T = unknown>(path: string, options: RequestInit) => Promise<T>;
};

const Context = createContext<GameSession | null>(null);
export const useGame = () => useContext(Context)!;
export function useSession(user: User | null, onExpired: () => void) {
  const [state, setState] = useState<State | null>(null);
  const [loadError, setLoadError] = useState('');
  const [connected, setConnected] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const latest = useRef<State | null>(null);
  const revision = useRef(0);

  const refresh = useCallback(async () => {
    const currentRevision = ++revision.current;
    try {
      const current = await request<State>('/state');
      if (currentRevision !== revision.current) return;
      const previous = latest.current;
      if (previous?.user.id === current.user.id && current.user.role === 'PLAYER') {
        const previousEvents = new Set(previous.events.map(e => e.id));
        const previousLogs = new Set(previous.logs.map(l => l.id));
        const newEvents = current.events.filter(e => !previousEvents.has(e.id));
        const importantLogs = current.logs.filter(l => ['xp', 'hp', 'turn', 'inspiration'].includes(l.type) && !previousLogs.has(l.id));
        if (newEvents.length || importantLogs.length) setNotices(list => [...list, ...newEvents.map(e => ({
          id: e.id, text: e.data.type === 'SECRET_LETTER' ? 'Получено секретное письмо' : e.data.name, eventId: e.id
        })), ...importantLogs.map(l => ({ id: l.id, text: l.text }))].slice(-5));
      }
      latest.current = current;
      setState(current);
      setLoadError('');
    } catch (error) {
      if (currentRevision !== revision.current) return;
      if (error instanceof ApiError && error.status === 401) onExpired();
      else setLoadError(error instanceof Error ? error.message : 'Связь с сервером потеряна.');
    }
  }, [onExpired]);

  useEffect(() => {
    if (!user) {
      revision.current += 1;
      latest.current = null;
      setState(null);
      setNotices([]);
      setLoadError('');
      return;
    }
    const socket = io();
    let pending: ReturnType<typeof setTimeout>;
    function schedule() { clearTimeout(pending); pending = setTimeout(() => { void refresh(); }, 40); }
    socket.on('connect', () => { setConnected(true); schedule(); });
    socket.on('disconnect', () => { setConnected(false); if (socket.active === false) schedule(); });
    socket.on('connect_error', () => setConnected(false));
    socket.on('state:changed', schedule);
    void refresh();
    return () => { revision.current += 1; socket.removeAllListeners(); socket.disconnect(); clearTimeout(pending); setConnected(false); };
  }, [user, refresh]);

  const dismiss = (id: string) => setNotices(list => list.filter(entry => entry.id !== id));
  const notify = (text: string, error = false) => {
    const id = globalThis.crypto?.randomUUID?.() ?? String(Date.now());
    setNotices(list => [...list, { id, text, error }].slice(-5));
  };
  const write = async <T,>(path: string, options: RequestInit) => {
    const data = await request<T>(path, options);
    await refresh();
    return data;
  };
  const action = async <T,>(key: string, body: object = {}) => (await write<{ result: T }>('/actions/' + key, json(body))).result;
  const save = async (kind: string, payload: object, id?: string) => (await write<{ result: string }>(
    '/entities/' + kind + (id ? '/' + id : ''), json(payload, id ? 'PUT' : 'POST'))).result;
  return { state, loadError, connected, notices, refresh, dismiss, notify, write, action, save };
}

export function GameProvider({ value, children }: { value: GameSession; children: ReactNode }) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function localId(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function runTask(task: Promise<unknown>, notify: GameSession['notify'], success?: string) {
  void task.then(() => { if (success) notify(success); }).catch(error => notify(error instanceof Error ? error.message : 'Действие не выполнено.', true));
}
