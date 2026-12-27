import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from './api.ts';

const PATHS = {
  menu: 'M4 8h16M4 16h11',
  plus: 'M12 5v14M5 12h14',
  up: 'M12 19V5M6 11l6-6 6 6',
  close: 'M6 6l12 12M18 6L6 18',
  down: 'M7 10l5 5 5-5',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  trash: 'M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13',
  stop: 'M8 8h8v8H8z',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
};
export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width="22" height="22" fill={name === 'stop' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={name === 'more' ? 2.8 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Sheet({ title, onClose, children, kind = 'sheet' }: { title: string; onClose: () => void; children: ReactNode; kind?: 'sheet' | 'menu' | 'drawer' }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal(); }, []);
  return (
    <dialog
      ref={ref} className={`sheet ${kind}`} aria-labelledby="sheet-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 id="sheet-title">{title}</h2>
          <button type="button" className="round" aria-label="Schließen" onClick={onClose}><Icon name="close" /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function CopyButton({ text, label }: { text: string | (() => Promise<string>); label?: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button type="button" className="btn small quiet" aria-label={label ? undefined : 'Kopieren'} onClick={async () => setState((await copyText(text)) ? 'ok' : 'fail')}>
      {!label && <Icon name={state === 'ok' ? 'check' : 'copy'} />}
      <span aria-live="polite">{state === 'ok' ? 'Kopiert' : state === 'fail' ? 'Kopieren nicht erlaubt' : label}</span>
    </button>
  );
}

export function Chips<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <fieldset className="chips">
      <legend>{label}</legend>
      <div>
        {options.map((o) => (
          <label key={String(o.value)}>
            <input type="radio" className="sr" name={`chip-${label}`} checked={o.value === value} onChange={() => onChange(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
