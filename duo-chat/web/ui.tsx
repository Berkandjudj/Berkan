import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from './api.ts';

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal(); }, []);
  return (
    <dialog
      ref={ref} className="sheet" aria-labelledby="sheet-title"
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 id="sheet-title">{title}</h2>
          <button type="button" className="btn quiet" onClick={onClose}>Schließen</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function CopyButton({ text, label = 'Kopieren' }: { text: string | (() => Promise<string>); label?: string }) {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button type="button" className="btn small quiet" onClick={async () => setState((await copyText(text)) ? 'ok' : 'fail')}>
      <span aria-live="polite">{state === 'ok' ? 'Kopiert' : state === 'fail' ? 'Kopieren nicht erlaubt' : label}</span>
    </button>
  );
}

export function Select<T extends string | number>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return (
    <label className="select">
      <span>{label}</span>
      <select value={String(value)} disabled={disabled} onChange={(e) => onChange(options.find((o) => String(o.value) === e.target.value)!.value)}>
        {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
      </select>
    </label>
  );
}
