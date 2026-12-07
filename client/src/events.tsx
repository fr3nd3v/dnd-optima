import { useState } from 'react';
import { CircleStop, Dice5, Image as ImageIcon, Mail, Play, Plus, ScrollText, ShoppingBag, Sparkles, Swords } from 'lucide-react';
import { eventTypes, type EventData, type EventDraft, type EventRun, type Roll } from '../../shared/game.js';
import { runTask, useGame } from './session.js';
import { Badge, Button, Card, CheckBox, date, Empty, Form, Heading, Modal, NumberField, PicturePicker, PictureView, Section, Select, Text } from './ui.js';
import { CheckFields } from './tools.js';

const icons = { IMAGE: ImageIcon, STORY: ScrollText, SHOP: ShoppingBag, COMBAT: Swords, REWARD: Sparkles, ROLL_REQUEST: Dice5, SECRET_LETTER: Mail } as const;
export type EventPreset = { type: EventData['type']; imageId?: string; shopId?: string; combatId?: string };
const blank = (type: EventData['type']): EventData => ({
  type, name: '', description: '', imageId: null, sender: '', recipients: type === 'SECRET_LETTER' ? [] : null,
  shopId: null, combatId: null, reward: { itemId: null, quantity: 1, xp: 0, gold: 0, inspiration: false },
  check: { type: 'formula', value: '1d20' }, dc: null
});

export function DMEvents({ preset, clearPreset }: { preset: EventPreset | null; clearPreset: () => void }) {
  const { state, action, notify } = useGame();
  const [selected, select] = useState<EventDraft | 'new' | null>(null);
  const [view, setView] = useState<EventRun | null>(null);
  const close = () => { select(null); clearPreset(); };
  const drafts = state.dm!.events;
  const active = state.events.filter(e => !e.endedAt);
  return <>
    <Heading title="События" subtitle="Подготовьте сцены и отправляйте их игрокам" actions={<Button tone="primary" onClick={() => select('new')}><Plus size={18}/> Событие</Button>} />
    <Section title="Активные события"><Card className="table-card">{active.length ? active.map(run => <div className="line-row" key={run.id}><button className="text-button identity" onClick={() => setView(run)}>
      <EventIcon type={run.data.type}/><div><strong>{run.data.name}</strong><small>{eventTypes[run.data.type]} · {date(run.startedAt)}</small></div></button>
      {run.responses && <Badge>Ответов {run.responses.length}</Badge>}
      <Button onClick={() => runTask(action('event.end', { id: run.id }), notify)}><CircleStop size={16}/> Завершить</Button></div>) : <Empty title="Нет активных событий" />}</Card></Section>
    <Section title="Библиотека событий">{drafts.length ? <div className="card-grid">{drafts.map(e => <Card key={e.id}>
      <div className="identity"><EventIcon type={e.type}/><div><h3>{e.name}</h3><span>{eventTypes[e.type]}</span></div></div>
      {e.description && <p className="clipped prewrap">{e.description}</p>}
      <div className="stat-line"><span>{e.recipients ? 'Выбранные игроки · ' + e.recipients.length : 'Все игроки'}</span><time>{date(e.createdAt)}</time></div>
      <div className="actions"><Button onClick={() => select(e)}>Редактировать</Button><Button disabled={active.some(x => x.eventId === e.id)}
        onClick={() => runTask(action('event.start', { id: e.id }), notify, 'Событие запущено.')}><Play size={16}/> Запустить</Button></div>
    </Card>)}</div> : <Card><Empty title="Событий пока нет" /></Card>}</Section>
    <Section title="История запусков"><Card className="table-card">{state.events.some(e => e.endedAt) ?
      state.events.filter(e => e.endedAt).map(e => <button className="line-row text-button full" key={e.id} onClick={() => setView(e)}>
        <EventIcon type={e.data.type}/><strong>{e.data.name}</strong><time>{date(e.startedAt)}</time></button>) : <Empty title="Завершённых событий пока нет" />}</Card></Section>
    {(selected || preset) && <EventForm original={selected && selected !== 'new' ? selected : undefined} preset={preset} close={close} />}
    {view && <EventModal event={state.events.find(e => e.id === view.id) ?? view} close={() => setView(null)} />}
  </>;
}

export function EventIcon({ type }: { type: EventData['type'] }) {
  const Icon = icons[type];
  return <span className="square-icon"><Icon size={19}/></span>;
}

function EventForm({ original, preset, close }: { original?: EventDraft; preset: EventPreset | null; close: () => void }) {
  const { state, action, save, notify } = useGame();
  const dm = state.dm!;
  const [e, set] = useState<EventData>(() => {
    if (original) return original;
    const type = preset?.type ?? 'STORY';
    const name = dm.images.find(i => i.id === preset?.imageId)?.name ?? dm.shops.find(s => s.id === preset?.shopId)?.name ??
      dm.combats.find(c => c.id === preset?.combatId)?.name ?? '';
    return { ...blank(type), name, imageId: preset?.imageId ?? null, shopId: preset?.shopId ?? null, combatId: preset?.combatId ?? null };
  });
  const [launch, setLaunch] = useState(Boolean(preset));
  const [saved, setSaved] = useState(original?.id);
  function reward(patch: Partial<EventData['reward']>) { set({ ...e, reward: { ...e.reward, ...patch } }); }
  return <Modal title={original ? 'Редактировать событие' : eventTypes[e.type]} close={close} wide><Form submit={launch ? 'Сохранить и запустить' : 'Сохранить событие'} onSubmit={async () => {
    const id = await save('events', e, saved);
    setSaved(id);
    if (launch) await action('event.start', { id });
    notify(launch ? 'Событие запущено.' : 'Событие сохранено.');
  }} done={close}>
    <div className="form-grid"><Select label="Тип события" value={e.type} onChange={type => {
      const next = type as EventData['type'];
      set({ ...blank(next), name: e.name, description: e.description, imageId: e.imageId });
    }}>{Object.entries(eventTypes).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</Select>
      <Text label="Название события" value={e.name} onChange={name => set({ ...e, name })} required maxLength={100} /></div>
    {e.type === 'SECRET_LETTER' && <Text label="Отправитель" value={e.sender} onChange={sender => set({ ...e, sender })} required />}
    <Text label={e.type === 'SECRET_LETTER' ? 'Текст письма' : 'Описание'} value={e.description} onChange={description => set({ ...e, description })} area />
    <PicturePicker images={dm.images} value={e.imageId} onChange={imageId => set({ ...e, imageId })} />
    {e.type === 'SHOP' && <Select label="Магазин" value={e.shopId ?? ''} onChange={v => set({ ...e, shopId: v || null })} required><option value="">Выберите магазин</option>
      {dm.shops.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}
    {e.type === 'COMBAT' && <Select label="Сражение" value={e.combatId ?? ''} onChange={v => set({ ...e, combatId: v || null })} required><option value="">Выберите сражение</option>
      {dm.combats.filter(c => c.phase !== 'active' || c.id === e.combatId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}
    {e.type === 'ROLL_REQUEST' && <><CheckFields value={e.check} onChange={check => set({ ...e, check })} />
      <label className="field"><span>Сложность проверки</span><input type="number" min={0} value={e.dc ?? ''} placeholder="Без сложности"
        onChange={event => set({ ...e, dc: event.target.value === '' ? null : Number(event.target.value) })} /></label></>}
    {e.type === 'REWARD' && <fieldset><legend>Награда каждому получателю</legend>
      <div className="form-grid">
        <Select label="Предмет" value={e.reward.itemId ?? ''} onChange={v => reward({ itemId: v || null })}><option value="">Без предмета</option>{dm.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>
        {e.reward.itemId && <NumberField label="Количество предметов" min={1} value={e.reward.quantity} onChange={quantity => reward({ quantity })} />}
        <NumberField label="Золото" min={0} value={e.reward.gold} onChange={gold => reward({ gold })} />
        <NumberField label="Опыт" min={0} value={e.reward.xp} onChange={xp => reward({ xp })} />
      </div>
      <CheckBox label="Выдать вдохновение" checked={e.reward.inspiration} onChange={inspiration => reward({ inspiration })}/>
    </fieldset>}
    <fieldset><legend>Получатели</legend>
      {e.type !== 'SECRET_LETTER' && <CheckBox label="Все игроки" checked={e.recipients === null} onChange={v => set({ ...e, recipients: v ? null : [] })}/>}
      {e.recipients !== null && (dm.players.length ? dm.players.map(p => <CheckBox key={p.id} label={p.name} checked={e.recipients!.includes(p.id)}
        onChange={v => set({ ...e, recipients: v ? [...e.recipients!, p.id] : e.recipients!.filter(id => id !== p.id) })} />) : <p className="muted">Сначала создайте профили игроков.</p>)}
    </fieldset>
    <CheckBox label="Запустить сразу" checked={launch} onChange={setLaunch}/>
  </Form></Modal>;
}

export function PlayerEvents({ selected, open }: { selected: string | null; open: (id: string | null) => void }) {
  const { state } = useGame();
  const current = state.events.find(e => e.id === selected);
  return <>
    <Heading title="События" subtitle="Объявления, письма и проверки от мастера" />
    {state.events.length ? <Card className="table-card">{state.events.map(e => <button className="line-row text-button full" key={e.id} onClick={() => open(e.id)}>
      <EventIcon type={e.data.type}/><div><strong>{e.data.name}</strong><small>{eventTypes[e.data.type]} · {date(e.startedAt)}</small></div>
      {!e.endedAt && !e.responded && <Badge tone="green">Активно</Badge>}
    </button>)}</Card> : <Card><Empty title="Событий пока нет" /></Card>}
    {current && <EventModal event={current} close={() => open(null)}/>}
  </>;
}

export function EventModal({ event: run, close }: { event: EventRun; close: () => void }) {
  const { state, go, action, notify } = useGame();
  const data = run.data;
  const [result, setResult] = useState<Roll | null>(null);
  const [busy, setBusy] = useState(false);
  const recipientNames = data.recipients?.map(id => state.dm?.players.find(p => p.id === id)?.name).filter(Boolean).join(', ');
  async function respond() {
    setBusy(true);
    try { setResult(await action<Roll>('event.roll', { id: run.id })); }
    catch (error) { notify(error instanceof Error ? error.message : 'Бросок не выполнен.', true); }
    finally { setBusy(false); }
  }
  return <Modal title={data.name} close={close} wide={Boolean(data.imageId)}>
    <div className="stat-line"><Badge>{eventTypes[data.type]}</Badge><time>{date(run.startedAt)}</time></div>
    {data.sender && data.type === 'SECRET_LETTER' && <p>Отправитель · <strong>{data.sender}</strong></p>}
    {state.dm && <p className="muted">Получатели · {recipientNames || 'Все игроки'}</p>}
    {data.imageId && <PictureView id={data.imageId} name={data.name} className="event-image"/>}
    {data.description && <p className="prewrap event-copy">{data.description}</p>}
    {data.type === 'REWARD' && <div className="actions">
      {data.reward.gold > 0 && <Badge>{data.reward.gold} зм.</Badge>}{data.reward.xp > 0 && <Badge>{data.reward.xp} XP</Badge>}
      {data.reward.inspiration && <Badge>Вдохновение</Badge>}{data.reward.itemId && <Badge>Предмет × {data.reward.quantity}</Badge>}</div>}
    {data.type === 'SHOP' && !run.endedAt && !state.dm && <Button onClick={() => { close(); go('shops'); }}>Открыть магазин</Button>}
    {data.type === 'COMBAT' && !run.endedAt && !state.dm && <Button onClick={() => { close(); go('combat'); }}>К сражению</Button>}
    {data.type === 'ROLL_REQUEST' && <>
      {data.dc !== null && <Badge>СЛ {data.dc}</Badge>}
      {state.dm ? <p>Ответили · {run.responses?.map(id => state.dm!.players.find(p => p.id === id)?.name).filter(Boolean).join(', ') || 'Пока никто'}</p> :
        result ? <p className="dice-result">Результат <strong>{result.total}</strong> · {result.formula} [{result.dice.join(', ')}]</p> :
          run.responded ? <p>Бросок получен мастером.</p> : !run.endedAt && <Button tone="primary" disabled={busy} onClick={() => void respond()}><Dice5 size={17}/> Выполнить бросок</Button>}
    </>}
  </Modal>;
}
