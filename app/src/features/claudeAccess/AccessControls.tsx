import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleStyle } from '@/theme/type';
import { setAccess, type ConnectedApp } from './api';
import {
  changedAreas,
  choicesFor,
  currentOption,
  GYM,
  levelOf,
  lineFor,
  presetLevels,
  raisesBetween,
  unknownAreas,
  type AreaRow,
  type Level,
  type Levels,
  type Preset,
} from './areas';

export const accessCopy = {
  access: 'Access',
  readOnly: 'Read only',
  readWrite: 'Read & write all',
  custom: 'Custom',
  presetsNote: 'Presets never change the health areas, and never turn on Gym changes.',
  health: 'Health',
  none: 'Off',
  read: 'Read',
  write: 'Write',
  readLine: 'Read: {line}',
  writeLine: 'Write: {line}',
  other: '{name}: {level}',
  saved: 'Saved',
  offline: 'Needs a connection to change',
  // The raise confirm: what each raised area lets Claude do, in the server's words
  raiseTitle: 'Allow {client} to:',
  allow: 'Allow',
  cancel: 'Cancel',
  // Errors
  tooMany: 'Too many tries. Try again later.',
  failed: 'That didn’t go through. Try again.',
} as const;

export const afmt = (s: string, vars: Record<string, string>): string => s.replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');

const LEVEL_WORD: Record<Level, string> = { none: accessCopy.none, read: accessCopy.read, write: accessCopy.write };

interface Pending {
  next: Levels;
  preset?: Preset;
  raises: { row: AreaRow; level: Level }[];
}

/**
 * Settings › Claude access, per main connection (docs/contracts/mcp-one-connector.md §3, §6): the
 * two presets and a toggle per area from the server's table, each with the line saying what it lets
 * Claude do. Lowers apply at once. A raise first shows what it allows, in the areas' own lines, and
 * only then sends; a Gym raise carries `gymLineShown`, since its line is on screen and in the
 * confirm. No step-up, no ceiling: the signed-in app is enough, and every change is in the
 * connection's access history.
 */
export function AccessControls({
  app,
  table,
  onChanged,
}: {
  app: ConnectedApp & { areas: Levels };
  table: readonly AreaRow[];
  onChanged: (areas: Levels) => void;
}) {
  const { t } = useTheme();
  const online = useNetwork((s) => s.online) !== false;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const disabled = busy || !online;
  const option = currentOption(app.areas, table);

  const send = async (p: Pending) => {
    const areas = changedAreas(app.areas, p.next, table);
    if (!Object.keys(areas).length && !p.preset) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await setAccess(app.id, {
        areas,
        ...(p.preset ? { preset: p.preset } : {}),
        // Gym's line is under its toggle and in the confirm, so a raise from here has shown it
        ...(p.raises.some((x) => x.row.id === GYM) ? { gymLineShown: true as const } : {}),
      });
      setPending(null);
      if (r.ok) {
        onChanged(r.areas);
        setNote(accessCopy.saved);
      } else setNote(r.reason === 'too_many_tries' ? accessCopy.tooMany : accessCopy.failed);
    } catch {
      setPending(null);
      setNote(accessCopy.failed);
    } finally {
      setBusy(false);
    }
  };

  const change = (next: Levels, preset?: Preset) => {
    const raises = raisesBetween(app.areas, next, table);
    const p = { next, preset, raises };
    if (raises.length) setPending(p);
    else void send(p);
  };

  const health = table.filter((a) => a.health);
  const plain = table.filter((a) => !a.health);
  const options: { key: Preset | 'custom'; text: string }[] = [
    { key: 'read_only', text: accessCopy.readOnly },
    { key: 'read_write_all', text: accessCopy.readWrite },
  ];

  return (
    <View testID={`claude-access-${app.id}`} style={{ gap: 8 }}>
      <Text style={[label, { color: t.muted }]}>{accessCopy.access}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={accessCopy.access} style={styles.chips}>
        {options.map((o) => {
          const on = option === o.key;
          return (
            <Pressable
              key={o.key}
              testID={`claude-option-${o.key}`}
              accessibilityRole="radio"
              accessibilityLabel={o.text}
              accessibilityState={{ checked: on, disabled }}
              disabled={disabled}
              onPress={() => (on || o.key === 'custom' ? undefined : change(presetLevels(o.key, table, app.areas), o.key))}
              style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
            >
              <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{o.text}</Text>
            </Pressable>
          );
        })}
        {option === 'custom' ? (
          <View testID="claude-option-custom" style={[styles.chip, { backgroundColor: t.surfaceHi }]}>
            <Text style={[label, { color: t.text, fontFamily: fonts.body600 }]}>{accessCopy.custom}</Text>
          </View>
        ) : null}
      </View>
      <Text style={[caption, { color: t.muted }]}>{accessCopy.presetsNote}</Text>
      {!online ? <Text style={[caption, { color: t.muted }]}>{accessCopy.offline}</Text> : null}
      {note ? (
        <Text testID="claude-access-note" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {note}
        </Text>
      ) : null}

      <View testID={`claude-areas-${app.id}`} style={{ gap: 12, marginTop: 4 }}>
        {plain.map((a) => (
          <AreaToggle key={a.id} row={a} level={levelOf(app.areas, a.id)} disabled={disabled} onPick={(level) => change({ ...app.areas, [a.id]: level })} />
        ))}
        {health.length ? (
          <Text accessibilityRole="header" style={[label, { color: t.muted, marginTop: 4 }]}>
            {accessCopy.health}
          </Text>
        ) : null}
        {health.map((a) => (
          <AreaToggle key={a.id} row={a} level={levelOf(app.areas, a.id)} disabled={disabled} onPick={(level) => change({ ...app.areas, [a.id]: level })} />
        ))}
        {unknownAreas(app.areas, table).map((id) => (
          <Text key={id} style={[caption, { color: t.muted }]}>
            {afmt(accessCopy.other, { name: id, level: LEVEL_WORD[levelOf(app.areas, id)] })}
          </Text>
        ))}
      </View>

      <Modal visible={pending !== null} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => (busy ? undefined : setPending(null))}>
        {/* A tap outside cancels, but TalkBack hears only the dialog's own Cancel (QA 2 on #762: the backdrop was a second one) */}
        <Pressable
          testID="claude-raise-backdrop"
          accessible={false}
          importantForAccessibility="no"
          style={[StyleSheet.absoluteFill, styles.scrim]}
          onPress={() => (busy ? undefined : setPending(null))}
        />
        <View style={styles.center} pointerEvents="box-none">
          {pending ? (
            <View testID="claude-raise-confirm" accessibilityViewIsModal style={[styles.dialog, { backgroundColor: t.surface }]}>
              <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
                {afmt(accessCopy.raiseTitle, { client: app.clientHost })}
              </Text>
              {pending.raises.map(({ row, level }) => (
                <View key={row.id} testID={`claude-raise-${row.id}`} style={{ gap: 2 }}>
                  <Text style={[body, { color: t.text, fontFamily: fonts.body600 }]}>{`${row.label}: ${LEVEL_WORD[level]}`}</Text>
                  <Text style={[body, { color: t.text }]}>{lineFor(row, level)}</Text>
                </View>
              ))}
              <View style={styles.buttons}>
                <DialogButton text={accessCopy.cancel} disabled={busy} onPress={() => setPending(null)} />
                <DialogButton testID="claude-raise-allow" text={accessCopy.allow} primary disabled={busy} onPress={() => void send(pending)} />
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

/** One area: its name, the toggle up to its highest, and the lines saying what read and write let Claude do. */
function AreaToggle({ row, level, disabled, onPick }: { row: AreaRow; level: Level; disabled: boolean; onPick: (level: Level) => void }) {
  const { t } = useTheme();
  return (
    <View testID={`claude-area-${row.id}`} style={{ gap: 4 }}>
      <View style={styles.areaRow}>
        <Text style={[body, { color: t.text, fontFamily: fonts.body500 }]}>{row.label}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={row.label} style={styles.segments}>
          {choicesFor(row).map((c) => {
            const on = c === level;
            return (
              <Pressable
                key={c}
                testID={`claude-area-${row.id}-${c}`}
                accessibilityRole="radio"
                accessibilityLabel={`${row.label}: ${LEVEL_WORD[c]}`}
                accessibilityState={{ checked: on, disabled }}
                disabled={disabled}
                onPress={() => (on ? undefined : onPick(c))}
                style={[styles.segment, { backgroundColor: on ? t.surfaceHi : t.surface2 }]}
              >
                <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{LEVEL_WORD[c]}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Text testID={`claude-area-${row.id}-read-line`} style={[caption, { color: t.muted }]}>
        {afmt(accessCopy.readLine, { line: row.readLine })}
      </Text>
      {row.writeLine ? (
        <Text testID={`claude-area-${row.id}-write-line`} style={[caption, { color: t.muted }]}>
          {afmt(accessCopy.writeLine, { line: row.writeLine })}
        </Text>
      ) : null}
    </View>
  );
}

function DialogButton({ text, onPress, primary, disabled, testID }: { text: string; onPress: () => void; primary?: boolean; disabled?: boolean; testID?: string }) {
  const { t } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, { backgroundColor: primary && !disabled ? t.accent : t.surface2 }]}
    >
      <Text style={[body, { color: primary && !disabled ? t.onAccent : t.text, fontFamily: fonts.body600 }]}>{text}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 48, paddingHorizontal: 14, borderRadius: radii.full, justifyContent: 'center' },
  // The toggle always goes under the name: beside it, a two-option row squeezed a long name until it
  // broke mid-word at large text on the cover ("Somethi / ng hurt"), and rows lined up differently
  areaRow: { gap: 8, alignItems: 'flex-start' },
  segments: { flexDirection: 'row', gap: 4 },
  segment: { minHeight: 48, minWidth: 56, paddingHorizontal: 10, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
  scrim: { backgroundColor: 'rgba(0,0,0,0.6)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, borderRadius: radii.lg, padding: 16, gap: 12 },
  buttons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  button: { flexGrow: 1, minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
});
