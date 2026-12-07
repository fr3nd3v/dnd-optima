import { useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Coins, Dice5, Heart, Pencil, Plus, Sparkles, UserRound, Wifi } from 'lucide-react';
import { abilityTypes, attributes, blankCharacter, checkBonus, modifier, signed, skills, type Character,
  type CharacterData, type Player, type Roll, type Check } from '../../shared/game.js';
import { Badge, Button, Card, CheckBox, Empty, Field, Form, Heading, Modal, NumberField, PicturePicker, PictureView, ProgressBar, Section, Select, Text } from './ui.js';
import { localId, runTask, useGame } from './session.js';

type Editor = 'character' | 'player' | 'adjust' | 'import' | null;
export const characterInfo = (c: CharacterData) => [c.race, c.className, c.subclass].filter(Boolean).join(' · ');
export function CharacterCard({ character: c, onClick, player }: { character: Character; onClick: () => void; player?: Player }) {
  return <button className="card character-card" onClick={onClick}><div className="identity"><PictureView id={c.imageId} name={c.name} />
    <div><h3>{c.name}</h3><span>{characterInfo(c) || 'Персонаж'} · ур. {c.level}</span></div>
    {player?.online && <Wifi className="online-icon" size={17} aria-label="В сети" />}</div>
    <div className="stat-line"><span><Heart size={15} /> Здоровье</span><strong>{c.hp} / {c.maxHp}</strong></div>
    <ProgressBar value={c.hp} max={c.maxHp} tone="health" />
    <div className="stat-line"><span><Coins size={15} /> {c.gold} зм.</span>{c.inspiration && <Sparkles size={16} className="gold"/>}<span>{player?.name ?? 'Свободен'}</span></div>
  </button>;
}

export function CharacterPage({ selected, select }: { selected: string | null; select: (id: string | null) => void }) {
  const { state, action, notify } = useGame();
  const dm = state.dm!;
  const c = dm.characters.find(x => x.id === selected);
  const [editor, edit] = useState<Editor>(null);
  const [player, setPlayer] = useState<Player>();
  const [adjust, setAdjust] = useState<'xp' | 'gold' | 'inspiration'>('xp');
  const close = () => edit(null);
  function openAdjust(key: typeof adjust) { setAdjust(key); edit('adjust'); }
  return <>
    <Heading title={c?.name ?? 'Игроки и персонажи'} subtitle={c ? characterInfo(c) : 'Листы персонажей и доступ к кампании'} actions={c ?
      <><Button onClick={() => select(null)}>Все персонажи</Button><Button tone="primary" onClick={() => edit('character')}><Pencil size={16}/>Редактировать</Button></> :
      <><Button onClick={() => edit('import')}><ArrowUpFromLine size={16}/> Импорт JSON</Button><Button tone="primary" onClick={() => edit('character')}><Plus size={18}/> Персонаж</Button></>} />
    {c ? <>
      <div className="actions page-actions">
        <Button onClick={() => openAdjust('xp')}><Sparkles size={16}/> Опыт</Button><Button onClick={() => openAdjust('gold')}><Coins size={16}/> Золото</Button>
        <Button onClick={() => openAdjust('inspiration')}>Вдохновение</Button>
        <a className="button button-secondary" href={`/api/characters/${c.id}/export`} download><ArrowDownToLine size={16}/> Экспорт JSON</a>
      </div>
      <CharacterSheet character={c} dm />
      <Abilities character={c} dm />
      <Section title="Личный инвентарь"><div className="card">
        {c.inventory.length ? c.inventory.map(row => <div className="line-row" key={row.item.id}><strong>{row.item.name}</strong><span>× {row.quantity} {row.equipped && '· экипирован'}</span></div>) : <Empty title="Инвентарь пуст" />}
      </div></Section>
    </> : <>
      <Section title="Персонажи" actions={dm.characters.length > 0 && <Button onClick={() => openAdjust('xp')}><Sparkles size={16}/> Начислить опыт</Button>}>
        {dm.characters.length ? <div className="card-grid">{dm.characters.map(c => <CharacterCard key={c.id} character={c} player={dm.players.find(p => p.characterId === c.id)} onClick={() => select(c.id)} />)}</div> :
          <Card><Empty title="Персонажей пока нет"><Button onClick={() => edit('character')}>Создать персонажа</Button></Empty></Card>}
      </Section>
      <Section title="Профили игроков" actions={<Button onClick={() => { setPlayer(undefined); edit('player'); }}><Plus size={16}/> Игрок</Button>}>
        <Card>{dm.players.length ? dm.players.map(p => <div className="line-row" key={p.id}><div className="identity"><UserRound size={20}/><div><strong>{p.name}</strong><small>{dm.characters.find(c => c.id === p.characterId)?.name ?? 'Персонаж не назначен'}</small></div></div>
          <Badge tone={p.online ? 'green' : ''}>{p.online ? 'В сети' : 'Не в сети'}</Badge>
          <Button onClick={() => { setPlayer(p); edit('player'); }}>Редактировать</Button></div>) : <Empty title="Профилей пока нет" />}</Card>
      </Section>
    </>}
    {editor === 'character' && <CharacterForm character={c} close={close} done={id => { select(id); close(); }} />}
    {editor === 'player' && <PlayerForm player={player} close={close} />}
    {editor === 'adjust' && <AdjustForm field={adjust} initial={c?.id} close={close} />}
    {editor === 'import' && <Modal title="Импорт персонажа" close={close}><Form submit="Импортировать" onSubmit={async () => {
      const file = (document.getElementById('characterImport') as HTMLInputElement).files?.[0];
      if (!file) throw new Error('Выберите JSON-файл.');
      if (file.size > 2_000_000) throw new Error('Файл превышает 2 МБ.');
      let data: object;
      try { data = JSON.parse(await file.text()); } catch { throw new Error('Не удалось прочитать JSON-файл.'); }
      const id = await action<string>('character.import', data);
      select(id);
      notify('Персонаж импортирован.');
    }} done={close}><Field label="Файл персонажа"><input id="characterImport" type="file" accept=".json,application/json" required /></Field></Form></Modal>}
  </>;
}

function CharacterForm({ character, close, done }: { character?: Character; close: () => void; done: (id: string) => void }) {
  const { state, save } = useGame();
  const [initial] = useState(character);
  const [c, set] = useState<CharacterData>(() => initial ?? blankCharacter());
  const setField = <K extends keyof CharacterData>(key: K, value: CharacterData[K]) => set(p => ({ ...p, [key]: value }));
  const numbers = { level: 'Уровень', hp: 'Текущие HP', maxHp: 'Максимум HP', tempHp: 'Временные HP', armor: 'Класс доспеха',
    speed: 'Скорость', initiative: 'Мод. инициативы', proficiency: 'Бонус мастерства', xp: 'Опыт', nextXp: 'XP для следующего уровня', gold: 'Золото' } as const;
  return <Modal title={character ? 'Редактировать персонажа' : 'Новый персонаж'} close={close} wide><Form onSubmit={async () => {
    const payload = initial ? Object.fromEntries(Object.entries(c)
      .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(initial[key as keyof Character]))) : c;
    done(await save('characters', payload, character?.id));
  }}>
    <div className="form-grid">
      <Text label="Имя персонажа" value={c.name} onChange={v => setField('name', v)} required maxLength={100} />
      <PicturePicker images={state.dm!.images} value={c.imageId} onChange={v => setField('imageId', v)} />
      <Text label="Раса" value={c.race} onChange={v => setField('race', v)} />
      <Text label="Класс" value={c.className} onChange={v => setField('className', v)} />
      <Text label="Подкласс" value={c.subclass} onChange={v => setField('subclass', v)} />
    </div>
    <Text label="Описание персонажа" value={c.description} onChange={v => setField('description', v)} area />
    <h3>Боевые параметры и прогресс</h3>
    <div className="form-grid">{Object.entries(numbers).map(([field, label]) => {
      const key = field as keyof typeof numbers;
      return <NumberField key={key} label={label} value={c[key]} onChange={v => setField(key, v)}
        min={key === 'level' || key === 'maxHp' ? 1 : key === 'initiative' || key === 'proficiency' ? -999 : 0} max={key === 'level' ? 20 : undefined}/>;
    })}</div>
    <CheckBox label="Есть вдохновение" checked={c.inspiration} onChange={v => setField('inspiration', v)} />
    <h3>Характеристики</h3>
    <div className="form-grid">{(Object.keys(attributes) as (keyof typeof attributes)[]).map(key =>
      <NumberField key={key} label={attributes[key]} value={c.attributes[key]} min={1} max={99} onChange={v => setField('attributes', { ...c.attributes, [key]: v })} />)}</div>
    {(['saves', 'skills'] as const).map(group => <details className="details" key={group}><summary>{group === 'saves' ? 'Спасброски' : 'Навыки'}</summary>
      {Object.entries(group === 'saves' ? attributes : skills).map(([key, label]) => {
        const training = (c[group] as Record<string, CharacterData['skills']['arcana']>)[key];
        const change = (patch: Partial<typeof training>) => setField(group, { ...c[group], [key]: { ...training, ...patch } });
        return <div key={key} className="training-row"><span>{label}</span><CheckBox label="Владение" checked={training.proficient} onChange={v => change({ proficient: v })}/>
          <input type="number" aria-label={`Ручной бонус · ${label}`} min={-999} max={999} placeholder="Авто" value={training.bonus ?? ''} onChange={e => change({ bonus: e.target.value === '' ? null : Number(e.target.value) })} /></div>;
      })}
    </details>)}
  </Form></Modal>;
}

function PlayerForm({ player, close }: { player?: Player; close: () => void }) {
  const { state, action } = useGame();
  const [name, setName] = useState(player?.name ?? '');
  const [pin, setPin] = useState('');
  const [selected, select] = useState(player?.characterId ?? '');
  const dm = state.dm!;
  return <Modal title={player ? 'Профиль игрока' : 'Новый игрок'} close={close}>
    <Form onSubmit={() => action('player.save', { id: player?.id, name, pin: pin || undefined, characterId: selected || null })} done={close}>
      <Text label="Имя для входа" value={name} onChange={setName} required maxLength={100} />
      <Field label={player ? 'Новый PIN (необязательно)' : 'PIN игрока'}><input type="password" inputMode="numeric" pattern="[0-9]{4,12}" required={!player} value={pin} onChange={e => setPin(e.target.value)} placeholder="4–12 цифр" /></Field>
      <Select label="Персонаж" value={selected} onChange={select}><option value="">Не назначен</option>
        {dm.characters.filter(c => !dm.players.some(p => p.id !== player?.id && p.characterId === c.id)).map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</Select>
    </Form>
  </Modal>;
}

export function AdjustForm({ field, initial, close }: { field: 'xp' | 'gold' | 'inspiration'; initial?: string; close: () => void }) {
  const { state, action, notify } = useGame();
  const [ids, setIds] = useState<string[]>(initial ? [initial] : []);
  const [value, setValue] = useState(0);
  const [enabled, setEnabled] = useState(true);
  return <Modal title={{ xp: 'Изменить опыт', gold: 'Изменить золото', inspiration: 'Изменить вдохновение' }[field]} close={close}>
    <Form onSubmit={async () => {
      if (!ids.length) throw new Error('Выберите персонажей.');
      await action('character.adjust', { ids, key: field, delta: value, enabled });
      notify('Листы персонажей обновлены.');
    }} done={close}>
      <fieldset><legend>Персонажи</legend>{state.dm!.characters.map(c => <CheckBox key={c.id} label={c.name} checked={ids.includes(c.id)} onChange={v => setIds(v ? [...ids, c.id] : ids.filter(id => id !== c.id))} />)}</fieldset>
      {field === 'inspiration' ? <CheckBox label="Выдать вдохновение" checked={enabled} onChange={setEnabled}/> :
        <NumberField label={field === 'xp' ? 'Изменение XP (можно со знаком минус)' : 'Изменение золота (можно со знаком минус)'} value={value} onChange={setValue} />}
    </Form>
  </Modal>;
}

export function CharacterSheet({ character: c, dm = false }: { character: Character; dm?: boolean }) {
  const { action, state, notify } = useGame();
  const [resource, setResource] = useState<CharacterData['resources'][number] | 'new' | null>(null);
  function roll(type: 'attribute' | 'skill' | 'save', value: string) {
    runTask(action<Roll>('roll', { check: { type, value } as Check, mode: 'normal', label: '', characterId: dm ? c.id : null })
      .then(result => notify(`${result.label} · ${result.total}`)), notify);
  }
  return <>
    {!dm && <Heading title="Лист персонажа" subtitle={characterInfo(c)} />}
    {c.description && <Card><p className="prewrap">{c.description}</p></Card>}
    <div className="split-grid section">
      <Card><h2>Боевые параметры</h2><dl className="metrics"><div><dt>Здоровье</dt><dd>{c.hp}/{c.maxHp}</dd></div><div><dt>Врем. HP</dt><dd>{c.tempHp}</dd></div><div><dt>Класс доспеха</dt><dd>{c.armor}</dd></div>
        <div><dt>Скорость</dt><dd>{c.speed}</dd></div><div><dt>Инициатива</dt><dd>{signed(c.initiative)}</dd></div><div><dt>Мастерство</dt><dd>{signed(c.proficiency)}</dd></div></dl></Card>
      <Card><h2>Прогресс</h2><div className="stat-line"><span>Уровень {c.level}</span><strong>{c.xp} / {c.nextXp} XP</strong></div><ProgressBar value={c.xp} max={c.nextXp} />
        <div className="stat-line inspiration"><span><Sparkles size={18} /> {c.inspiration ? 'Есть вдохновение' : 'Нет вдохновения'}</span>
          {!dm && c.inspiration && <Button onClick={() => runTask(action('inspiration.spend'), notify)}>Потратить</Button>}</div></Card>
    </div>
    <Section title="Характеристики"><div className="attribute-grid">{(Object.keys(attributes) as (keyof typeof attributes)[]).map(key =>
      <button className="card attribute" key={key} onClick={() => roll('attribute', key)} title="Выполнить проверку">
        <span>{attributes[key]}</span><strong>{c.attributes[key]}</strong><small><Dice5 size={15}/>{signed(modifier(c.attributes[key]))}</small>
      </button>)}</div></Section>
    <Section title="Ресурсы" actions={dm && <Button onClick={() => setResource('new')}><Plus size={16}/> Ресурс</Button>}>
      <Card>{c.resources.length ? c.resources.map(r => <div className="line-row" key={r.id}><div><strong>{r.name}</strong><small>{r.description}</small></div><Badge>{r.current} / {r.max}</Badge>
        <div className="actions">{dm ? <><Button onClick={() => setResource(r)}>Изменить</Button><Button disabled={r.current === r.max} onClick={() => runTask(action('character.resourceChange', { characterId: c.id, resourceId: r.id, mode: 'restore' }), notify)}>Восстановить</Button></> :
          <Button disabled={!r.current} onClick={() => runTask(action('resource.spend', { id: r.id, quantity: 1 }), notify)}>Потратить 1</Button>}</div></div>) : <Empty title="Ресурсов пока нет" />}</Card>
    </Section>
    <div className="split-grid section">
      {(['save', 'skill'] as const).map(type => <Card key={type}><h2>{type === 'save' ? 'Спасброски' : 'Навыки'}</h2>
        {Object.entries(type === 'save' ? attributes : skills).map(([key, label]) => <button key={key} className="check-row" onClick={() => roll(type, key)}>
          <span>{label}</span>{(type === 'save' ? c.saves[key as keyof typeof attributes] : c.skills[key as keyof typeof skills]).proficient && <Badge>Владение</Badge>} <strong>{signed(checkBonus(c, type, key))}</strong><Dice5 size={16} />
        </button>)}</Card>)}
    </div>
    {resource && <ResourceForm characterId={c.id} original={resource === 'new' ? undefined : resource} close={() => setResource(null)} />}
    {state.user.role === 'PLAYER' && <p className="muted note">Нажмите на характеристику, навык или спасбросок, чтобы бросить кубик.</p>}
  </>;
}

function ResourceForm({ characterId, original, close }: { characterId: string; original?: CharacterData['resources'][number]; close: () => void }) {
  const { action, notify } = useGame();
  const [r, set] = useState(original ?? { id: localId(), name: '', description: '', current: 1, max: 1 });
  return <Modal title={original ? 'Редактировать ресурс' : 'Новый ресурс'} close={close}>
    <Form onSubmit={() => action('character.resource', { characterId, resource: r, existing: Boolean(original), expectedCurrent: original?.current })} done={close}>
      <Text label="Название ресурса" value={r.name} onChange={name => set({ ...r, name })} required />
      <Text label="Описание" value={r.description} onChange={description => set({ ...r, description })} area />
      <div className="form-grid"><NumberField label="Текущее значение" value={r.current} onChange={current => set({ ...r, current })} min={0} max={r.max}/>
        <NumberField label="Максимальное значение" value={r.max} onChange={max => set({ ...r, max })} min={0} /></div>
      {original && <Button tone="danger" onClick={() => runTask(action('character.resourceChange', { characterId, resourceId: r.id, mode: 'remove' }).then(close), notify)}>Удалить ресурс</Button>}
    </Form>
  </Modal>;
}

export function Abilities({ character: c, dm = false }: { character: Character; dm?: boolean }) {
  const { action, notify } = useGame();
  const [selected, select] = useState<CharacterData['abilities'][number] | 'new' | null>(null);
  return <Section title="Способности и заклинания" actions={dm && <Button onClick={() => select('new')}><Plus size={16}/> Способность</Button>}>
    {c.abilities.length ? <div className="card-grid">{c.abilities.map(a => <Card key={a.id}><Badge>{a.type}</Badge><h3>{a.name}</h3><p className="prewrap">{a.description}</p>
      {dm ? <Button onClick={() => select(a)}>Редактировать</Button> : a.formula && <Button onClick={() => runTask(action<Roll>('ability.roll', { id: a.id }).then(r => notify(`${r.label} · ${r.total}`)), notify)}><Dice5 size={16}/> {a.formula}</Button>}
    </Card>)}</div> : <Card><Empty title="Способностей пока нет" /></Card>}
    {selected && <AbilityForm characterId={c.id} original={selected === 'new' ? undefined : selected} close={() => select(null)} />}
  </Section>;
}

function AbilityForm({ characterId, original, close }: { characterId: string; original?: CharacterData['abilities'][number]; close: () => void }) {
  const [a, set] = useState<CharacterData['abilities'][number]>(original ?? { id: localId(), name: '', description: '', type: 'Способность', formula: '' });
  const { action, notify } = useGame();
  return <Modal title={original ? 'Редактировать способность' : 'Новая способность'} close={close}><Form onSubmit={() => action('character.ability', { characterId, ability: a })} done={close}>
    <Text label="Название" value={a.name} onChange={name => set({ ...a, name })} required />
    <Select label="Тип" value={a.type} onChange={type => set({ ...a, type: type as typeof a.type })}>{abilityTypes.map(t => <option key={t}>{t}</option>)}</Select>
    <Text label="Описание" value={a.description} onChange={description => set({ ...a, description })} area />
    <Text label="Формула броска" value={a.formula} onChange={formula => set({ ...a, formula })} placeholder="1d20+3" />
    {original && <Button tone="danger" onClick={() => runTask(action('character.abilityRemove', { characterId, abilityId: a.id }).then(close), notify)}>Удалить способность</Button>}
  </Form></Modal>;
}
