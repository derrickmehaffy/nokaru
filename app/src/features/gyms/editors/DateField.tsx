/**
 * An in-house date stepper (plan open question 5: no native date picker dependency):
 * month, day and year, each with Earlier / Later buttons of 48 dp. The value is a
 * `YYYY-MM-DD` string or null. The day is clamped to the month's length, so the value is
 * always a real date. "Set a date" starts it on today; "Clear date" sets it back to null.
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { now } from '@/data/clock';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { Button } from '@/auth/ui/kit';
import { gfmt, gymsCopy } from '../copy';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export function parseLocalDate(v: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  return { y, m, d };
}

const toValue = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(Math.min(d, daysIn(y, m)))}`;

/** Today on this device, as YYYY-MM-DD. */
function today(): string {
  const t = new Date(now());
  return toValue(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

/** "Mar 10, 2027" in the device's language (UTC, so the day never shifts). */
export function formatLocalDate(v: string): string {
  const p = parseLocalDate(v);
  if (!p) return v;
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

const monthName = (m: number, month: 'long' | 'short') =>
  new Date(Date.UTC(2000, m - 1, 1)).toLocaleDateString(undefined, { month, timeZone: 'UTC' });

type Part = 'month' | 'day' | 'year';

function step(v: string, part: Part, by: 1 | -1): string {
  const p = parseLocalDate(v)!;
  if (part === 'year') return toValue(Math.max(1900, Math.min(2999, p.y + by)), p.m, p.d);
  if (part === 'month') {
    const idx = p.y * 12 + (p.m - 1) + by;
    return toValue(Math.floor(idx / 12), (idx % 12) + 1, p.d);
  }
  const date = new Date(Date.UTC(p.y, p.m - 1, p.d + by));
  return toValue(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

export function DateField({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  const { t } = useTheme();
  const parsed = value ? parseLocalDate(value) : null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={[sectionLabel, { color: t.muted }]}>{label}</Text>
      {parsed && value ? (
        <>
          {/* Two fixed rows, not a wrapping row: a wrapped row of growing children mis-measures its height. */}
          <View style={styles.steppers}>
            <Stepper part="month" shown={monthName(parsed.m, 'short')} spoken={monthName(parsed.m, 'long')} onStep={(by) => onChange(step(value, 'month', by))} />
            <Stepper part="day" shown={String(parsed.d)} onStep={(by) => onChange(step(value, 'day', by))} />
          </View>
          <View style={styles.steppers}>
            <Stepper part="year" shown={String(parsed.y)} onStep={(by) => onChange(step(value, 'year', by))} />
          </View>
          <Button variant="plain" title={gymsCopy['date.clear']} onPress={() => onChange(null)} />
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gymsCopy['date.set']}
          onPress={() => onChange(today())}
          style={({ pressed }) => [styles.set, { backgroundColor: t.surface2, opacity: pressed ? 0.85 : 1 }]}
        >
          <Icon name="event" color={t.text} />
          <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{gymsCopy['date.set']}</Text>
        </Pressable>
      )}
    </View>
  );
}

function Stepper({ part, shown, spoken = shown, onStep }: { part: Part; shown: string; spoken?: string; onStep: (by: 1 | -1) => void }) {
  const { t } = useTheme();
  const name = gymsCopy[`date.${part}`];
  const word = name.toLowerCase();
  return (
    <View style={[styles.stepper, { backgroundColor: t.surface2 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gfmt('date.earlier', { part: word })}
        onPress={() => onStep(-1)}
        style={styles.btn}
      >
        <Icon name="remove" color={t.text} />
      </Pressable>
      <Text
        accessibilityLabel={`${name}, ${spoken}`}
        maxFontSizeMultiplier={1.6}
        style={[body, styles.value, { color: t.text, fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'] }]}
      >
        {shown}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gfmt('date.later', { part: word })}
        onPress={() => onStep(1)}
        style={styles.btn}
      >
        <Icon name="add" color={t.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  steppers: { flexDirection: 'row', gap: 8 },
  stepper: { flex: 1, flexDirection: 'row', alignItems: 'center', borderRadius: radii.md },
  btn: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  value: { flex: 1, textAlign: 'center' },
  set: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: radii.md, paddingHorizontal: 14 },
});
