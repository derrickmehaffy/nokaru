/**
 * The web's shared controls. Every page builds from these so focus, labels, errors and motion behave
 * the same everywhere. Styles are in kit.css.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Link } from '@tanstack/react-router';
import { errorText } from '../data/api';
import { Icon, type IconName } from './Icon';
import './kit.css';

type Tone = 'primary' | 'quiet' | 'danger' | 'ghost';

export function Button({
  tone = 'quiet',
  icon,
  busy,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; icon?: IconName; busy?: boolean }) {
  return (
    <button type="button" {...rest} className={`btn btn-${tone} ${className}`} aria-busy={busy || undefined} disabled={rest.disabled || busy}>
      {icon ? <Icon name={icon} size={18} /> : null}
      {children}
    </button>
  );
}

export function ButtonLink({ to, tone = 'quiet', icon, children }: { to: string; tone?: Tone; icon?: IconName; children: ReactNode }) {
  return (
    <Link to={to} className={`btn btn-${tone}`}>
      {icon ? <Icon name={icon} size={18} /> : null}
      {children}
    </Link>
  );
}

/** A labelled control with an optional hint and error, wired with aria-describedby. */
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint ? (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field-error" id={errId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={`input ${p.className ?? ''}`} />;
export const TextArea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={`input ${p.className ?? ''}`} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={`input ${p.className ?? ''}`} />;

/**
 * A side panel for detail and editing, on the native <dialog> (focus moves in, Esc closes, the
 * page behind is inert). Desktop: a sheet from the right. Phone: full width from the bottom.
 */
export function Panel({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // The default action, when there is one, gets focus (showModal would pick the close button).
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`panel${wide ? ' panel-wide' : ''}`}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? (
        <div className="panel-inner">
          <header className="panel-head">
            <h2 id={titleId}>{title}</h2>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <Icon name="close" size={20} />
            </button>
          </header>
          <div className="panel-body">{children}</div>
          {footer ? <footer className="panel-foot">{footer}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}

/* Toasts: one polite live region, a short line, an optional Undo. */
type ToastItem = { id: number; text: string; action?: { label: string; run: () => void }; tone?: 'error' };
const ToastCtx = createContext<{ toast: (text: string, action?: ToastItem['action']) => void; fail: (e: unknown) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((t: Omit<ToastItem, 'id'>) => {
    const id = ++seq.current;
    setItems((xs) => [...xs.slice(-2), { ...t, id }]);
    window.setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), t.action ? 8000 : 5000);
  }, []);
  const toast = useCallback((text: string, action?: ToastItem['action']) => push({ text, action }), [push]);
  const fail = useCallback((e: unknown) => push({ text: errorText(e), tone: 'error' }), [push]);
  return (
    <ToastCtx.Provider value={{ toast, fail }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast${t.tone === 'error' ? ' toast-error' : ''}`}>
            <span>{t.text}</span>
            {t.action ? (
              <button
                type="button"
                onClick={() => {
                  t.action!.run();
                  setItems((xs) => xs.filter((x) => x.id !== t.id));
                }}
              >
                {t.action.label}
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const v = useContext(ToastCtx);
  if (!v) throw new Error('useToast outside ToastProvider');
  return v;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <p className="loading" role="status">
      <span className="spinner" aria-hidden="true" />
      {label}…
    </p>
  );
}

/** A step control for numbers (weights, reps, millilitres): − value + with a typed input. */
export function Stepper({ label, value, onChange, step = 1, min = 0, max = 9999, unit, decimals = 0 }: { label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; unit?: string; decimals?: number }) {
  const id = useId();
  const clamp = (v: number) => Math.min(max, Math.max(min, Math.round(v * 10 ** decimals) / 10 ** decimals));
  return (
    <div className="stepper" role="group" aria-labelledby={`${id}-l`}>
      <span id={`${id}-l`} className="stepper-label">
        {label}
      </span>
      <button type="button" className="icon-btn" aria-label={`Less ${label.toLowerCase()}`} onClick={() => onChange(clamp(value - step))} disabled={value <= min}>
        −
      </button>
      <input
        aria-label={label}
        inputMode={decimals ? 'decimal' : 'numeric'}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value.replace(',', '.'));
          if (Number.isFinite(n)) onChange(clamp(n));
        }}
      />
      {unit ? <span className="stepper-unit">{unit}</span> : null}
      <button type="button" className="icon-btn" aria-label={`More ${label.toLowerCase()}`} onClick={() => onChange(clamp(value + step))} disabled={value >= max}>
        +
      </button>
    </div>
  );
}

/** A two-step destructive button: first press arms it, second confirms, Esc or blur disarms. */
export function ConfirmButton({ children, confirmLabel, onConfirm, busy }: { children: ReactNode; confirmLabel: string; onConfirm: () => void; busy?: boolean }) {
  const [armed, setArmed] = useState(false);
  return (
    <Button
      tone={armed ? 'danger' : 'ghost'}
      busy={busy}
      onBlur={() => setArmed(false)}
      onKeyDown={(e) => e.key === 'Escape' && setArmed(false)}
      onClick={() => (armed ? (setArmed(false), onConfirm()) : setArmed(true))}
    >
      {armed ? confirmLabel : children}
    </Button>
  );
}
