/**
 * The command palette (Ctrl+K / ⌘K, or "/" when not typing): jump to any screen, or log in one line.
 * It understands a few plain phrases and says exactly what Enter will do before you press it:
 *   "water 300" or "300 ml"        → log water
 *   "weight 72.4" or "72.4 kg"     → log a weigh-in (kg or lb; the unit defaults to the profile's)
 *   "lunch: lentil soup"           → log a meal for that slot (the server estimates it)
 *   "log porridge with berries"    → log a meal in the slot for the time of day
 *   "day off"                      → mark today as a day off
 * Everything else filters the list of screens. The dialog is a native <dialog> with a combobox and
 * listbox, so screen readers hear the options and the active one.
 */
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMe, useRows, useSession, useWrites } from '../data/store';
import { Icon, type IconName } from './Icon';
import { useToast } from './kit';
import './palette.css';

type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
type Action = { id: string; label: string; hint?: string; icon: IconName; run: () => void | Promise<void> };

const SCREENS: { to: string; label: string; icon: IconName; words: string }[] = [
  { to: '/', label: 'Today', icon: 'today', words: 'home dashboard day' },
  { to: '/food', label: 'Food log', icon: 'food', words: 'meals calories protein eat' },
  { to: '/food/usuals', label: 'My usuals', icon: 'food', words: 'saved meals favourites' },
  { to: '/food/foods', label: 'My foods', icon: 'food', words: 'custom foods label' },
  { to: '/recipes', label: 'Recipes', icon: 'recipes', words: 'cook library' },
  { to: '/recipes/new', label: 'New recipe', icon: 'plus', words: 'write recipe add' },
  { to: '/move', label: 'Move', icon: 'move', words: 'gym workout exercise walk' },
  { to: '/move/workout', label: 'Gym workout', icon: 'play', words: 'start session lift sets' },
  { to: '/move/library', label: 'Lift library', icon: 'gym', words: 'exercises catalogue lifts' },
  { to: '/plans', label: 'Plans', icon: 'plan', words: 'training program builder templates' },
  { to: '/plans/new', label: 'New plan', icon: 'plus', words: 'build program' },
  { to: '/history', label: 'History', icon: 'history', words: 'past days log calendar' },
  { to: '/progress', label: 'Progress', icon: 'progress', words: 'trend weight strength charts' },
  { to: '/settings', label: 'Settings', icon: 'settings', words: 'preferences account' },
  { to: '/settings/profile', label: 'Profile', icon: 'user', words: 'height birth goal' },
  { to: '/settings/targets', label: 'Targets', icon: 'settings', words: 'calories protein steps water goal' },
  { to: '/settings/gyms', label: 'Gyms', icon: 'gym', words: 'equipment plates hours' },
  { to: '/settings/claude', label: 'Claude access', icon: 'link', words: 'connector mcp ai' },
];

const SLOTS: Slot[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const slotNow = (): Slot => {
  const h = new Date().getHours();
  return h < 11 ? 'breakfast' : h < 15 ? 'lunch' : h < 17 ? 'snack' : 'dinner';
};

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const navigate = useNavigate();
  const { today } = useSession();
  const me = useMe().data;
  const daysOff = useRows<{ localDate: string }>('day-offs');
  const { create } = useWrites();
  const { toast, fail } = useToast();
  const units = me?.profile?.units === 'imperial' ? 'lb' : 'kg';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('nokaru:palette', onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('nokaru:palette', onOpen);
    };
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setQ('');
      setActive(0);
      requestAnimationFrame(() => input.current?.focus());
    }
    if (!open && d.open) d.close();
  }, [open]);

  const nowIso = () => new Date().toISOString();
  const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

  const actions = useMemo<Action[]>(() => {
    const text = q.trim();
    const lower = text.toLowerCase();
    const out: Action[] = [];

    const water = lower.match(/^(?:water\s+)?(\d{2,4})\s*(?:ml)?$/) ?? lower.match(/^water\s+(\d{2,4})/);
    if (water && (lower.startsWith('water') || /ml$/.test(lower))) {
      const ml = Number(water[1]);
      if (ml > 0 && ml <= 5000)
        out.push({
          id: 'water',
          icon: 'water',
          label: `Log ${ml} ml of water`,
          hint: 'Today',
          run: async () => {
            await create('water-entries', { loggedAt: nowIso(), localDate: today, amountMl: ml, source: 'manual', timeZone: tz() });
            toast(`${ml} ml of water logged`);
          },
        });
    }

    const weight = lower.match(/^(?:weight|weigh(?:ed)?)\s+(\d{2,3}(?:[.,]\d)?)\s*(kg|lb|lbs)?$/) ?? lower.match(/^(\d{2,3}(?:[.,]\d)?)\s*(kg|lb|lbs)$/);
    if (weight) {
      const n = Number(weight[1].replace(',', '.'));
      const unit = weight[2] ? (weight[2].startsWith('lb') ? 'lb' : 'kg') : units;
      const kg = unit === 'lb' ? Math.round((n / 2.20462) * 10) / 10 : n;
      if (kg >= 20 && kg <= 400)
        out.push({
          id: 'weight',
          icon: 'weight',
          label: `Log a weigh-in of ${n} ${unit}`,
          hint: 'Now',
          run: async () => {
            await create('weight-entries', { measuredAt: nowIso(), localDate: today, weightKg: kg, source: 'manual', externalId: null });
            toast(`Weigh-in of ${n} ${unit} logged`);
          },
        });
    }

    const slotted = text.match(/^(breakfast|lunch|dinner|snack)\s*[:\-]\s*(.+)$/i);
    const logged = text.match(/^(?:log|ate|had)\s+(.+)$/i);
    if (slotted || logged) {
      const slot = (slotted ? slotted[1].toLowerCase() : slotNow()) as Slot;
      const description = (slotted ? slotted[2] : logged![1]).trim().slice(0, 500);
      if (description)
        out.push({
          id: 'meal',
          icon: 'food',
          label: `Log “${description}” for ${slot}`,
          hint: 'Nokaru estimates it',
          run: async () => {
            await create('meal-entries', {
              eatenAt: nowIso(),
              localDate: today,
              slot,
              description,
              calories: null,
              proteinG: null,
              source: 'ai',
              recipe: null,
              savedMeal: null,
              servings: 1,
              label: null,
            });
            toast(`Meal logged for ${slot}`);
          },
        });
    }

    if (/^day\s*off$/.test(lower) && !daysOff.some((d) => d.localDate === today))
      out.push({
        id: 'dayoff',
        icon: 'off',
        label: 'Mark today as a day off',
        run: async () => {
          await create('day-offs', { localDate: today, note: null });
          toast('Today is a day off');
        },
      });

    const words = lower.split(/\s+/).filter(Boolean);
    for (const s of SCREENS) {
      const hay = `${s.label} ${s.words}`.toLowerCase();
      if (!words.length || words.every((w) => hay.includes(w)))
        out.push({ id: `go:${s.to}`, icon: s.icon, label: s.label, hint: 'Go to', run: () => void navigate({ to: s.to }) });
    }

    if (!out.length && text)
      out.push({ id: 'meal-any', icon: 'food', label: `Log “${text.slice(0, 80)}” for ${slotNow()}`, hint: 'Nokaru estimates it', run: async () => {
        await create('meal-entries', { eatenAt: nowIso(), localDate: today, slot: slotNow(), description: text.slice(0, 500), calories: null, proteinG: null, source: 'ai', recipe: null, savedMeal: null, servings: 1, label: null });
        toast(`Meal logged for ${slotNow()}`);
      } });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, today, units, daysOff]);

  useEffect(() => setActive(0), [q]);

  const run = async (a: Action | undefined) => {
    if (!a) return;
    setOpen(false);
    try {
      await a.run();
    } catch (e) {
      fail(e);
    }
  };

  const optionId = (i: number) => `${listId}-o${i}`;

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Go to or log"
      onClose={() => setOpen(false)}
      onCancel={(e) => {
        e.preventDefault();
        setOpen(false);
      }}
      onClick={(e) => e.target === ref.current && setOpen(false)}
    >
      {open ? (
        <div className="palette-inner">
          <div className="palette-input">
            <Icon name="search" size={20} />
            <input
              ref={input}
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={actions.length ? optionId(active) : undefined}
              aria-label="Go to a screen, or log: water 300, weight 72.4, lunch: soup, day off"
              placeholder="Go to, or log: “water 300”, “lunch: lentil soup”"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((i) => Math.min(actions.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  void run(actions[active]);
                }
              }}
            />
            <kbd>Esc</kbd>
          </div>
          <ul id={listId} role="listbox" aria-label="Results" className="palette-list">
            {actions.map((a, i) => (
              <li
                key={a.id}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'active' : undefined}
                onMouseMove={() => setActive(i)}
                onClick={() => void run(a)}
              >
                <Icon name={a.icon} size={18} />
                <span className="palette-label">{a.label}</span>
                {a.hint ? <span className="palette-hint">{a.hint}</span> : null}
              </li>
            ))}
          </ul>
          <p className="palette-foot">
            <kbd>↑</kbd> <kbd>↓</kbd> to choose, <kbd>Enter</kbd> to do it. For a meal, start with {SLOTS.map((s) => `${s}:`).join(', ')}
          </p>
        </div>
      ) : null}
    </dialog>
  );
}

/** Opens the palette from a button (the nav's search). */
export const openPalette = () => window.dispatchEvent(new Event('nokaru:palette'));
