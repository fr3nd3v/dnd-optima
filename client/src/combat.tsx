import { useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CircleStop, CopyPlus, Dice5, Heart, Play, Plus, Shield, Swords, Trash2, Undo2, X } from 'lucide-react';
import { type Combat, type Enemy, type EnemyData, type Participant, type Roll, signed } from '../../shared/game.js';
import { runTask, useGame } from './session.js';
import { Badge, Button, Card, CheckBox, Empty, Form, Heading, Modal, NumberField, PicturePicker, PictureView, ProgressBar, Section, Select, Text } from './ui.js';

export function EnemyLibrary() {
  const { state, action, notify } = useGame();
  const [selected, select] = useState<Enemy | 'new' | null>(null);
  return <>
    <Heading title="Противники" subtitle="Шаблоны для боевых встреч" actions={<Button tone="primary" onClick={() => select('new')}><Plus size={18}/> Противник</Button>} />
    {state.dm!.enemies.length ? <div className="card-grid">{state.dm!.enemies.map(e => <Card key={e.id}>
      <div className="identity"><PictureView id={e.imageId} name={e.name}/><div><h3>{e.name}</h3><span>{e.attacks.length} атак</span></div></div>
      <p className="actions"><Badge>HP {e.maxHp}</Badge><Badge>КД {e.armor}</Badge><Badge>Иниц. {signed(e.initiative)}</Badge></p>
      {e.description && <p className="prewrap">{e.description}</p>}
      <div className="actions"><Button onClick={() => select(e)}>Редактировать</Button>
        <Button onClick={() => runTask(action('enemy.clone', { id: e.id }), notify, 'Шаблон продублирован.')}><CopyPlus size={16}/> Дублировать</Button></div>
    </Card>)}</div> : <Card><Empty title="Противников пока нет" /></Card>}
    {selected && <EnemyForm original={selected === 'new' ? undefined : selected} close={() => select(null)}/>}
  </>;
}

function EnemyForm({ original, close }: { original?: Enemy; close: () => void }) {
  const { state, save } = useGame();
  const [e, set] = useState<EnemyData>(original ?? { name: '', description: '', imageId: null, maxHp: 10, armor: 10, initiative: 0, notes: '', attacks: [] });
  const editAttack = (index: number, patch: Partial<EnemyData['attacks'][number]>) =>
    set({ ...e, attacks: e.attacks.map((a, i) => i === index ? { ...a, ...patch } : a) });
  return <Modal title={original ? 'Шаблон противника' : 'Новый противник'} close={close} wide><Form onSubmit={() => save('enemies', e, original?.id)} done={close}>
    <Text label="Название противника" value={e.name} onChange={name => set({ ...e, name })} required/>
    <PicturePicker images={state.dm!.images} value={e.imageId} onChange={imageId => set({ ...e, imageId })}/>
    <div className="form-grid"><NumberField label="Максимальные HP" value={e.maxHp} onChange={maxHp => set({ ...e, maxHp })} min={1}/>
      <NumberField label="Класс доспеха" value={e.armor} onChange={armor => set({ ...e, armor })} min={0}/>
      <NumberField label="Мод. инициативы" value={e.initiative} onChange={initiative => set({ ...e, initiative })} /></div>
    <Text label="Описание" value={e.description} onChange={description => set({ ...e, description })} area/>
    <Text label="Заметки мастера" value={e.notes} onChange={notes => set({ ...e, notes })} area/>
    <h3>Атаки</h3>
    {e.attacks.map((a, index) => <fieldset key={index}><legend>{a.name || 'Новая атака'}</legend>
      <Text label="Название атаки" value={a.name} onChange={name => editAttack(index, { name })} required />
      <Text label="Описание атаки" value={a.description} onChange={description => editAttack(index, { description })}/>
      <div className="form-grid"><Text label="Бросок атаки" value={a.attack} onChange={attack => editAttack(index, { attack })} placeholder="1d20+4" />
        <Text label="Бросок урона" value={a.damage} onChange={damage => editAttack(index, { damage })} placeholder="1d6+2"/></div>
      <Button tone="ghost" onClick={() => set({ ...e, attacks: e.attacks.filter((_a, i) => i !== index) })}><Trash2 size={16}/> Удалить атаку</Button>
    </fieldset>)}
    <Button onClick={() => set({ ...e, attacks: [...e.attacks, { name: '', description: '', attack: '', damage: '' }] })}><Plus size={16}/> Атака</Button>
  </Form></Modal>;
}

type CombatDialog = 'add' | 'hp' | 'condition' | 'initiative' | 'round' | 'details';
export function CombatPage({ newInitially = false, sendEvent }: { newInitially?: boolean; sendEvent: (id: string) => void }) {
  const { state, action, notify } = useGame();
  const combats = state.dm!.combats;
  const [selected, select] = useState(state.combat?.id ?? combats.at(-1)?.id ?? '');
  const [newCombat, setNew] = useState(newInitially);
  const [dialog, setDialog] = useState<{ type: CombatDialog; participant?: Participant } | null>(null);
  const c = combats.find(x => x.id === selected);
  const active = c?.phase === 'active';
  const ended = c?.phase === 'ended';
  const change = (key: string, payload: object = {}) => runTask(action('combat.' + key, { id: c!.id, ...payload }), notify);
  return <>
    <Heading title="Сражение" subtitle="Инициатива, раунды и здоровье участников" actions={<Button tone="primary" onClick={() => setNew(true)}><Plus size={18}/> Сражение</Button>} />
    {!combats.length ? <Card><Empty title="Сражений пока нет"><Button onClick={() => setNew(true)}>Подготовить бой</Button></Empty></Card> :
      <div className="filters"><Select label="Сражение" value={selected} onChange={select}>
        {combats.map(c => <option value={c.id} key={c.id}>{c.name} · {c.phase === 'active' ? 'идёт' : c.phase === 'ended' ? 'завершено' : 'подготовка'}</option>)}</Select></div>}
    {c && <>
      <Card className="combat-toolbar"><div className="identity"><span className="square-icon"><Swords size={19}/></span><div><h2>{c.name}</h2><span>{active ? `Раунд ${c.round} · ${c.participants.find(p => p.id === c.turnId)?.name ?? 'Нет участников'}` : ended ? 'Завершено' : 'Подготовка'}</span></div></div>
        {!ended && <CheckBox label="Показывать игрокам HP противников" checked={c.showEnemyHp ?? false}
          onChange={visible => change('enemyHp', { visible })} />}
        <div className="actions">
          {!ended && <Button onClick={() => setDialog({ type: 'add' })}><Plus size={16}/> Участник</Button>}
          {!ended && <Button disabled={!c.participants.length} onClick={() => change('initiative', { value: null })}><Dice5 size={16}/> Бросить инициативу</Button>}
          {active ? <>
            <Button disabled={!c.participants.length} onClick={() => change('turn', { direction: -1 })}><ArrowLeft size={16}/> Назад</Button>
            <Button tone="primary" disabled={!c.participants.length} onClick={() => change('turn', { direction: 1 })}>Следующий ход <ArrowRight size={16}/></Button>
            <Button onClick={() => setDialog({ type: 'round' })}>Раунд</Button>
            <Button disabled={!c.canUndo} onClick={() => change('undo')}><Undo2 size={16}/> Отмена HP</Button>
            <Button tone="danger" onClick={() => change('end')}><CircleStop size={16}/> Завершить</Button>
          </> : <>
            <Button disabled={!c.participants.length} onClick={() => sendEvent(c.id)}>Выбрать получателей</Button>
            <Button tone="primary" disabled={!c.participants.length || Boolean(state.combat)} onClick={() => change('start')}><Play size={16}/> {ended ? 'Начать снова' : 'Начать бой'}</Button>
          </>}
        </div></Card>
      <Section title="Порядок ходов"><Card className="table-card">
        {c.participants.length ? c.participants.map((p, index) => <div key={p.id} className={'combat-row ' + (p.id === c.turnId ? 'active-turn' : '')}>
          <div className="identity"><PictureView id={p.imageId} name={p.name}/><div><h3>{p.name}</h3><small>{p.characterId ? 'Персонаж' : 'Противник'} · КД {p.armor}{p.id === c.turnId && ' · Ходит сейчас'}</small></div></div>
          <div className="combat-health"><div className="stat-line"><span><Heart size={15}/> HP</span><strong>{p.hp} / {p.maxHp}{p.tempHp > 0 && ` + ${p.tempHp}`}</strong></div><ProgressBar value={p.hp} max={p.maxHp} tone="health"/></div>
          <div className="actions"><Badge>Инициатива {p.initiative}</Badge>
            {!ended && c.participants[index - 1]?.initiative === p.initiative && <Button aria-label="Передвинуть выше" className="icon-button" onClick={() => change('order', { participantId: p.id, direction: -1 })}><ArrowUp size={16}/></Button>}
            {!ended && c.participants[index + 1]?.initiative === p.initiative && <Button aria-label="Передвинуть ниже" className="icon-button" onClick={() => change('order', { participantId: p.id, direction: 1 })}><ArrowDown size={16}/></Button>}
          </div>
          <div className="actions combat-options">
            {p.enemyId && <Button onClick={() => setDialog({ type: 'details', participant: p })}>Атаки</Button>}
            {!ended && <>
              <Button onClick={() => setDialog({ type: 'initiative', participant: p })}>Инициатива</Button>
              {active && <Button onClick={() => setDialog({ type: 'hp', participant: p })}>Урон / лечение</Button>}
              <Button onClick={() => setDialog({ type: 'condition', participant: p })}>Состояние</Button>
              {p.enemyId && <Button aria-label="Дублировать противника" className="icon-button" onClick={() => change('add', { enemyId: p.enemyId, count: 1 })}><CopyPlus size={16}/></Button>}
              <Button aria-label="Убрать участника" className="icon-button" tone="ghost" onClick={() => change('remove', { participantId: p.id })}><Trash2 size={16}/></Button>
            </>}
          </div>
          {p.conditions.length > 0 && <div className="conditions">{p.conditions.map(label => <Badge key={label}>{label}{!ended && <button className="inline-icon" aria-label={`Снять состояние «${label}»`} onClick={() => change('condition', { participantId: p.id, label, remove: true })}><X size={14}/></button>}</Badge>)}</div>}
        </div>) : <Empty title="Добавьте участников сражения" />}
      </Card></Section>
    </>}
    {newCombat && <NewCombat close={() => setNew(false)} select={select} />}
    {c && dialog && <CombatForm combat={c} type={dialog.type} participant={dialog.participant} close={() => setDialog(null)} />}
  </>;
}

function NewCombat({ close, select }: { close: () => void; select: (id: string) => void }) {
  const { action } = useGame();
  const [name, setName] = useState('');
  return <Modal title="Новое сражение" close={close}><Form onSubmit={async () => select(await action<string>('combat.create', { name }))} done={close}>
    <Text label="Название сражения" value={name} onChange={setName} required maxLength={100}/>
  </Form></Modal>;
}

function CombatForm({ combat: c, type, participant: p, close }: { combat: Combat; type: CombatDialog; participant?: Participant; close: () => void }) {
  const { state, action, notify } = useGame();
  const [target, setTarget] = useState('');
  const [source, setSource] = useState('');
  const [mode, setMode] = useState('damage');
  const [quantity, setQty] = useState(type === 'round' ? c.round : type === 'initiative' ? p?.initiative ?? 0 : 1);
  const ref = { id: c.id, participantId: p?.id };
  if (type === 'details' && p) return <Modal title={p.name} close={close}>
    {p.description && <p className="prewrap">{p.description}</p>}{p.notes && <p className="prewrap muted">{p.notes}</p>}
    {p.attacks.length ? p.attacks.map((a, i) => <Card key={i}><h3>{a.name}</h3><p className="prewrap">{a.description}</p><div className="actions">
      {(['attack', 'damage'] as const).map(kind => a[kind] && <Button key={kind} onClick={() => runTask(action<Roll>('roll', {
        check: { type: 'formula', value: a[kind] }, mode: 'normal', hidden: true, label: `${p.name} · ${a.name}`.slice(0, 100)
      }).then(r => notify(`${r.label} · ${r.total}`)), notify)}><Dice5 size={16}/> {kind === 'attack' ? 'Атака' : 'Урон'} · {a[kind]}</Button>)}
    </div></Card>) : <Empty title="Атаки не заданы" />}
  </Modal>;
  const submit = () => {
    switch (type) {
      case 'add': return action('combat.add', { ...ref, characterId: target.startsWith('c:') ? target.slice(2) : undefined,
        enemyId: target.startsWith('e:') ? target.slice(2) : undefined, count: target.startsWith('e:') ? quantity : 1 });
      case 'initiative': return action('combat.initiative', { ...ref, value: quantity });
      case 'hp': return action('combat.hp', { ...ref, mode, quantity, source });
      case 'round': return action('combat.round', { ...ref, round: quantity });
      case 'condition': return action('combat.condition', { ...ref, label: source, remove: false });
      default: return Promise.resolve();
    }
  };
  return <Modal title={{ add: 'Добавить участника', initiative: 'Инициатива', hp: 'Изменить здоровье', condition: 'Добавить состояние', round: 'Изменить раунд', details: 'Противник' }[type]} close={close}>
    <Form onSubmit={submit} done={close}>
      {p && <strong>{p.name}</strong>}
      {type === 'add' && <><Select label="Участник" value={target} onChange={setTarget} required><option value="">Выберите участника</option>
        <optgroup label="Персонажи">{state.dm!.characters.filter(ch => !c.participants.some(p => p.characterId === ch.id)).map(ch => <option value={'c:' + ch.id} key={ch.id}>{ch.name}</option>)}</optgroup>
        <optgroup label="Противники">{state.dm!.enemies.map(e => <option value={'e:' + e.id} key={e.id}>{e.name}</option>)}</optgroup></Select>
        {target.startsWith('e:') && <NumberField label="Количество экземпляров" value={quantity} min={1} max={50} onChange={setQty}/>}</>}
      {type === 'hp' && <>
        <Select label="Действие" value={mode} onChange={setMode}><option value="damage">Нанести урон</option><option value="heal">Вылечить</option><option value="temp">Установить временные HP</option></Select>
        <NumberField label="Количество HP" value={quantity} min={0} onChange={setQty}/>
        <Text label="Источник (для журнала мастера)" value={source} onChange={setSource} />
      </>}
      {type === 'condition' && <Text label="Состояние" value={source} onChange={setSource} required placeholder="Например, напуган" />}
      {type === 'round' && <NumberField label="Номер раунда" value={quantity} min={1} onChange={setQty} />}
      {type === 'initiative' && <><NumberField label="Значение инициативы" value={quantity} min={-999} max={999} onChange={setQty}/>
        <Button onClick={() => runTask(action('combat.initiative', { ...ref, value: null }).then(close), notify)}><Dice5 size={16}/> Бросить инициативу</Button></>}
    </Form>
  </Modal>;
}

export function PlayerCombat() {
  const { state } = useGame();
  const c = state.combat;
  return <><Heading title="Сражение" subtitle={c ? c.name : undefined}/>
    {!c ? <Card><Empty title="Сейчас нет активного боя"/></Card> : <>
      <Card><div className="identity"><span className="square-icon"><Swords size={20}/></span><div><h2>Раунд {c.round}</h2>
        <span>Ходит сейчас · {c.participants.find(p => p.id === c.turnId)?.name ?? 'Ожидание'}</span></div></div></Card>
      <Section title="Порядок ходов"><Card className="table-card">{c.participants.map(p => <div key={p.id} className={'line-row player-combat-row ' + (c.turnId === p.id ? 'active-turn' : '')}>
        <Shield size={17}/><div><strong>{p.name}</strong>
          {p.hp !== undefined && <small>HP {p.hp}/{p.maxHp}{p.tempHp ? ` + ${p.tempHp}` : ''}</small>}
          {p.hp !== undefined && p.maxHp !== undefined && <ProgressBar value={p.hp} max={p.maxHp} tone="health" />}
          {p.conditions && p.conditions.length > 0 && <div className="actions">{p.conditions.map(label => <Badge key={label}>{label}</Badge>)}</div>}</div>
        <Badge>{p.initiative}</Badge>{c.turnId === p.id && <Badge tone="green">Активный ход</Badge>}
      </div>)}</Card></Section>
    </>}</>;
}
