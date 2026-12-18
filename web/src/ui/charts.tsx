/**
 * Charts as plain SVG, sized to their container so labels stay readable at every width. Each has a
 * table alternative beside it (design spec §1.2: accessibility).
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatShort } from '../data/dates';

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(320);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure now as well as on resize: a ResizeObserver callback can be late (or never come) in a
    // background tab, which left charts at their first-guess width.
    const measure = () => {
      const cw = el.clientWidth;
      if (cw > 0) setW(Math.max(160, Math.round(cw)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    window.addEventListener('resize', measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return [ref, w];
}

/** "Nice" ticks between lo and hi. */
function ticks(lo: number, hi: number, count = 4): number[] {
  const span = hi - lo || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count + 0.5) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1000) / 1000);
  return out;
}

/** Up to `n` evenly spaced indexes of an array of length `len`, always including the last. */
function spread(len: number, n: number): number[] {
  if (len <= n) return [...Array(len).keys()];
  const out = new Set<number>();
  for (let i = 0; i < n; i++) out.add(Math.round((i * (len - 1)) / (n - 1)));
  return [...out];
}

const PAD = { top: 12, right: 12, bottom: 24, left: 40 };

export interface BarDatum {
  date: string;
  value: number | null;
  /** Shown in the tooltip and the table. */
  label?: string;
  muted?: boolean;
}

export function BarChart({
  data,
  target,
  color,
  height = 180,
  format = (n: number) => Math.round(n).toLocaleString('en-GB'),
  title,
}: {
  data: BarDatum[];
  target?: number;
  color: string;
  height?: number;
  format?: (n: number) => string;
  title: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const values = data.map((d) => d.value ?? 0);
  const max = Math.max(target ?? 0, ...values) * 1.1 || 1;
  const innerW = width - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const band = innerW / Math.max(1, data.length);
  const barW = Math.max(1, Math.min(28, band * 0.7));
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const yt = ticks(0, max, 3);
  const xt = spread(data.length, Math.max(2, Math.floor(innerW / 70)));

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={title}>
        {yt.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.left - 6} y={y(t) + 4} textAnchor="end">
              {format(t)}
            </text>
          </g>
        ))}
        {data.map((d, i) =>
          d.value == null ? null : (
            <rect
              key={d.date}
              x={PAD.left + i * band + (band - barW) / 2}
              y={y(d.value)}
              width={barW}
              height={Math.max(0, PAD.top + innerH - y(d.value))}
              rx={Math.min(4, barW / 2)}
              fill={color}
              opacity={d.muted ? 0.45 : target !== undefined && d.value < target ? 0.7 : 1}
            >
              <title>{`${formatShort(d.date)}: ${d.label ?? format(d.value)}`}</title>
            </rect>
          ),
        )}
        {target !== undefined ? <line className="target-line" x1={PAD.left} x2={width - PAD.right} y1={y(target)} y2={y(target)} /> : null}
        {xt.map((i) => (
          <text key={i} className="axis" x={PAD.left + i * band + band / 2} y={height - 6} textAnchor="middle">
            {formatShort(data[i].date)}
          </text>
        ))}
      </svg>
    </div>
  );
}

export interface LinePoint {
  date: string;
  value: number;
}

export function LineChart({
  points,
  line,
  goal,
  height = 240,
  format = (n: number) => n.toFixed(1),
  title,
  from,
  to,
}: {
  points: LinePoint[];
  line: LinePoint[];
  goal?: number;
  height?: number;
  format?: (n: number) => string;
  title: string;
  from: string;
  to: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const all = [...points.map((p) => p.value), ...line.map((p) => p.value), ...(goal ? [goal] : [])];
  const lo = Math.min(...all) - 0.4;
  const hi = Math.max(...all) + 0.4;
  const innerW = width - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const t0 = Date.parse(from);
  const t1 = Date.parse(to);
  const x = (d: string) => PAD.left + ((Date.parse(d) - t0) / Math.max(1, t1 - t0)) * innerW;
  const y = (v: number) => PAD.top + innerH - ((v - lo) / (hi - lo)) * innerH;
  const path = line.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const yt = ticks(lo, hi, 4);
  const xCount = Math.max(2, Math.floor(innerW / 90));
  const xDates = [...Array(xCount).keys()].map((i) => new Date(t0 + ((t1 - t0) * i) / (xCount - 1)).toISOString().slice(0, 10));

  return (
    <div className="chart" ref={ref}>
      <svg width={width} height={height} role="img" aria-label={title}>
        {yt.map((t) => (
          <g key={t}>
            <line className="grid-line" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.left - 6} y={y(t) + 4} textAnchor="end">
              {format(t)}
            </text>
          </g>
        ))}
        {goal !== undefined && goal >= lo && goal <= hi ? (
          <g>
            <line x1={PAD.left} x2={width - PAD.right} y1={y(goal)} y2={y(goal)} stroke="var(--gold)" strokeDasharray="4 4" />
            <text className="axis" x={width - PAD.right} y={y(goal) - 6} textAnchor="end" style={{ fill: 'var(--gold)' }}>
              Goal {format(goal)}
            </text>
          </g>
        ) : null}
        {points.map((p) => (
          <circle key={p.date} cx={x(p.date)} cy={y(p.value)} r={2.5} fill="var(--muted)" opacity={0.55}>
            <title>{`${formatShort(p.date)}: ${format(p.value)}`}</title>
          </circle>
        ))}
        <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />
        {xDates.map((d, i) => (
          <text key={d} className="axis" x={x(d)} y={height - 6} textAnchor={i === 0 ? 'start' : i === xDates.length - 1 ? 'end' : 'middle'}>
            {formatShort(d)}
          </text>
        ))}
      </svg>
    </div>
  );
}

/** A ring meter for one figure against its target. Colour only on the filled arc. */
export function Ring({ value, max, size = 168, stroke = 12, color = 'var(--accent)', children, label }: { value: number; max: number; size?: number; stroke?: number; color?: string; children?: ReactNode; label: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div style={{ position: 'relative', width: size, height: size }} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${c * pct} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>{children}</div>
    </div>
  );
}
