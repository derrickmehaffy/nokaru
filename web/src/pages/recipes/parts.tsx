/** Small pieces the Recipes pages share. */
import { useId, useState, type ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Icon } from '../../ui/Icon';
import { fitOf, fitText, groupThousands, isMine, type Left, type R, type Suit } from './logic';
import './recipes.css';

/** A checkbox shown as a pill. The input stays a real checkbox for keyboards and screen readers. */
export function CheckPill({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="rx-pill" title={hint}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {checked ? <Icon name="check" size={16} /> : null}
      <span>{label}</span>
    </label>
  );
}

/** A radio shown as a pill, in a named group. */
export function RadioPill({ name, label, checked, onChange }: { name: string; label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="rx-pill">
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      {checked ? <Icon name="check" size={16} /> : null}
      <span>{label}</span>
    </label>
  );
}

/** A chip with a remove button (an applied filter, an ingredient word). */
export function RemovableChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="rx-chip">
      <span>{label}</span>
      <button type="button" className="rx-chip-x" aria-label={`Remove ${label}`} onClick={onRemove}>
        <Icon name="close" size={14} />
      </button>
    </span>
  );
}

/** Words added one at a time (Includes, Leave out): a field, Add, and the words as removable chips. */
export function WordList({ label, placeholder, words, onChange, max = 5 }: { label: string; placeholder: string; words: string[]; onChange: (w: string[]) => void; max?: number }) {
  const [text, setText] = useState('');
  const id = useId();
  const add = () => {
    const w = text.trim().slice(0, 40);
    if (!w || words.length >= max || words.some((x) => x.toLowerCase() === w.toLowerCase())) return;
    onChange([...words, w]);
    setText('');
  };
  return (
    <div className="rx-words">
      <label htmlFor={id} className="rx-group-label">
        {label}
      </label>
      <div className="rx-words-row">
        <input
          id={id}
          className="input"
          value={text}
          placeholder={placeholder}
          maxLength={40}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn" onClick={add} disabled={!text.trim() || words.length >= max} aria-label={`Add to ${label.toLowerCase()}`}>
          Add
        </button>
      </div>
      {words.length ? (
        <div className="rx-chips">
          {words.map((w) => (
            <RemovableChip key={w} label={w} onRemove={() => onChange(words.filter((x) => x !== w))} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function TagChips({ tags, label }: { tags: readonly string[]; label: (t: string) => string }) {
  if (!tags.length) return null;
  return (
    <ul className="rx-tags" aria-label="Tags">
      {tags.map((t) => (
        <li key={t} className="chip">
          {label(t)}
        </li>
      ))}
    </ul>
  );
}

/** A favourite star: a toggle button, pressed when it's a favourite. */
export function StarButton({ on, title, onToggle, disabled }: { on: boolean; title: string; onToggle: () => void; disabled?: boolean }) {
  return (
    <button type="button" className={`icon-btn rx-star${on ? ' on' : ''}`} aria-pressed={on} aria-label={`Favourite: ${title}`} onClick={onToggle} disabled={disabled}>
      <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path
          d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"
          fill={on ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth={2}
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

/** One recipe in the list: a card on wider screens, a row on a phone (CSS decides). */
export function RecipeCard({
  r,
  left,
  favourite,
  made,
  suit,
  onStar,
  children,
}: {
  r: R;
  left: Left | null;
  favourite: boolean;
  made: number;
  suit: Suit | null;
  onStar: () => void;
  children?: ReactNode;
}) {
  const own = isMine(r) ? r.mine : null;
  const knownNumbers = !own || own.numbers;
  const fitted = left && knownNumbers ? fitOf(r, left) : null;
  // Only the exception: "Fits" on every row says nothing
  const fit = fitted && !fitted.fits ? fitText(fitted) : null;
  const likes = suit && suit.liked && !suit.lower && !suit.out;
  return (
    <li className="rx-card">
      <div className="rx-card-top">
        <h2 className="rx-card-title">
          <Link to="/recipes/$id" params={{ id: r.documentId }} className="rx-card-link">
            {r.title}
          </Link>
        </h2>
        <StarButton on={favourite} title={r.title} onToggle={onStar} />
      </div>
      {own ? <p className="rx-own">{own.byClaude ? 'Your recipe · Added by Claude' : 'Your recipe'}</p> : null}
      <p className="rx-nums">
        {knownNumbers ? (
          <>
            <span>
              <b className="num">{groupThousands(r.caloriesPerServing)}</b> kcal
            </span>
            <span className="rx-protein">
              <b className="num">{Math.round(r.proteinPerServing)}</b> g protein
            </span>
          </>
        ) : (
          <span>Add calories</span>
        )}
        {r.prepMinutes > 0 ? (
          <span>
            <b className="num">{r.prepMinutes}</b> min
          </span>
        ) : null}
      </p>
      {fit || made > 0 || likes ? (
        <p className="rx-extra">
          {[fit, made > 0 ? `Made ${made}×` : null].filter(Boolean).join(' · ')}
          {likes ? <span className="rx-likes">Matches what you like</span> : null}
        </p>
      ) : null}
      {children}
    </li>
  );
}
