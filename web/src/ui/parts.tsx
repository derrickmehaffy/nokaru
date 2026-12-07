import { Link } from 'react-router';
import type { ReactNode } from 'react';
import { useData } from '../data/DataContext';
import { Icon } from './Icon';

export function PageHead({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  const { data } = useData();
  return (
    <header className="page-head">
      <div>
        <h1>{title}</h1>
        {sub ? <div className="sub">{sub}</div> : null}
      </div>
      <div className="toolbar">
        {actions}
        <Link to="/settings" className={`origin-badge${data.origin.kind === 'local' ? ' local' : ''}`} title="Where this data comes from">
          <span className="dot" aria-hidden="true" />
          {data.origin.kind === 'sample' ? 'Sample data' : 'Local server'}
        </Link>
      </div>
    </header>
  );
}

export function Card({ title, action, children, className = '', id }: { title?: string; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  const headingId = id ? `${id}-h` : undefined;
  return (
    <section className={`card ${className}`} aria-labelledby={headingId} id={id}>
      {title || action ? (
        <div className="card-head">
          {title ? <h2 id={headingId}>{title}</h2> : <span />}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Stat({ value, unit, label, color }: { value: ReactNode; unit?: string; label: string; color?: string }) {
  return (
    <div className="stat">
      <span className="value" style={color ? { color } : undefined}>
        {value}
        {unit ? <small>{unit}</small> : null}
      </span>
      <span className="label">{label}</span>
    </div>
  );
}

export function Meter({ value, max, kind, label }: { value: number; max: number; kind?: 'protein' | 'steps' | 'water'; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className={`meter ${kind ?? ''}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Seg<T extends string>({ options, value, onChange, label }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Pages that change the log point here: the web reads, the app writes (design spec §1.1). */
export function InTheApp({ what }: { what: string }) {
  return (
    <p className="note" style={{ display: 'flex', gap: 10, alignItems: 'flex-start', margin: 0 }}>
      <span style={{ color: 'var(--accent)', flex: 'none' }}>
        <Icon name="phone" size={20} />
      </span>
      <span>{what} happens in the Nokaru app on your phone. The web shows it here once it has synced.</span>
    </p>
  );
}

export const fmtInt = (n: number) => Math.round(n).toLocaleString('en-GB');
export const fmt1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
