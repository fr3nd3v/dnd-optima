import { useState } from 'react';
import { BookOpen, Check as CheckIcon, Copy, Dice5, Download, EyeOff, ImagePlus, RefreshCw, Search, WandSparkles } from 'lucide-react';
import { attributes, skills, signed, type Check, type Log, type Mode, type Picture, type Roll } from '../../shared/game.js';
import { json } from './api.js';
import { runTask, useGame } from './session.js';
import { Badge, Button, Card, CheckBox, date, Empty, Field, Form, Heading, Modal, NumberField, PictureView, Section, Select, Text } from './ui.js';

const sides = [4, 6, 8, 10, 12, 20, 100];
export function CheckFields({ value, onChange, formulaField = true }: { value: Check; onChange: (check: Check) => void; formulaField?: boolean }) {
  const values = value.type === 'skill' ? skills : attributes;
  return <>
    <Select label="Вид проверки" value={value.type} onChange={type => {
      if (type === 'formula') onChange({ type, value: '1d20' });
      else if (type === 'skill') onChange({ type, value: 'perception' });
      else onChange({ type: type as 'attribute' | 'save', value: 'str' });
    }}>
      <option value="formula">Формула</option><option value="attribute">Характеристика</option><option value="skill">Навык</option><option value="save">Спасбросок</option>
    </Select>
    {value.type === 'formula' ? formulaField && <Text label="Формула" value={value.value} onChange={v => onChange({ type: 'formula', value: v })} required placeholder="1d20+3" /> :
      <Select label={value.type === 'skill' ? 'Навык' : 'Характеристика'} value={value.value} onChange={v => onChange({ ...value, value: v } as Check)}>
        {Object.entries(values).map(([k, title]) => <option value={k} key={k}>{title}</option>)}
      </Select>}
  </>;
}

export function DiceRoller() {
  const { state, action } = useGame();
  const [side, setSide] = useState(20);
  const [count, setCount] = useState(1);
  const [bonus, setBonus] = useState(0);
  const [mode, setMode] = useState<Mode>('normal');
  const [hidden, setHidden] = useState(false);
  const [label, setLabel] = useState('');
  const [characterId, setCharacter] = useState('');
  const [check, setCheck] = useState<Check>({ type: 'formula', value: '1d20' });
  const [result, setResult] = useState<Roll | null>(null);
  const manual = check.type === 'formula';
  const canAdvantage = !manual || (count === 1 && side === 20);
  return <Card className="dice-roller">
    <Form submit="Бросить кубики" onSubmit={async () => {
      const value = manual ? { type: 'formula', value: `${count}d${side}${bonus === 0 ? '' : signed(bonus)}` } : check;
      setResult(await action<Roll>('roll', { check: value, mode: canAdvantage ? mode : 'normal', label, hidden, characterId: characterId || null }));
    }}>
      <CheckFields value={check} onChange={setCheck} formulaField={false} />
      {manual && <>
        <fieldset><legend>Кубик</legend><div className="dice-types">{sides.map(n => <Button key={n} aria-pressed={side === n} onClick={() => setSide(n)}>D{n}</Button>)}</div></fieldset>
        <div className="form-grid"><NumberField label="Количество кубиков" min={1} max={99} value={count} onChange={setCount}/><NumberField label="Модификатор" min={-9999} max={9999} value={bonus} onChange={setBonus}/></div>
      </>}
      {canAdvantage && <Select label="Режим броска" value={mode} onChange={v => setMode(v as Mode)}><option value="normal">Обычный</option><option value="advantage">Преимущество</option><option value="disadvantage">Помеха</option></Select>}
      <Text label="Назначение броска" value={label} onChange={setLabel} maxLength={100} placeholder="Например, проверка ловушки" />
      {state.dm && <><Select label="От имени" value={characterId} onChange={setCharacter}><option value="">Мастер</option>{state.dm.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <CheckBox label="Скрытый бросок" checked={hidden} onChange={setHidden}/></>}
    </Form>
    {result && <div className="dice-result" key={result.id} aria-live="polite">
      <Dice5 size={28}/><strong>{result.total}</strong><div><b>{result.label}</b><small>{rollDetails(result)}</small></div>
    </div>}
  </Card>;
}

function rollDetails(roll: Roll) {
  const mode = roll.mode === 'normal' ? '' : roll.mode === 'advantage' ? ' · преимущество' : ' · помеха';
  return `${roll.formula} · [${roll.dice.join(', ')}] · мод. ${signed(roll.modifier)}${mode}${roll.dc === null ? '' : ' · СЛ ' + roll.dc}`;
}

export function RollList({ rolls }: { rolls: Roll[] }) {
  return <Card className="table-card">{rolls.length ? rolls.map(r => <div className="line-row roll-row" key={r.id}>
    <span className="roll-number">{r.total}</span><div><strong>{r.label} {r.hidden && <EyeOff size={15} aria-label="Скрытый бросок"/>}</strong><small>{r.actor} · {rollDetails(r)}</small></div><time>{date(r.time)}</time>
  </div>) : <Empty title="Бросков пока нет" />}</Card>;
}

export function DicePage() {
  const { state } = useGame();
  return <><Heading title="Кубики" subtitle="Проверки, спасброски и свободные броски" /><div className="split-grid"><DiceRoller/><Section title="История бросков"><RollList rolls={state.rolls}/></Section></div></>;
}

const logLabels: Record<string, string> = { roll: 'Кубики', hp: 'Здоровье', turn: 'Ход', combat: 'Бой', trade: 'Торговля', inventory: 'Инвентарь',
  party: 'Запасы группы', xp: 'Опыт', inspiration: 'Вдохновение', resource: 'Ресурс', gold: 'Золото', event: 'Событие' };
export function LogPage() {
  const { state } = useGame();
  const [filter, setFilter] = useState('');
  const logs = state.logs.filter(l => !filter || filter === l.type);
  return <><Heading title="Журнал" subtitle="Последние действия и изменения в кампании" /><div className="filters">
    <Select label="Тип записи" value={filter} onChange={setFilter}><option value="">Все действия</option>{Object.entries(logLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></div>
    <LogList logs={logs} /></>;
}

function LogList({ logs }: { logs: Log[] }) {
  return <Card className="table-card">{logs.length ? logs.map(l => <div className="line-row log-row" key={l.id}>
    <div><strong>{l.text}</strong><small>{l.actor} · {date(l.time)}</small></div>
    <Badge>{logLabels[l.type] ?? l.type}</Badge>{l.visibility === 'dm' && <EyeOff size={18} aria-label="Только мастеру" />}
  </div>) : <Empty title="В журнале пока нет записей" />}</Card>;
}

export function ImageLibrary({ show }: { show: (id: string) => void }) {
  const { state } = useGame();
  const [filter, setFilter] = useState('');
  const [selected, select] = useState<Picture | 'upload' | null>(null);
  const images = state.dm!.images.filter(i => i.name.toLocaleLowerCase('ru').includes(filter.trim().toLocaleLowerCase('ru')));
  return <>
    <Heading title="Изображения" subtitle="Локации, портреты и иллюстрации для событий" actions={<Button tone="primary" onClick={() => select('upload')}><ImagePlus size={18}/> Загрузить</Button>} />
    <div className="filters"><Field label="Поиск"><div className="search"><Search size={16}/><input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Найти изображение" /></div></Field></div>
    {images.length ? <div className="card-grid image-grid">{images.map(i => <Card key={i.id}>
      <PictureView id={i.id} name={i.name} className="library-image"/><h3>{i.name}</h3>
      <div className="actions"><Button onClick={() => show(i.id)}>Показать игрокам</Button><Button onClick={() => select(i)}>Редактировать</Button></div>
    </Card>)}</div> : <Card><Empty title={filter ? 'Изображения не найдены' : 'Библиотека пуста'} /></Card>}
    {selected && <ImageForm original={selected === 'upload' ? undefined : selected} close={() => select(null)}/>}
  </>;
}

function ImageForm({ original, close }: { original?: Picture; close: () => void }) {
  const { write, notify } = useGame();
  const [name, setName] = useState(original?.name ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [confirm, setConfirm] = useState(false);
  return <Modal title={original ? 'Изображение' : 'Загрузить изображение'} close={close}><Form submit={original ? 'Сохранить' : 'Загрузить'} onSubmit={async () => {
    if (original) return write('/images/' + original.id, json({ name }, 'PATCH'));
    if (!file) throw new Error('Выберите файл.');
    if (file.size > 10 * 1024 * 1024) throw new Error('Файл превышает 10 МБ.');
    return write('/images', { method: 'POST', headers: { 'Content-Type': file.type, 'X-Image-Name': encodeURIComponent(name) }, body: file });
  }} done={close}>
    {original ? <PictureView id={original.id} name={original.name} className="library-image"/> : <Field label="Файл (JPG, PNG, WEBP, GIF до 10 МБ)"><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" required onChange={e => {
      const file = e.target.files?.[0] ?? null;
      setFile(file);
      if (file && !name) setName(file.name.replace(/\.[^.]+$/, '').slice(0, 100));
    }} /></Field>}
    <Text label="Название изображения" value={name} onChange={setName} required maxLength={100} />
    {original && <Button tone="danger" onClick={() => {
      if (!confirm) { setConfirm(true); return; }
      runTask(write('/images/' + original.id, { method: 'DELETE' }).then(close), notify);
    }}>{confirm ? 'Подтвердить удаление' : 'Удалить изображение'}</Button>}
  </Form></Modal>;
}

const names = {
  'Человек': [['Аль', 'Мар', 'Рен', 'Эд', 'Кай', 'Вал', 'Лис', 'Тар'], ['вин', 'ион', 'ина', 'ис', 'елла', 'ар', 'рик', 'ия']],
  'Эльф': [['Лиа', 'Аэ', 'Таль', 'Силь', 'Фаэ', 'Эла', 'Наэ', 'Иль'], ['риэль', 'рин', 'вэн', 'нари', 'лиан', 'лора', 'вин', 'сиэль']],
  'Дворф': [['Бор', 'Гар', 'Дур', 'Тор', 'Гран', 'Маг', 'Брун', 'Хал'], ['дин', 'гар', 'мунд', 'рун', 'да', 'дрик', 'грим', 'дра']],
  'Орк': [['Гор', 'Ур', 'Мог', 'Краш', 'Грум', 'Баг', 'Аз', 'Даг'], ['гаш', 'тук', 'шак', 'рак', 'рок', 'на', 'гора', 'зог']],
  'Гном': [['Мик', 'Фин', 'Пин', 'Зин', 'Тик', 'Глип', 'Ним', 'Клик'], ['лет', 'кин', 'на', 'тик', 'мель', 'за', 'рика', 'вин']],
  'Тифлинг': [['Аз', 'Мор', 'Кса', 'Иф', 'Люц', 'Аст', 'Вель', 'Рав'], ['риэль', 'фер', 'рия', 'на', 'ази', 'шар', 'мар', 'ет']],
  'Универсальное фэнтези': [['Лай', 'Зар', 'Нир', 'Али', 'Рун', 'Деа', 'Тер', 'Эв'], ['ан', 'иса', 'вин', 'риан', 'ор', 'алия', 'ад', 'тис']]
} as const;
type NameKind = keyof typeof names;
const pick = (list: readonly string[]) => list[Math.floor(Math.random() * list.length)];

export function NameGenerator({ close }: { close: () => void }) {
  const { notify } = useGame();
  const [category, setCategory] = useState<NameKind>('Универсальное фэнтези');
  const [value, setValue] = useState('');
  const [copied, setCopied] = useState(false);
  function generate() {
    const [prefixes, suffixes] = names[category];
    const prefix = pick(prefixes);
    const suffix = pick(suffixes);
    setValue(prefix + (prefix + suffix === value ? pick(suffixes.filter(part => part !== suffix)) : suffix));
    setCopied(false);
  }
  async function copy() {
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(value);
      else {
        const input = document.getElementById('generated-name') as HTMLInputElement;
        input.select();
        if (!document.execCommand('copy')) throw new Error('Буфер обмена недоступен.');
      }
      setCopied(true);
    } catch { notify('Выделите имя и скопируйте вручную.', true); }
  }
  return <Modal title="Генератор имён" close={close}>
    <Select label="Категория имени" value={category} onChange={v => { setCategory(v as NameKind); setValue(''); setCopied(false); }}>{Object.keys(names).map(x => <option key={x}>{x}</option>)}</Select>
    {value && <Field label="Имя"><input id="generated-name" className="generated-name" readOnly value={value} /></Field>}
    <div className="actions"><Button tone="primary" onClick={generate}>
      {value ? <RefreshCw size={17}/> : <WandSparkles size={17}/>} {value ? 'Ещё имя' : 'Сгенерировать'}</Button>
      <Button disabled={!value} onClick={() => void copy()}>{copied ? <CheckIcon size={17}/> : <Copy size={17}/>} {copied ? 'Скопировано' : 'Копировать'}</Button></div>
  </Modal>;
}

export function Settings() {
  const { state, action, write, notify } = useGame();
  const [adventure, setAdventure] = useState(false);
  const [names, setNames] = useState(false);
  const [path, setPath] = useState('');
  const [working, setWorking] = useState(false);
  async function backup() {
    setWorking(true);
    try {
      const data = await write<{ result: string }>('/backup', { method: 'POST' });
      setPath(data.result);
      notify('Резервная копия создана.');
    } catch (error) { notify(error instanceof Error ? error.message : 'Не удалось создать копию.', true); }
    finally { setWorking(false); }
  }
  return <>
    <Heading title="Настройки" subtitle="Локальные данные и инструменты мастера" />
    <div className="split-grid"><Card><h2><Download size={20}/> Резервная копия</h2><p>Сохраните базу кампании и загруженные изображения на компьютере мастера.</p>
      <Button tone="primary" disabled={working} onClick={() => void backup()}>{working ? 'Копирование…' : 'Создать резервную копию'}</Button>{path && <p><code>{path}</code></p>}</Card>
      <Card><h2><BookOpen size={20}/> Генератор имён</h2><p>Случайные имена для персонажей, встреч и торговцев.</p><Button onClick={() => setNames(true)}><WandSparkles size={17}/> Открыть генератор</Button></Card></div>
    <Section title="Приключения">
      <Card><h2>Особо крепкое пиво</h2><p>Три готовых героя 1-го уровня, шесть сцен, раздатки и три встречи. На 2–4 часа.</p>
        <div className="actions">
          <Button tone="primary" disabled={state.dm!.mostPotentBrewInstalled} onClick={() => setAdventure(true)}>
            {state.dm!.mostPotentBrewInstalled ? 'Приключение загружено' : 'Загрузить приключение'}
          </Button>
          <a className="button button-secondary" href="/api/adventures/most-potent-brew/guide" target="_blank" rel="noreferrer">Памятка мастера</a>
        </div>
      </Card>
    </Section>
    {adventure && <Modal title="Загрузить «Особо крепкое пиво»" close={() => setAdventure(false)}>
      <Form submit="Загрузить в кампанию" onSubmit={async () => {
        await action('adventure.installMostPotentBrew');
        notify('Приключение загружено. Назначьте готовых героев игрокам.');
      }} done={() => setAdventure(false)}>
        <p>В кампанию добавятся снаряжение, черновики сцен и боёв, а также недостающие листы героев. Мастер сам запускает сцены и бои.</p>
      </Form>
    </Modal>}
    {names && <NameGenerator close={() => setNames(false)}/>}
  </>;
}
