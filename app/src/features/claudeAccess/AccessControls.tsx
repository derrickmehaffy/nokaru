import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { twoStepEnabled } from '@/auth/twoStep';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { useNetwork } from '@/state/network';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { setAccess, type ConnectedApp, type StepUp } from './api';
import {
  applyPreset,
  choicesFor,
  currentOption,
  levelOf,
  presetReachable,
  raisesBetween,
  raiseWords,
  shownAreas,
  unknownAreas,
  type Level,
  type Levels,
  type Preset,
} from './areas';

export const accessCopy = {
  access: 'Access',
  readOnly: 'Read only',
  readWrite: 'Read & write all',
  custom: 'Custom',
  advanced: 'Advanced',
  health: 'Health-sensitive',
  none: 'None',
  read: 'Read',
  write: 'Write',
  reconnect: 'Reconnect in Claude to allow',
  reconnectWrite: 'Reconnect in Claude to allow writing',
  other: 'Other ({name})',
  saved: 'Saved',
  offline: 'Needs a connection',
  // Confirms
  raiseTitle: 'Allow more?',
  lowerTitle: 'Read only?',
  lowerBody: "{client} won't be able to log or change anything. You can allow it again here.",
  hcDisclosure: 'Steps, workouts and weigh-ins that Nokaru reads from Health Connect will also be available to {client} in your Claude account.',
  allow: 'Allow',
  confirm: 'Make read only',
  cancel: 'Cancel',
  // Step-up
  stepTitle: 'Confirm it’s you',
  stepCode: 'Enter the 6-digit code from your authenticator app.',
  stepPassword: 'Enter your password.',
  stepCodeLabel: 'Code',
  stepPasswordLabel: 'Password',
  stepWrong: 'That didn’t match. Try again.',
  continue: 'Continue',
  // Errors
  reconsent: 'That needs a new connection in Claude. Reconnect in Claude to allow more.',
  tooMany: 'Too many tries. Try again later.',
  failed: 'That didn’t go through. Try again.',
} as const;
const afmt = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? '');
const LEVEL_WORD: Record<Level, string> = { none: accessCopy.none, read: accessCopy.read, write: accessCopy.write };

type Pending = { next: Levels; preset?: Preset; health: boolean };
type Dialog =
  | { kind: 'raise'; pending: Pending; words: string }
  | { kind: 'lower'; pending: Pending }
  | { kind: 'stepUp'; pending: Pending; useCode: boolean; wrong: boolean };

/**
 * A connected app's access (M7): "Read only", "Read & write all" or "Custom", and Advanced with
 * each area. The app moves areas up to the consented ceiling; above it, a reconnect in Claude.
 * A raise is confirmed in plain words and may need step-up (the server answers step_up_required
 * when the sign-in is older than 10 minutes: the code with two-step on, else the password).
 * Presets never touch the health-sensitive areas; a health raise is one area at a time here,
 * with its disclosure. Nothing about levels is ever logged.
 */
export function AccessControls({ app, onChanged }: { app: ConnectedApp & { areas: Levels; ceiling: Levels }; onChanged: (areas: Levels) => void }) {
  const { t } = useTheme();
  const offline = useNetwork((s) => s.online === false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // Subscribed so the Recipes row appears as soon as app-config says the server has the area.
  useAppConfig((st) => st.mcpRecipesArea);
  const areas = shownAreas();
  const option = currentOption(app.areas, app.ceiling);
  const canWrite = presetReachable('read_write_all', app.ceiling);
  const disabled = offline || busy;

  const send = async (p: Pending, stepUp?: StepUp) => {
    setBusy(true);
    setNote(null);
    try {
      const r = await setAccess(app.id, {
        areas: p.next,
        ...(p.preset ? { preset: p.preset } : {}),
        ...(stepUp ? { stepUp } : {}),
        ...(p.health ? { healthConnectDisclosureShown: true } : {}),
      });
      if (r.ok) {
        setDialog(null);
        onChanged(r.areas);
        setNote(accessCopy.saved);
      } else if (r.reason === 'step_up_required' || r.reason === 'step_up_failed') {
        const useCode = await twoStepEnabled().catch(() => false);
        setDialog({ kind: 'stepUp', pending: p, useCode, wrong: r.reason === 'step_up_failed' });
      } else {
        setDialog(null);
        setNote(r.reason === 'reconsent_required' ? accessCopy.reconsent : accessCopy.tooMany);
      }
    } catch {
      setDialog(null);
      setNote(accessCopy.failed);
    } finally {
      setBusy(false);
    }
  };

  /** A change: a raise is confirmed first (with the HC disclosure when that's raised); a lower to read-only too. */
  const change = (next: Levels, preset?: Preset) => {
    const raises = raisesBetween(app.areas, next);
    const health = raises.some((r) => r.id === 'health_connect');
    const pending: Pending = { next, preset, health };
    if (raises.length) {
      const words = raiseWords(raises, app.clientHost);
      setDialog({ kind: 'raise', pending, words: health ? `${words} ${afmt(accessCopy.hcDisclosure, { client: app.clientHost })}` : words });
    } else if (preset === 'read_only') setDialog({ kind: 'lower', pending });
    else void send(pending);
  };

  const options: { key: Preset | 'custom'; text: string; enabled: boolean }[] = [
    { key: 'read_only', text: accessCopy.readOnly, enabled: true },
    { key: 'read_write_all', text: accessCopy.readWrite, enabled: canWrite },
    { key: 'custom', text: accessCopy.custom, enabled: true },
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
              accessibilityState={{ checked: on, disabled: disabled || !o.enabled }}
              disabled={disabled || !o.enabled}
              onPress={() => (o.key === 'custom' ? setOpen(true) : on ? undefined : change(applyPreset(o.key, app.areas, app.ceiling), o.key))}
              style={[styles.chip, { backgroundColor: on ? t.surfaceHi : t.surface2, opacity: o.enabled ? 1 : 0.45 }]}
            >
              <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{o.text}</Text>
            </Pressable>
          );
        })}
      </View>
      {!canWrite ? <Text style={[caption, { color: t.muted }]}>{accessCopy.reconnectWrite}</Text> : null}
      {offline ? <Text style={[caption, { color: t.muted }]}>{accessCopy.offline}</Text> : null}
      {note ? (
        <Text testID="claude-access-note" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {note}
        </Text>
      ) : null}

      <Pressable
        testID={`claude-advanced-${app.id}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((o) => !o)}
        style={styles.toggle}
      >
        <Icon name={open ? 'expand_less' : 'expand_more'} size={22} color={t.accent} />
        <Text style={[label, { color: t.accent }]}>{accessCopy.advanced}</Text>
      </Pressable>
      {open ? (
        <View testID={`claude-areas-${app.id}`} style={{ gap: 6 }}>
          {areas.map((a, i) => (
            <View key={a.id}>
              {a.health && !areas[i - 1]?.health ? (
                <Text accessibilityRole="header" style={[label, { color: t.muted, marginTop: 8 }]}>
                  {accessCopy.health}
                </Text>
              ) : null}
              <AreaRow
                id={a.id}
                name={a.label}
                level={levelOf(app.areas, a.id)}
                choices={choicesFor(a.id, app.ceiling)}
                disabled={disabled}
                onPick={(level) => change({ ...app.areas, [a.id]: level })}
              />
            </View>
          ))}
          {unknownAreas(app.areas).map((id) => (
            <Text key={id} style={[caption, { color: t.muted }]}>
              {afmt(accessCopy.other, { name: id })}: {LEVEL_WORD[levelOf(app.areas, id)]}
            </Text>
          ))}
        </View>
      ) : null}

      <Modal visible={dialog !== null} transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => (busy ? undefined : setDialog(null))}>
        <Pressable accessibilityLabel={accessCopy.cancel} style={[StyleSheet.absoluteFill, styles.scrim]} onPress={() => (busy ? undefined : setDialog(null))} />
        <View style={styles.center} pointerEvents="box-none">
          {dialog ? (
            <View testID={`claude-dialog-${dialog.kind}`} style={[styles.dialog, { backgroundColor: t.surfaceHi }]}>
              {dialog.kind === 'stepUp' ? (
                <StepUpForm
                  useCode={dialog.useCode}
                  wrong={dialog.wrong}
                  busy={busy}
                  onCancel={() => setDialog(null)}
                  onSubmit={(v) => void send(dialog.pending, dialog.useCode ? { code: v } : { password: v })}
                />
              ) : (
                <>
                  <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
                    {dialog.kind === 'raise' ? accessCopy.raiseTitle : accessCopy.lowerTitle}
                  </Text>
                  <Text testID="claude-dialog-words" style={[body, { color: t.text }]}>
                    {dialog.kind === 'raise' ? dialog.words : afmt(accessCopy.lowerBody, { client: app.clientHost })}
                  </Text>
                  <View style={styles.buttons}>
                    <DialogButton text={accessCopy.cancel} onPress={() => setDialog(null)} disabled={busy} />
                    <DialogButton
                      testID="claude-dialog-ok"
                      primary
                      text={dialog.kind === 'raise' ? accessCopy.allow : accessCopy.confirm}
                      onPress={() => void send(dialog.pending)}
                      disabled={busy}
                    />
                  </View>
                </>
              )}
            </View>
          ) : null}
        </View>
      </Modal>
    </View>
  );
}

function AreaRow({
  id,
  name,
  level,
  choices,
  disabled,
  onPick,
}: {
  id: string;
  name: string;
  level: Level;
  choices: { level: Level; allowed: boolean }[];
  disabled: boolean;
  onPick: (level: Level) => void;
}) {
  const { t } = useTheme();
  const capped = choices.some((c) => !c.allowed);
  return (
    <View testID={`claude-area-${id}`} style={{ gap: 2 }}>
      <View style={styles.areaRow}>
        <Text style={[body, { color: t.text, flex: 1, minWidth: 120 }]}>{name}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={name} style={styles.segments}>
          {choices.map((c) => {
            const on = c.level === level;
            return (
              <Pressable
                key={c.level}
                testID={`claude-area-${id}-${c.level}`}
                accessibilityRole="radio"
                accessibilityLabel={`${name}: ${LEVEL_WORD[c.level]}${c.allowed ? '' : `, ${accessCopy.reconnect}`}`}
                accessibilityState={{ checked: on, disabled: disabled || !c.allowed }}
                // The current level stays enabled (TalkBack: "checked", never "checked, disabled"); a tap on it does nothing
                disabled={disabled || !c.allowed}
                onPress={() => (on ? undefined : onPick(c.level))}
                style={[styles.segment, { backgroundColor: on ? t.surfaceHi : t.surface2, opacity: c.allowed ? 1 : 0.4 }]}
              >
                <Text style={[label, { color: on ? t.text : t.muted, fontFamily: on ? fonts.body600 : fonts.body500 }]}>{LEVEL_WORD[c.level]}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {capped ? <Text style={[caption, { color: t.muted }]}>{accessCopy.reconnect}</Text> : null}
    </View>
  );
}

/** The code (two-step on) or the password. Its value lives only in this form and the one request. */
function StepUpForm({ useCode, wrong, busy, onCancel, onSubmit }: { useCode: boolean; wrong: boolean; busy: boolean; onCancel: () => void; onSubmit: (v: string) => void }) {
  const { t } = useTheme();
  const [value, setValue] = useState('');
  const ok = useCode ? /^\d{6}$/.test(value) : value.length > 0;
  return (
    <>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {accessCopy.stepTitle}
      </Text>
      <Text style={[body, { color: t.text }]}>{useCode ? accessCopy.stepCode : accessCopy.stepPassword}</Text>
      <TextInput
        testID="claude-stepup-input"
        accessibilityLabel={useCode ? accessCopy.stepCodeLabel : accessCopy.stepPasswordLabel}
        value={value}
        onChangeText={(v) => setValue(useCode ? v.replace(/\D/g, '').slice(0, 6) : v)}
        secureTextEntry={!useCode}
        keyboardType={useCode ? 'number-pad' : 'default'}
        autoComplete={useCode ? 'one-time-code' : 'current-password'}
        textContentType={useCode ? 'oneTimeCode' : 'password'}
        autoFocus
        style={[body, styles.input, { color: t.text, borderColor: t.inputBorder }]}
      />
      {wrong ? (
        <Text testID="claude-stepup-wrong" accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
          {accessCopy.stepWrong}
        </Text>
      ) : null}
      <View style={styles.buttons}>
        <DialogButton text={accessCopy.cancel} onPress={onCancel} disabled={busy} />
        <DialogButton testID="claude-stepup-ok" primary text={accessCopy.continue} onPress={() => onSubmit(value)} disabled={busy || !ok} />
      </View>
    </>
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
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48, alignSelf: 'flex-start' },
  areaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  segments: { flexDirection: 'row', gap: 4 },
  segment: { minHeight: 48, minWidth: 56, paddingHorizontal: 10, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center' },
  scrim: { backgroundColor: 'rgba(0,0,0,0.6)' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  dialog: { width: '100%', maxWidth: 480, borderRadius: radii.lg, padding: 16, gap: 12 },
  buttons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  button: { flexGrow: 1, minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  input: { minHeight: 48, borderWidth: 1, borderRadius: radii.md, paddingHorizontal: 12 },
});
