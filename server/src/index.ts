import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { Server } from 'socket.io';
import { z } from 'zod';
import type { User } from '../../shared/game.js';
import { characterFile, id, name } from '../../shared/schemas.js';
import { issueSession, loginName, passwordHash, passwordMatches, revokeSession, sessionUser } from './auth.js';
import { gameAction, saveEntity } from './actions.js';
import { openDatabase, transaction } from './database.js';
import { Game, uuid } from './game.js';
import { GameError, requireThat } from './rules.js';

const { db, dataDir, uploadsDir, backupsDir } = openDatabase();
if (process.argv.includes('--init')) {
  console.log('Данные готовы · ' + dataDir);
  db.close();
} else {
  start();
}

function start() {
  const app = express();
  const server = createServer(app);
  const online = new Map<string, number>();
  const game = new Game(db, id => Boolean(online.get(id)));
  const io = new Server(server, { serveClient: false, maxHttpBufferSize: 64 * 1024 });
  const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const clients = new Map<string, { count: number; until: number }>();
  let backupRunning = false;

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' });
    next();
  });

  function originAllowed(origin: string | undefined, fetchSite: string | undefined, hosts: (string | undefined)[]) {
    if (fetchSite === 'cross-site' || fetchSite === 'same-site') return false;
    if (!origin || fetchSite === 'same-origin') return true;
    try { return hosts.includes(new URL(origin).host); } catch { return false; }
  }

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      requireThat(originAllowed(req.get('origin'), req.get('sec-fetch-site'),
        [req.get('host'), req.get('x-forwarded-host')?.split(',')[0].trim()]), 'Запрос с другого сайта отклонён.', 403);
    }
    next();
  });
  app.use(express.json({ limit: '2mb' }));

  const currentUser = (req: Request) => sessionUser(game, req.get('cookie'));
  function authenticate(req: Request, _res: Response, next: NextFunction) {
    const user = currentUser(req);
    requireThat(user, 'Войдите в приложение.', 401);
    _res.locals.user = user;
    next();
  }

  function dmOnly(_req: Request, res: Response, next: NextFunction) {
    requireThat((res.locals.user as User).role === 'DM', 'Доступно только мастеру.', 403);
    next();
  }

  function refresh(recipients?: string[]) {
    for (const socket of io.sockets.sockets.values()) {
      const current = sessionUser(game, socket.request.headers.cookie);
      if (!current) socket.disconnect(true);
      else if (!recipients || current.role === 'DM' || recipients.includes(current.id)) socket.emit('state:changed');
    }
  }

  io.use((socket, next) => {
    const headers = socket.request.headers;
    const user = sessionUser(game, headers.cookie);
    if (!user || !originAllowed(headers.origin, String(headers['sec-fetch-site'] ?? ''),
      [headers.host, String(headers['x-forwarded-host'] ?? '').split(',')[0].trim()])) {
      next(new Error('Войдите в приложение.'));
      return;
    }
    socket.data.user = user;
    next();
  });
  io.on('connection', socket => {
    const user = socket.data.user as User;
    if (user.role !== 'PLAYER') return;
    online.set(user.id, (online.get(user.id) ?? 0) + 1);
    io.emit('state:changed');
    socket.on('disconnect', () => {
      const remaining = (online.get(user.id) ?? 1) - 1;
      if (remaining > 0) online.set(user.id, remaining);
      else online.delete(user.id);
      io.emit('state:changed');
    });
  });
  const sessionTimer = setInterval(() => {
    for (const socket of io.sockets.sockets.values()) {
      if (!sessionUser(game, socket.request.headers.cookie)) socket.disconnect(true);
    }
  }, 30_000);
  sessionTimer.unref();

  app.get('/api/session', (req, res) => {
    res.json({ user: currentUser(req), needsSetup: !game.get("SELECT id FROM users WHERE role='DM'") });
  });

  const loginInput = z.object({
    role: z.enum(['DM', 'PLAYER']), name: z.string().max(100).default(''),
    secret: z.string().min(1).max(128)
  });
  app.post('/api/setup', (req, res) => {
    const data = z.object({ secret: z.string().min(4, 'Пароль должен содержать минимум 4 символа.').max(128), name: name.default('Мастер') }).parse(req.body);
    const user: User = { id: uuid(), role: 'DM', name: data.name };
    transaction(db, () => {
      requireThat(!game.get("SELECT id FROM users WHERE role='DM'"), 'Мастер уже настроен.', 409);
      game.run("INSERT INTO users VALUES (?,'DM',?,'dm',?)", user.id, user.name, passwordHash(data.secret));
      issueSession(game, res, user.id, isHttps(req), req.get('cookie'));
    });
    res.status(201).json({ user });
  });
  app.post('/api/login', (req, res) => {
    const data = loginInput.parse(req.body);
    const key = req.ip ?? 'local';
    for (const [ip, entry] of clients) if (entry.until <= Date.now()) clients.delete(ip);
    const entry = clients.get(key) ?? { count: 0, until: Date.now() + 60_000 };
    requireThat(entry.count < 12, 'Слишком много попыток. Попробуйте через минуту.', 429);
    const login = data.role === 'DM' ? 'dm' : 'p:' + loginName(data.name);
    const row = game.get('SELECT id,name,role,password FROM users WHERE login=? AND role=?', login, data.role);
    if (!passwordMatches(data.secret, row?.password as string | undefined) || !row) {
      clients.set(key, { ...entry, count: entry.count + 1 });
      throw new GameError('Проверьте имя и пароль или PIN.', 401);
    }
    const user: User = { id: String(row.id), name: String(row.name), role: data.role };
    transaction(db, () => issueSession(game, res, user.id, isHttps(req), req.get('cookie')));
    refresh();
    res.json({ user });
  });
  app.post('/api/logout', (req, res) => {
    revokeSession(game, res, req.get('cookie'));
    refresh();
    res.json({ ok: true });
  });

  app.use('/api', authenticate);
  app.get('/api/adventures/most-potent-brew/guide', dmOnly, (_req, res) => {
    res.type('text/plain');
    res.sendFile(resolve('adventures/most-potent-brew.md'));
  });
  app.get('/api/state', (_req, res) => res.json(game.state(res.locals.user)));
  app.get('/api/characters/:id/export', dmOnly, (req, res) => {
    const { id: _id, inventory, ...character } = game.character(id.parse(req.params.id));
    const file = characterFile.parse({
      schemaVersion: 1, character: { ...character, imageId: null },
      inventory: inventory.map(({ item: { id: _itemId, ...item }, quantity, equipped }) => ({
        item: { ...item, imageId: null }, quantity, equipped
      }))
    });
    res.attachment(`character-${_id}.json`).json(file);
  });
  app.post('/api/entities/:kind', dmOnly, (req, res) => {
    const result = saveEntity(game, res.locals.user, String(req.params.kind), req.body);
    refresh();
    res.status(201).json({ result });
  });
  app.put('/api/entities/:kind/:id', dmOnly, (req, res) => {
    const result = saveEntity(game, res.locals.user, String(req.params.kind), req.body, id.parse(req.params.id));
    refresh();
    res.json({ result });
  });
  app.post('/api/actions/:action', (req, res) => {
    const actor = res.locals.user as User;
    const action = String(req.params.action);
    const result = gameAction(game, actor, action, req.body);
    let recipients: string[] | undefined;
    if (action === 'event.start' || action === 'event.end') {
      const runId = action === 'event.start' ? String(result) : id.parse(req.body.id);
      recipients = game.all('SELECT user_id FROM event_deliveries WHERE run_id=?', runId).map(row => String(row.user_id));
    } else if (action === 'event.roll') recipients = [actor.id];
    else if (action === 'roll' && actor.role === 'DM' && req.body.hidden) recipients = [];
    refresh(recipients);
    res.json({ result });
  });

  app.post('/api/images', dmOnly, express.raw({ type: imageTypes, limit: '10mb' }), (req, res) => {
    const mime = req.get('content-type')?.split(';')[0] ?? '';
    requireThat(Buffer.isBuffer(req.body) && imageTypes.includes(mime) && imageSignature(req.body, mime),
      'Выберите изображение JPG, PNG, WEBP или GIF до 10 МБ.');
    const imageName = name.parse(req.get('x-image-name') ? decodeURIComponent(req.get('x-image-name')!) : '');
    const imageId = uuid();
    const path = join(uploadsDir, imageId);
    writeFileSync(path, req.body, { flag: 'wx' });
    try { game.run('INSERT INTO images VALUES (?,?,?)', imageId, imageName, mime); }
    catch (error) { rmSync(path, { force: true }); throw error; }
    refresh();
    res.status(201).json({ result: imageId });
  });
  app.patch('/api/images/:id', dmOnly, (req, res) => {
    const data = z.object({ name }).parse(req.body);
    requireThat(game.run('UPDATE images SET name=? WHERE id=?', data.name, id.parse(req.params.id)).changes, 'Изображение не найдено.', 404);
    refresh();
    res.json({ ok: true });
  });
  app.get('/api/images/:id', (req, res) => {
    const imageId = id.parse(req.params.id);
    const image = game.get('SELECT mime FROM images WHERE id=?', imageId);
    requireThat(image && game.canSeeImage(res.locals.user, imageId), 'Изображение не найдено.', 404);
    res.type(String(image.mime));
    res.sendFile(join(uploadsDir, imageId), { cacheControl: false, dotfiles: 'allow' });
  });
  app.delete('/api/images/:id', dmOnly, (req, res) => {
    requireThat(!backupRunning, 'Дождитесь завершения резервного копирования.', 409);
    const imageId = id.parse(req.params.id);
    requireThat(!game.imageInUse(imageId), 'Изображение используется в кампании.', 409);
    requireThat(game.get('SELECT id FROM images WHERE id=?', imageId), 'Изображение не найдено.', 404);
    rmSync(join(uploadsDir, imageId), { force: true });
    game.run('DELETE FROM images WHERE id=?', imageId);
    refresh();
    res.json({ ok: true });
  });
  app.post('/api/backup', dmOnly, async (_req, res) => {
    requireThat(!backupRunning, 'Резервная копия уже создаётся.', 409);
    backupRunning = true;
    const folder = `campaign-${new Date().toISOString().replaceAll(':', '-').replace('.', '-')}-${uuid().slice(0, 8)}`;
    const path = join(backupsDir, folder);
    const snapshotPath = join(path, 'database.sqlite');
    try {
      mkdirSync(join(path, 'uploads'), { recursive: true });
      await backup(db, snapshotPath);
      const snapshot = new DatabaseSync(snapshotPath, { readOnly: true });
      try {
        for (const row of snapshot.prepare('SELECT id FROM images').all()) {
          const imageId = id.parse(row.id);
          copyFileSync(join(uploadsDir, imageId), join(path, 'uploads', imageId));
        }
      } finally { snapshot.close(); }
      res.json({ result: relative(process.cwd(), path).startsWith('..') ? path : relative(process.cwd(), path) });
    } catch (error) {
      rmSync(path, { recursive: true, force: true });
      throw error;
    } finally { backupRunning = false; }
  });

  app.use('/api', (_req, _res) => { throw new GameError('Маршрут не найден.', 404); });
  const clientDir = resolve('dist/client');
  app.use(express.static(clientDir));
  app.get('/', (_req, res) => {
    if (!existsSync(join(clientDir, 'index.html'))) {
      res.status(503).type('text').send('Выполните npm run build или откройте Vite на порту 5173.');
      return;
    }
    res.sendFile(join(clientDir, 'index.html'));
  });
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) { next(error); return; }
    if (error instanceof GameError) { res.status(error.status).json({ error: error.message }); return; }
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      const message = /[А-Яа-я]/.test(issue.message) ? issue.message : 'Проверьте значение поля.';
      res.status(400).json({ error: issue.path.length ? issue.path.join('.') + ' · ' + message : message });
      return;
    }
    if (error instanceof URIError) { res.status(400).json({ error: 'Ошибка кодировки запроса.' }); return; }
    const status = (error as { status?: number }).status;
    if (status === 413) { res.status(413).json({ error: 'Файл или запрос слишком большой.' }); return; }
    if (status === 400) { res.status(400).json({ error: 'Недопустимый формат запроса.' }); return; }
    if (status === 404) { res.status(404).json({ error: 'Файл не найден.' }); return; }
    console.error(error);
    res.status(500).json({ error: 'Ошибка сервера. Подробности в консоли мастера.' });
  });

  const port = z.int().min(1).max(65535).parse(Number(process.env.PORT ?? 3000));
  server.on('error', (error: NodeJS.ErrnoException) => {
    console.error(error.code === 'EADDRINUSE' ? `Порт ${port} занят. Закройте другой сервер или задайте PORT.` : error.message);
    process.exitCode = 1;
  });
  server.listen(port, '0.0.0.0', () => {
    const url = `http://localhost:${port}`;
    console.log(`Мастер · ${url}`);
    const networks = Object.values(networkInterfaces()).flat().filter(a => a?.family === 'IPv4' && !a.internal);
    for (const address of networks) console.log(`Игроки · http://${address!.address}:${port}`);
    if (process.argv.includes('--open') && process.platform === 'win32') {
      const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' });
      browser.on('error', () => console.log('Откройте адрес мастера в браузере вручную.'));
      browser.unref();
    }
  });
}

function isHttps(req: Request) {
  return req.secure || req.get('x-forwarded-proto')?.split(',')[0].trim() === 'https' || Boolean(req.get('origin')?.startsWith('https://'));
}

function imageSignature(body: Buffer, mime: string) {
  if (mime === 'image/png') return body.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (mime === 'image/jpeg') return body.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  if (mime === 'image/gif') return ['GIF87a', 'GIF89a'].includes(body.toString('ascii', 0, 6));
  return body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP';
}
