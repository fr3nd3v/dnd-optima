import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowRight, BookOpen, Boxes, ChevronRight, Coins, Dice5, Dices, Heart, Image as ImageIcon, LayoutDashboard,
  LogOut, Mail, Menu, Plus, ScrollText, Settings as SettingsIcon, Shield, ShoppingBag, Sparkles, Swords,
  UserRound, Users, WandSparkles, Wifi, WifiOff, X, type LucideIcon } from 'lucide-react';
import type { User } from '../../shared/game.js';
import { json, request } from './api.js';
import { Abilities, AdjustForm, CharacterCard, CharacterPage, CharacterSheet, characterInfo } from './characters.js';
import { CombatPage, EnemyLibrary, PlayerCombat } from './combat.js';
import { DMEvents, EventIcon, PlayerEvents, type EventPreset } from './events.js';
import { ItemLibrary, PlayerInventory, PlayerShops, ShopLibrary } from './inventory.js';
import { DicePage, ImageLibrary, LogPage, NameGenerator, RollList, Settings } from './tools.js';
import { GameProvider, useGame, useSession } from './session.js';
import { Badge, Button, Card, Empty, ErrorText, Field, Form, Heading, PictureView, ProgressBar, Section, Text } from './ui.js';
import './style.css';

type Nav = [string, string, LucideIcon];
const dmNav: Nav[] = [
  ['home', 'Обзор', LayoutDashboard], ['characters', 'Игроки и персонажи', Users],
  ['items', 'Предметы', Boxes], ['enemies', 'Противники', Shield], ['events', 'События', ScrollText],
  ['images', 'Изображения', ImageIcon], ['shops', 'Магазины', ShoppingBag], ['combat', 'Сражение', Swords],
  ['dice', 'Кубики', Dice5], ['log', 'Журнал', BookOpen], ['settings', 'Настройки', SettingsIcon]
];
const playerNav: Nav[] = [
  ['character', 'Лист', UserRound], ['inventory', 'Сумка', Boxes], ['abilities', 'Умения', Sparkles],
  ['dice', 'Кубики', Dice5], ['events', 'События', ScrollText], ['log', 'Журнал', BookOpen]
];

function Brand() {
  return <div className="brand"><div className="brand-icon"><Dices size={24} strokeWidth={1.6}/></div><div><strong>D&D Companion</strong><small>Панель кампании</small></div></div>;
}

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, go] = useState('home');
  const [eventId, setEvent] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const initialise = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const session = await request<{ user: User | null; needsSetup: boolean }>('/session');
      setUser(session.user);
      setNeedsSetup(session.needsSetup);
      go(session.user?.role === 'PLAYER' ? 'character' : 'home');
    } catch (error) { setError(error instanceof Error ? error.message : 'Сервер недоступен.'); }
    finally { setLoading(false); }
  }, []);
  const onExpired = useCallback(() => { setUser(null); go('home'); setEvent(null); }, []);
  const session = useSession(user, onExpired);
  useEffect(() => { void initialise(); }, [initialise]);
  function signedIn(user: User) { setNeedsSetup(false); setUser(user); go(user.role === 'PLAYER' ? 'character' : 'home'); }
  async function logout() {
    setLoggingOut(true);
    try { await request('/logout', { method: 'POST' }); onExpired(); }
    catch (error) { session.notify(error instanceof Error ? error.message : 'Выход не выполнен.', true); }
    finally { setLoggingOut(false); }
  }
  useEffect(() => { window.scrollTo(0, 0); }, [page]);
  if (loading) return <div className="splash"><Brand/><p>Подключение к кампании…</p></div>;
  if (error) return <div className="splash"><Brand/><ErrorText message={error}/><Button onClick={() => void initialise()}>Повторить подключение</Button></div>;
  if (!user) return <Login needsSetup={needsSetup} signedIn={signedIn} />;
  if (!session.state || session.state.user.id !== user.id) return <div className="splash"><Brand/>
    {session.loadError ? <><ErrorText message={session.loadError}/><Button onClick={() => void session.refresh()}>Повторить</Button></> : <p>Загружаем кампанию…</p>}</div>;
  const dm = user.role === 'DM';
  return <GameProvider value={{ ...session, state: session.state, go }}>
    {dm ? <DMShell page={page} logout={logout} busy={loggingOut}/> : <PlayerShell page={page} logout={logout} busy={loggingOut} eventId={eventId} setEvent={setEvent}/>}
    {session.loadError && <div className="connection-error"><ErrorText message={session.loadError}/><Button onClick={() => void session.refresh()}>Повторить</Button></div>}
    <div className="notices" aria-live="polite">
      {session.notices.map(n => <div key={n.id} className={'notice ' + (n.error ? 'notice-error' : '')}>
        <span>{n.text}</span>{n.eventId && <Button onClick={() => { setEvent(n.eventId!); go('events'); session.dismiss(n.id); }}>Открыть</Button>}
        <Button className="icon-button" tone="ghost" aria-label="Скрыть уведомление" onClick={() => session.dismiss(n.id)}><X size={16}/></Button>
      </div>)}
    </div>
  </GameProvider>;
}

function Login({ needsSetup, signedIn }: { needsSetup: boolean; signedIn: (user: User) => void }) {
  const [role, setRole] = useState<'DM' | 'PLAYER'>(needsSetup ? 'DM' : 'PLAYER');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  return <main className="login">
    <div className="login-stage">
      <div className="login-logo"><Brand/></div>
      <div className="login-art" aria-hidden="true">
        <div className="art-ring outer"/><div className="art-ring middle"/><div className="art-ring inner"/>
        <div className="art-diamond"/><div className="art-diamond second"/>
        <span className="art-spark north">✦</span><span className="art-spark east">✧</span><span className="art-spark south">✦</span><span className="art-spark west">✧</span>
        <Dices size={108} strokeWidth={0.75} />
      </div>
      <div className="login-intro"><h1>За игровым<br/>столом</h1><p>Локальный помощник для настольной кампании</p></div>
    </div>
    <div className="login-pane"><div className="login-panel">
      <h2>{needsSetup ? 'Настройка кампании' : 'Вход в кампанию'}</h2>
      <p>{needsSetup ? 'Создайте пароль мастера для управления игрой.' : 'Выберите роль, чтобы войти в игру.'}</p>
      {!needsSetup && <div className="login-roles">
        <Button aria-pressed={role === 'PLAYER'} onClick={() => { setRole('PLAYER'); setSecret(''); }}><UserRound size={18}/> Игрок</Button>
        <Button aria-pressed={role === 'DM'} onClick={() => { setRole('DM'); setSecret(''); }}><Shield size={18}/> Мастер</Button>
      </div>}
      <Form key={role} submit={needsSetup ? 'Создать кампанию' : 'Войти'} onSubmit={async () => {
        const { user } = await request<{ user: User }>(needsSetup ? '/setup' : '/login', json({ role, name: name.trim() || undefined, secret }));
        signedIn(user);
      }}>
        {(role === 'PLAYER' || needsSetup) && <Text label={needsSetup ? 'Имя мастера' : 'Имя игрока'} value={name} onChange={setName}
          placeholder={needsSetup ? 'Мастер' : 'Имя, которое выдал мастер'} required={!needsSetup} maxLength={100}/>}
        <Field label={role === 'DM' ? 'Пароль мастера' : 'PIN игрока'}><input required type="password" value={secret}
          autoComplete={needsSetup ? 'new-password' : 'current-password'} maxLength={role === 'PLAYER' ? 12 : 128}
          minLength={role === 'PLAYER' || needsSetup ? 4 : 1} inputMode={role === 'PLAYER' ? 'numeric' : 'text'}
          onChange={e => setSecret(e.target.value)} placeholder={role === 'PLAYER' ? 'Введите PIN' : 'Введите пароль'} /></Field>
      </Form>
    </div></div>
  </main>;
}

function Connection({ connected }: { connected: boolean }) {
  return <span className={'connection ' + (connected ? 'online' : '')} role="status">{connected ? <Wifi size={15}/> : <WifiOff size={15}/>} {connected ? 'В сети' : 'Нет связи'}</span>;
}

function DMShell({ page, logout, busy }: { page: string; logout: () => void; busy: boolean }) {
  const { state, connected, go } = useGame();
  const [drawer, showDrawer] = useState(false);
  const [character, selectCharacter] = useState<string | null>(null);
  const [preset, setPreset] = useState<EventPreset | null>(null);
  const [quick, setQuick] = useState('');
  const [adjust, setAdjust] = useState<'gold' | 'xp' | 'inspiration' | null>(null);
  const [names, setNames] = useState(false);
  const [routeKey, setRouteKey] = useState(0);
  function nav(page: string) { go(page); setQuick(''); setPreset(null); setRouteKey(k => k + 1); showDrawer(false); if (page === 'characters') selectCharacter(null); }
  function createEvent(p: EventPreset) { setPreset(p); go('events'); }
  function quickAction(action: string) {
    if (action === 'gold' || action === 'xp' || action === 'inspiration') { setAdjust(action); return; }
    if (action === 'names') { setNames(true); return; }
    if (action === 'story' || action === 'request' || action === 'letter') {
      createEvent({ type: action === 'story' ? 'STORY' : action === 'letter' ? 'SECRET_LETTER' : 'ROLL_REQUEST' });
      return;
    }
    const route = { give: 'items', image: 'images', battle: 'combat', shop: 'shops' }[action];
    if (route) { setQuick(action); go(route); setRouteKey(k => k + 1); }
  }
  const route: Record<string, React.ReactNode> = {
    home: <Dashboard nav={nav} quick={quickAction} select={id => { selectCharacter(id); go('characters'); }}/>,
    characters: <CharacterPage selected={character} select={selectCharacter}/>,
    items: <ItemLibrary key={routeKey} give={quick === 'give'}/>,
    enemies: <EnemyLibrary/>,
    events: <DMEvents preset={preset} clearPreset={() => setPreset(null)}/>,
    images: <ImageLibrary show={imageId => createEvent({ type: 'IMAGE', imageId })}/>,
    shops: <ShopLibrary quick={quick === 'shop'} openEvent={shopId => createEvent({ type: 'SHOP', shopId })}/>,
    combat: <CombatPage key={routeKey} newInitially={quick === 'battle'} sendEvent={combatId => createEvent({ type: 'COMBAT', combatId })}/>,
    dice: <DicePage/>, log: <LogPage/>, settings: <Settings/>
  };
  return <div className="shell">
    {drawer && <button className="drawer-overlay" onClick={() => showDrawer(false)} aria-label="Закрыть меню"/>}
    <aside className={'sidebar ' + (drawer ? 'drawer-open' : '')}>
      <Brand/>
      <nav aria-label="Панель мастера">{dmNav.map(([id, label, Icon]) => <button key={id} onClick={() => nav(id)} className={page === id ? 'selected' : ''} aria-current={page === id ? 'page' : undefined}><Icon size={18}/>{label}</button>)}</nav>
      <div className="sidebar-bottom"><span className="square-icon"><Shield size={17}/></span><div><strong>{state.user.name}</strong><small>Мастер</small></div>
        <Button onClick={logout} disabled={busy} className="icon-button" tone="ghost" aria-label="Выйти"><LogOut size={18}/></Button></div>
    </aside>
    <div className="workspace">
      <header className="topbar"><div className="breadcrumb"><Button className="mobile-menu icon-button" tone="ghost" onClick={() => showDrawer(true)} aria-label="Открыть меню"><Menu size={21}/></Button><span>Кампания</span><ChevronRight size={14}/><strong>{dmNav.find(n => n[0] === page)?.[1] ?? 'Обзор'}</strong></div><Connection connected={connected}/></header>
      <main className="content" id="main-content">{route[page] ?? route.home}</main>
    </div>
    {adjust && <AdjustForm field={adjust} close={() => setAdjust(null)}/>}
    {names && <NameGenerator close={() => setNames(false)}/>}
  </div>;
}

function Dashboard({ nav, quick, select }: { nav: (page: string) => void; quick: (action: string) => void; select: (id: string) => void }) {
  const { state } = useGame();
  const dm = state.dm!;
  const active = state.events.filter(e => !e.endedAt);
  const online = dm.players.filter(p => p.online);
  const shortcuts: [string, string, LucideIcon][] = [
    ['image', 'Показать изображение', ImageIcon], ['story', 'Запустить событие', ScrollText], ['battle', 'Начать бой', Swords],
    ['shop', 'Открыть магазин', ShoppingBag], ['give', 'Выдать предмет', Boxes], ['gold', 'Выдать золото', Coins],
    ['xp', 'Начислить опыт', Plus], ['inspiration', 'Выдать вдохновение', Sparkles], ['letter', 'Отправить письмо', Mail],
    ['request', 'Запросить бросок', Dice5], ['names', 'Генератор имён', WandSparkles]
  ];
  return <>
    <Heading title="Стол мастера" subtitle="Состояние кампании и управление игровой сессией" actions={<Button tone="primary" onClick={() => quick('story')}><Plus size={18}/> Новое событие</Button>}/>
    <div className="overview">
      <Card><span className="square-icon"><Users size={20}/></span><div><small>Игроки в сети</small><strong>{online.length} <span>/ {dm.players.length}</span></strong></div></Card>
      <Card><span className="square-icon"><Shield size={20}/></span><div><small>Персонажи</small><strong>{dm.characters.length}</strong></div></Card>
      <Card><span className="square-icon"><ScrollText size={20}/></span><div><small>Активные события</small><strong>{active.length}</strong></div></Card>
      <Card><span className="square-icon"><Swords size={20}/></span><div><small>Сражение</small><strong className="overview-text">{state.combat ? 'Раунд ' + state.combat.round : 'Нет боя'}</strong></div></Card>
    </div>
    <div className="dashboard-grid">
      <div>
        <Section title="Группа" actions={<Button tone="ghost" onClick={() => nav('characters')}>Все персонажи <ArrowRight size={16}/></Button>}>
          {dm.characters.length ? <div className="card-grid group-cards">{dm.characters.map(c => <CharacterCard key={c.id} character={c} player={dm.players.find(p => p.characterId === c.id)} onClick={() => select(c.id)}/>)}</div> :
            <Card><Empty title="Группа ещё не собрана"><Button onClick={() => nav('characters')}><Users size={17}/> Управлять группой</Button></Empty></Card>}
          {dm.players.length > 0 && <div className="actions connected-players">{dm.players.map(p => <Badge key={p.id} tone={p.online ? 'green' : ''}>{p.name} · {p.online ? 'в сети' : 'не в сети'}</Badge>)}</div>}
        </Section>
        <Section title="Последние броски" actions={<Button tone="ghost" onClick={() => nav('dice')}>Кубики <ArrowRight size={16}/></Button>}><RollList rolls={state.rolls.slice(0, 5)}/></Section>
      </div>
      <div>
        <Section title="Быстрые действия"><Card className="shortcut-card">{shortcuts.map(([id, label, Icon]) =>
          <button key={id} onClick={() => quick(id)}><Icon size={17}/><span>{label}</span><ChevronRight size={14}/></button>)}</Card></Section>
        <Section title="События сейчас" actions={<Button tone="ghost" onClick={() => nav('events')}>Открыть <ArrowRight size={16}/></Button>}>
          <Card className="table-card">{active.length ? active.slice(0, 5).map(e => <div key={e.id} className="line-row"><EventIcon type={e.data.type}/><strong>{e.data.name}</strong></div>) : <Empty title="Нет активных событий"/>}</Card>
        </Section>
      </div>
    </div>
  </>;
}

function PlayerShell({ page, logout, busy, eventId, setEvent }: { page: string; logout: () => void; busy: boolean; eventId: string | null; setEvent: (id: string | null) => void }) {
  const { state, connected, go } = useGame();
  const c = state.character;
  const route: Record<string, React.ReactNode> = {
    character: c && <CharacterSheet character={c}/>,
    abilities: c && <><Heading title="Способности"/><Abilities character={c}/></>,
    inventory: <PlayerInventory/>, dice: <DicePage/>, log: <LogPage/>,
    events: <PlayerEvents selected={eventId} open={setEvent}/>, combat: <PlayerCombat/>, shops: <PlayerShops/>
  };
  return <div className="player-shell">
    <header className="player-header">
      <div className="player-head-inner"><div className="identity"><PictureView id={c?.imageId ?? null} name={c?.name}/>
        <div><h2>{c?.name ?? state.user.name}</h2><small>{c ? [characterInfo(c), 'Ур. ' + c.level].filter(Boolean).join(' · ') : 'Игрок'}</small></div></div>
        <Connection connected={connected}/><Button className="icon-button" tone="ghost" disabled={busy} onClick={logout} aria-label="Выйти"><LogOut size={18}/></Button>
      </div>
      {c && <div className="player-stats"><div><Heart size={16}/><strong>{c.hp}/{c.maxHp} HP</strong>{c.tempHp > 0 && <span>+{c.tempHp}</span>}<ProgressBar tone="health" value={c.hp} max={c.maxHp}/></div><div><Coins size={16}/><strong>{c.gold} зм.</strong></div></div>}
    </header>
    {(state.combat || state.stores.length > 0) && <div className="player-context">
      {state.combat && <Button onClick={() => go('combat')} aria-pressed={page === 'combat'}><Swords size={17}/> Бой · раунд {state.combat.round}</Button>}
      {state.stores.length > 0 && <Button onClick={() => go('shops')} aria-pressed={page === 'shops'}><ShoppingBag size={17}/> Магазин</Button>}
    </div>}
    <main className="content player-content">{route[page] ?? <Card><Empty title="Мастер ещё не назначил персонажа">Пока доступны кубики, события и журнал.</Empty></Card>}</main>
    <nav className="player-nav" aria-label="Разделы игрока">{playerNav.map(([id, label, Icon]) => <button key={id}
      className={page === id ? 'selected' : ''} aria-current={page === id ? 'page' : undefined} onClick={() => { go(id); setEvent(null); }}><Icon size={21}/><span>{label}</span></button>)}</nav>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
