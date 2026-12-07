import { useEffect, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode } from 'react';
import { BookOpen, CircleAlert, Image as ImageIcon, Shield, X } from 'lucide-react';
import type { Picture } from '../../shared/game.js';

export function Button({ className = '', tone = 'secondary', type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'secondary' | 'danger' | 'ghost' }) {
  return <button type={type} className={`button button-${tone} ${className}`} {...props} />;
}
export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={'card ' + className}>{children}</section>;
}
export function Badge({ children, tone = '' }: { children: ReactNode; tone?: string }) {
  return <span className={'badge ' + tone}>{children}</span>;
}
export function ProgressBar({ value, max, tone = '' }: { value: number; max: number; tone?: string }) {
  return <progress className={'progress ' + tone} value={Math.min(value, max || 1)} max={max || 1} aria-label="Прогресс" />;
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><BookOpen size={24} /><strong>{title}</strong>{children && <div>{children}</div>}</div>;
}
export function Heading({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return <header className="heading"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{actions && <div className="actions">{actions}</div>}</header>;
}
export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="section"><header className="section-heading"><h2>{title}</h2>{actions && <div className="actions">{actions}</div>}</header>{children}</section>;
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}
export function Text({ label, value, onChange, required, area, placeholder, type = 'text', maxLength }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean; area?: boolean; placeholder?: string; type?: string; maxLength?: number;
}) {
  const bind = { value, onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(event.target.value), required, placeholder, maxLength };
  return <Field label={label}>{area ? <textarea {...bind} rows={4} /> : <input {...bind} type={type} />}</Field>;
}
export function NumberField({ label, value, onChange, min, max, step = 1 }: {
  label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number;
}) {
  return <Field label={label}><input type="number" value={value} onChange={e => onChange(Number(e.target.value))} min={min} max={max} step={step} required /></Field>;
}
export function Select({ label, value, onChange, children, required }: {
  label: string; value: string; onChange: (value: string) => void; children: ReactNode; required?: boolean;
}) {
  return <Field label={label}><select aria-label={label} value={value} onChange={e => onChange(e.target.value)} required={required}>{children}</select></Field>;
}
export function CheckBox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="checkbox"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />{label}</label>;
}
export function PictureView({ id, name, className = '' }: { id: string | null; name?: string; className?: string }) {
  return <div className={'picture ' + className}>{id ? <img src={'/api/images/' + id} alt={name ?? ''} loading="lazy" /> : <Shield size={22} />}</div>;
}
export function PicturePicker({ images, value, onChange }: { images: Picture[]; value: string | null; onChange: (value: string | null) => void }) {
  return <Select label="Изображение" value={value ?? ''} onChange={v => onChange(v || null)}>
    <option value="">Без изображения</option>{images.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
  </Select>;
}
export function PictureEmpty() { return <div className="image-empty"><ImageIcon size={28} /></div>; }
export function ErrorText({ message }: { message: string }) {
  return message ? <div className="error" role="alert"><CircleAlert size={17} />{message}</div> : null;
}

export function Modal({ title, close, children, wide = false }: { title: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} onCancel={e => { e.preventDefault(); close(); }} aria-label={title}>
    <header className="modal-heading"><h2>{title}</h2><Button className="icon-button" tone="ghost" aria-label="Закрыть" onClick={close}><X size={21}/></Button></header>
    <div className="modal-body">{children}</div>
  </dialog>;
}

export function Form({ children, onSubmit, done, submit = 'Сохранить' }: {
  children: ReactNode; onSubmit: () => Promise<unknown>; done?: () => void; submit?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try { await onSubmit(); done?.(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Действие не выполнено.'); }
    finally { setBusy(false); }
  }
  return <form className="form" onSubmit={save}>{children}<ErrorText message={error} />
    <div className="form-footer"><Button type="submit" tone="primary" disabled={busy}>{busy ? 'Подождите…' : submit}</Button></div></form>;
}

export const date = (value: string) => new Date(value).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
