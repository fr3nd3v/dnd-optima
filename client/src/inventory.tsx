import { useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Coins, Package, Plus, Search, Shield } from 'lucide-react';
import { categories, rarities, type InventoryItem, type Item, type ItemData, type Shop, type ShopData } from '../../shared/game.js';
import { Badge, Button, Card, CheckBox, Empty, Field, Form, Heading, Modal, NumberField, PicturePicker, PictureView, Section, Select, Text } from './ui.js';
import { runTask, useGame } from './session.js';

type ItemAction = { row: InventoryItem; deposit: boolean };
const blankItem: ItemData = { name: '', description: '', imageId: null, category: 'Обычный предмет', rarity: 'Обычный',
  price: 0, weight: 0, equippable: false, consumable: false };

export function ItemCard({ item, metadata, children }: { item: Item; metadata?: string; children?: React.ReactNode }) {
  return <Card className="item-card">
    <div className="identity"><PictureView id={item.imageId} name={item.name} /><div><h3>{item.name}</h3><span>{item.category} · {item.rarity}</span></div></div>
    {item.description && <p className="prewrap">{item.description}</p>}
    <div className="stat-line"><span><Coins size={15}/> {item.price} зм. · {item.weight} { item.weight === 1 ? 'фунт' : 'фнт'}</span>{metadata && <Badge>{metadata}</Badge>}</div>
    {children && <div className="actions">{children}</div>}
  </Card>;
}

export function PlayerInventory() {
  const { state, action, notify } = useGame();
  const c = state.character;
  const [party, setParty] = useState(false);
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState('');
  const [transfer, setTransfer] = useState<ItemAction | 'gold' | null>(null);
  const rows = (party ? state.party.inventory : c?.inventory ?? []).filter(({ item }) =>
    (!category || item.category === category) && searchable(item.name + ' ' + item.description, filter));
  return <>
    <Heading title="Инвентарь" subtitle="Снаряжение и общие запасы группы" />
    <div className="segmented" aria-label="Инвентарь"><Button aria-pressed={!party} onClick={() => setParty(false)}>Личный</Button><Button aria-pressed={party} onClick={() => setParty(true)}>Общий</Button></div>
    {!c && !party && <Card><Empty title="Мастер ещё не назначил персонажа" /></Card>}
    {(c || party) && <>
      <Card className="wallet"><Coins size={23}/><div><small>{party ? 'Золото группы' : 'Личный кошелёк'}</small><strong>{party ? state.party.gold : c?.gold} зм.</strong></div>
        {c && <Button onClick={() => setTransfer('gold')}>Перевести золото</Button>}</Card>
      <Filters filter={filter} setFilter={setFilter} category={category} setCategory={setCategory}/>
      {rows.length ? <div className="card-grid">{rows.map(row => <ItemCard key={row.item.id} item={row.item} metadata={`× ${row.quantity}${row.equipped ? ' · экипирован' : ''}`}>
        {c && <>
          {!party && row.item.equippable && <Button onClick={() => runTask(action('inventory.equip', { itemId: row.item.id }), notify)}>{row.equipped ? 'Снять' : 'Экипировать'}</Button>}
          {!party && row.item.consumable && <Button onClick={() => runTask(action('inventory.use', { itemId: row.item.id }), notify)}>Использовать</Button>}
          <Button onClick={() => setTransfer({ row, deposit: !party })}>{party ? <ArrowDownToLine size={16}/> : <ArrowUpFromLine size={16}/>} {party ? 'Забрать' : 'В общую сумку'}</Button>
        </>}
      </ItemCard>)}</div> : <Card><Empty title={filter || category ? 'Предметы не найдены' : 'Инвентарь пуст'} /></Card>}
    </>}
    {transfer && <Transfer transfer={transfer} close={() => setTransfer(null)} />}
  </>;
}

function Transfer({ transfer, close }: { transfer: ItemAction | 'gold'; close: () => void }) {
  const { state, action } = useGame();
  const [quantity, setQty] = useState(1);
  const [deposit, setDeposit] = useState(true);
  const gold = transfer === 'gold';
  const max = gold ? (deposit ? state.character?.gold ?? 0 : state.party.gold) : transfer.row.quantity;
  return <Modal title={gold ? 'Перевести золото' : transfer.deposit ? 'В общую сумку' : 'Из общей сумки'} close={close}><Form
    onSubmit={() => gold ? action('party.gold', { quantity, deposit }) : action('party.item', { itemId: transfer.row.item.id, quantity, deposit: transfer.deposit })} done={close} submit="Перевести">
    {gold ? <Select label="Направление" value={deposit ? 'in' : 'out'} onChange={v => setDeposit(v === 'in')}><option value="in">В общий кошелёк</option><option value="out">Из общего кошелька</option></Select> : <strong>{transfer.row.item.name}</strong>}
    <NumberField label="Количество" value={quantity} min={1} max={max} onChange={setQty} /><small className="muted">Доступно {max}</small>
  </Form></Modal>;
}

function searchable(text: string, filter: string) { return text.toLocaleLowerCase('ru').includes(filter.trim().toLocaleLowerCase('ru')); }
function Filters({ filter, setFilter, category, setCategory }: { filter: string; setFilter: (s: string) => void; category: string; setCategory: (s: string) => void }) {
  return <div className="filters"><Field label="Поиск"><div className="search"><Search size={16}/><input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Найти предмет" /></div></Field>
    <Select label="Категория" value={category} onChange={setCategory}><option value="">Все категории</option>{categories.map(c => <option key={c}>{c}</option>)}</Select></div>;
}

export function ItemLibrary({ give = false }: { give?: boolean }) {
  const { state } = useGame();
  const [tab, setTab] = useState<'library' | 'party'>('library');
  const [editing, edit] = useState<Item | 'new' | null>(null);
  const [giving, setGiving] = useState<Item | 'any' | null>(give ? 'any' : null);
  const [gold, setGold] = useState(false);
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState('');
  const party = tab === 'party';
  const items = (party ? state.party.inventory.map(r => r.item) : state.dm!.items).filter(i =>
    (!category || i.category === category) && searchable(i.name + ' ' + i.description, filter));
  return <>
    <Heading title="Предметы" subtitle="Библиотека снаряжения и запасы группы"
      actions={<><Button onClick={() => setGiving('any')}><Package size={17}/> Управлять запасами</Button><Button tone="primary" onClick={() => edit('new')}><Plus size={18}/> Предмет</Button></>} />
    <div className="segmented"><Button aria-pressed={!party} onClick={() => setTab('library')}>Библиотека</Button><Button aria-pressed={party} onClick={() => setTab('party')}>Общий инвентарь</Button></div>
    {party && <Card className="wallet"><Coins size={23}/><div><small>Общий кошелёк</small><strong>{state.party.gold} зм.</strong></div><Button onClick={() => setGold(true)}>Изменить золото</Button></Card>}
    <Filters filter={filter} setFilter={setFilter} category={category} setCategory={setCategory}/>
    {items.length ? <div className="card-grid">{items.map(i => <ItemCard key={i.id} item={i} metadata={party ? '× ' + state.party.inventory.find(r => r.item.id === i.id)?.quantity : undefined}>
      <Button onClick={() => edit(i)}>Редактировать</Button><Button onClick={() => setGiving(i)}>{party ? 'Количество' : 'Выдать'}</Button>
    </ItemCard>)}</div> : <Card><Empty title={filter || category ? 'Предметы не найдены' : 'Предметов пока нет'} /></Card>}
    {editing && <ItemForm original={editing === 'new' ? undefined : editing} close={() => edit(null)} />}
    {giving && <StockForm item={giving === 'any' ? undefined : giving} party={party} close={() => setGiving(null)} />}
    {gold && <PartyGoldForm close={() => setGold(false)} />}
  </>;
}

function ItemForm({ original, close }: { original?: Item; close: () => void }) {
  const { state, save } = useGame();
  const [i, set] = useState<ItemData>(original ?? blankItem);
  return <Modal title={original ? 'Редактировать предмет' : 'Новый предмет'} close={close}><Form onSubmit={() => save('items', i, original?.id)} done={close}>
    <Text label="Название предмета" value={i.name} onChange={name => set({ ...i, name })} required />
    <Text label="Описание" value={i.description} onChange={description => set({ ...i, description })} area />
    <PicturePicker images={state.dm!.images} value={i.imageId} onChange={imageId => set({ ...i, imageId })} />
    <div className="form-grid">
      <Select label="Категория" value={i.category} onChange={category => set({ ...i, category: category as ItemData['category'] })}>{categories.map(c => <option key={c}>{c}</option>)}</Select>
      <Select label="Редкость" value={i.rarity} onChange={rarity => set({ ...i, rarity: rarity as ItemData['rarity'] })}>{rarities.map(r => <option key={r}>{r}</option>)}</Select>
      <NumberField label="Цена, зм." value={i.price} onChange={price => set({ ...i, price })} min={0} />
      <NumberField label="Вес, фнт" value={i.weight} onChange={weight => set({ ...i, weight })} min={0} step={0.01} />
    </div>
    <CheckBox label="Можно экипировать" checked={i.equippable} onChange={equippable => set({ ...i, equippable })} />
    <CheckBox label="Расходуемый предмет" checked={i.consumable} onChange={consumable => set({ ...i, consumable })} />
  </Form></Modal>;
}

function StockForm({ item, party, close }: { item?: Item; party: boolean; close: () => void }) {
  const { state, action } = useGame();
  const [owner, setOwner] = useState(party ? 'party' : '');
  const [itemId, setItemId] = useState(item?.id ?? '');
  const [quantity, setQty] = useState(1);
  const [add, setAdd] = useState(!party);
  const inventory = owner === 'party' ? state.party.inventory : state.dm!.characters.find(c => c.id === owner)?.inventory;
  const existing = inventory?.find(row => row.item.id === itemId)?.quantity ?? 0;
  return <Modal title="Управление запасами" close={close}><Form onSubmit={() => action('inventory.edit', { owner, itemId, quantity, add })} done={close}>
    <Select label="Инвентарь" value={owner} onChange={setOwner} required><option value="">Выберите инвентарь</option><option value="party">Общий</option>
      {state.dm!.characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
    <Select label="Предмет" value={itemId} onChange={setItemId} required><option value="">Выберите предмет</option>
      {state.dm!.items.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</Select>
    <Select label="Операция" value={add ? 'add' : 'set'} onChange={v => { setAdd(v === 'add'); setQty(v === 'add' ? 1 : existing); }}>
      <option value="add">Добавить к запасам</option><option value="set">Установить количество (0 убирает предмет)</option></Select>
    <NumberField label="Количество" value={quantity} onChange={setQty} min={add ? 1 : 0} />
    <small className="muted">Сейчас в инвентаре {existing}</small>
  </Form></Modal>;
}

function PartyGoldForm({ close }: { close: () => void }) {
  const { state, action } = useGame();
  const [gold, setGold] = useState(state.party.gold);
  return <Modal title="Золото группы" close={close}><Form onSubmit={() => action('party.setGold', { gold })} done={close}><NumberField label="Общий запас золота" value={gold} onChange={setGold} min={0} /></Form></Modal>;
}

export function ShopLibrary({ openEvent, quick = false }: { openEvent: (shopId: string) => void; quick?: boolean }) {
  const { state, action, notify } = useGame();
  const [editing, edit] = useState<Shop | 'new' | null>(null);
  return <>
    <Heading title="Магазины" subtitle="Ассортимент, цены и доступ игроков" actions={<Button tone="primary" onClick={() => edit('new')}><Plus size={18}/> Магазин</Button>} />
    {state.dm!.shops.length ? <div className="card-grid">{state.dm!.shops.map(s => {
      const runs = state.events.filter(e => !e.endedAt && e.data.type === 'SHOP' && e.data.shopId === s.id);
      return <Card key={s.id}><div className="identity"><PictureView id={s.imageId} name={s.name}/><div><h3>{s.name}</h3><span>{s.stock.length} поз. · {runs.length ? 'Открыт' : 'Закрыт'}</span></div></div>
        {s.description && <p className="prewrap">{s.description}</p>}
        <div className="actions"><Button onClick={() => edit(s)}>Ассортимент</Button>
          <Button tone={quick ? 'primary' : 'secondary'} onClick={() => openEvent(s.id)}>Открыть для игроков</Button>
          {runs.length > 0 && <Button onClick={() => runTask(Promise.all(runs.map(run => action('event.end', { id: run.id }))), notify)}>Закрыть</Button>}
        </div></Card>;
    })}</div> : <Card><Empty title="Магазинов пока нет"><Button onClick={() => edit('new')}>Создать магазин</Button></Empty></Card>}
    {editing && <ShopForm original={editing === 'new' ? undefined : editing} close={() => edit(null)} />}
  </>;
}

function ShopForm({ original, close }: { original?: Shop; close: () => void }) {
  const { state, save } = useGame();
  const [s, set] = useState<ShopData>(original ?? { name: '', description: '', imageId: null, stock: [] });
  const [itemId, setItemId] = useState('');
  const items = state.dm!.items;
  function stock(itemId: string, change: Partial<ShopData['stock'][number]>) {
    set({ ...s, stock: s.stock.map(row => row.itemId === itemId ? { ...row, ...change } : row) });
  }
  return <Modal title={original ? 'Ассортимент магазина' : 'Новый магазин'} close={close} wide><Form onSubmit={() => save('shops', {
    ...s, expectedStock: original?.stock
  }, original?.id)} done={close}>
    <Text label="Название магазина" value={s.name} onChange={name => set({ ...s, name })} required />
    <Text label="Описание" value={s.description} onChange={description => set({ ...s, description })} area />
    <PicturePicker images={state.dm!.images} value={s.imageId} onChange={imageId => set({ ...s, imageId })} />
    <h3>Товары</h3>
    {s.stock.map(row => <div className="stock-row" key={row.itemId}><strong>{items.find(i => i.id === row.itemId)?.name}</strong>
      <div className="form-grid">
        <NumberField label="В наличии" value={row.quantity} min={0} onChange={quantity => stock(row.itemId, { quantity })} />
        <NumberField label="Цена для игрока" value={row.buy} min={0} onChange={buy => stock(row.itemId, { buy })} />
        <Field label="Цена выкупа"><input type="number" value={row.sell ?? ''} min={0} placeholder="Не выкупается" onChange={e => stock(row.itemId, { sell: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
      </div><Button tone="ghost" onClick={() => set({ ...s, stock: s.stock.filter(r => r.itemId !== row.itemId) })}>Удалить из ассортимента</Button></div>)}
    <Select label="Добавить из библиотеки" value={itemId} onChange={setItemId}><option value="">Выберите предмет</option>
      {items.filter(i => !s.stock.some(r => r.itemId === i.id)).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}</Select>
    <Button disabled={!itemId} onClick={() => { const i = items.find(i => i.id === itemId)!; set({ ...s, stock: [...s.stock, { itemId, quantity: 1, buy: i.price, sell: null }] }); setItemId(''); }}>Добавить товар</Button>
  </Form></Modal>;
}

export function PlayerShops() {
  const { state } = useGame();
  const [trade, setTrade] = useState<{ shop: Shop; item: Item; row: ShopData['stock'][number]; sell: boolean } | null>(null);
  return <>
    <Heading title="Магазины" subtitle="Торговцы, доступные сейчас" />
    {!state.stores.length && <Card><Empty title="Магазины закрыты" /></Card>}
    {state.stores.map(s => <Section key={s.id} title={s.name}>
      {s.imageId && <PictureView id={s.imageId} name={s.name} className="shop-image" />}
      {s.description && <p className="prewrap section-copy">{s.description}</p>}
      <div className="card-grid">{s.stock.map(row => {
        const item = state.storeItems.find(i => i.id === row.itemId)!;
        const owned = state.character?.inventory.find(i => i.item.id === row.itemId)?.quantity ?? 0;
        return <ItemCard key={item.id} item={item} metadata={`В наличии ${row.quantity}`}>
          <Button disabled={!state.character || !row.quantity || row.buy > state.character.gold} onClick={() => setTrade({ shop: s, item, row, sell: false })}>Купить · {row.buy} зм.</Button>
          {row.sell !== null && <Button disabled={!owned} onClick={() => setTrade({ shop: s, item, row, sell: true })}>Продать · {row.sell} зм.</Button>}
        </ItemCard>;
      })}</div>{!s.stock.length && <Card><Empty title="Нет товаров" /></Card>}
    </Section>)}
    {trade && <TradeForm trade={trade} close={() => setTrade(null)} />}
  </>;
}

function TradeForm({ trade, close }: { trade: { shop: Shop; item: Item; row: ShopData['stock'][number]; sell: boolean }; close: () => void }) {
  const { state, action, notify } = useGame();
  const [quantity, setQty] = useState(1);
  const { shop, item, row, sell } = trade;
  const current = state.stores.find(s => s.id === shop.id)?.stock.find(r => r.itemId === item.id);
  const price = (sell ? row.sell : row.buy) ?? 0;
  const gold = state.character?.gold ?? 0;
  const max = sell ? state.character?.inventory.find(r => r.item.id === item.id)?.quantity ?? 0 :
    Math.min(current?.quantity ?? 0, price > 0 ? Math.floor(gold / price) : row.quantity);
  return <Modal title={sell ? 'Продажа' : 'Покупка'} close={close}><Form onSubmit={async () => {
    await action('shop.trade', { shopId: shop.id, itemId: item.id, quantity, sell, expectedPrice: price });
    notify(sell ? 'Предмет продан.' : 'Предмет приобретён.');
  }} done={close} submit={sell ? 'Продать' : 'Купить'}>
    <div className="identity"><Shield size={22}/><strong>{item.name}</strong></div>
    <NumberField label="Количество" value={quantity} min={1} max={max} onChange={setQty} />
    <p>Итого <strong>{price * quantity} зм.</strong></p>
  </Form></Modal>;
}
