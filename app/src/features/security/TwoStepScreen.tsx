import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type TextInputInstance } from 'react-native';

import {
  confirmTwoStep,
  groupKey,
  newBackupCodes,
  startTwoStep,
  turnOffTwoStep,
  twoStepEnabled,
  type TwoStepSetup,
} from '@/auth/twoStep';
import { Banner, Button, Field } from '@/auth/ui/kit';
import { Section, SettingsScreen, Sheet } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts, label, title as titleStyle } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { KEYBOARD_GAP, KeepAboveKeyboard, KeyboardHost, useKeepAboveKeyboard, useKeyboardCover } from '@/ui/keyboard';
import { securityErrorMessage } from './api';
import { copySensitive } from './clipboard';
import { securityCopy } from './copy';
import { NoScreenCapture } from './NoScreenCapture';

type Step =
  | { s: 'loading' }
  | { s: 'loadError'; message: string }
  /** Off: the intro, with a note after turning it off. */
  | { s: 'off'; turnedOff?: boolean }
  | { s: 'password' }
  | { s: 'add'; setup: TwoStepSetup }
  | { s: 'verify'; setup: TwoStepSetup }
  /** Shown once: after turning on (with the signed-out line), or after new codes. */
  | { s: 'codes'; codes: string[]; after: 'on' | 'regenerate' }
  | { s: 'on' }
  | { s: 'regenerate' };

const APP_CODE = /^\d{6}$/;
/**
 * The turn-off confirm's scrolling part never gets shorter than this, however far the keyboard
 * pushes the sheet up: about both fields at 1×, and most of the second at 200% (QA nit on #177).
 */
export const OFF_SCROLL_MIN = 180;

/**
 * Settings › Security › Two-step sign-in (contract, Phase 4 › Two-factor), an authenticator app
 * only and no QR code (PM ruling): password → "Open in authenticator app" and the setup key →
 * the code (turns it on; the token is swapped and every other device signed out) → the backup
 * codes, shown once. When on: new backup codes, and turn off (password and a code; the token is
 * swapped). The setup key and the codes live in this screen's state only: never stored, never
 * logged, copied with the clipboard's sensitive flag and cleared from it a minute later. While the
 * key or the codes are on screen, screenshots and recording are blocked (SEC-060).
 */
export function TwoStepScreen() {
  const { t } = useTheme();
  const { height } = useWindowDimensions();
  const codeRef = useRef<TextInputInstance>(null);
  const [step, setStep] = useState<Step>({ s: 'loading' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmOff, setConfirmOff] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    twoStepEnabled()
      .then((on) => live && setStep(on ? { s: 'on' } : { s: 'off' }))
      .catch((e) => live && setStep({ s: 'loadError', message: securityErrorMessage(e) }));
    return () => {
      live = false;
    };
  }, [tick]);

  const go = useCallback((next: Step) => {
    setError(null);
    setNote(null);
    setCode('');
    setStep(next);
  }, []);

  const run = async (action: () => Promise<void>, onError?: (e: unknown) => boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      if (!onError?.(e)) setError(securityErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const start = () =>
    run(async () => {
      const setup = await startTwoStep(password);
      setPassword('');
      go({ s: 'add', setup });
    });

  const confirm = (setup: TwoStepSetup) =>
    run(async () => {
      await confirmTwoStep(code);
      go({ s: 'codes', codes: setup.backupCodes, after: 'on' });
    });

  const regenerate = () =>
    run(async () => {
      const codes = await newBackupCodes(password, code);
      setPassword('');
      go({ s: 'codes', codes, after: 'regenerate' });
    });

  const turnOff = () =>
    run(async () => {
      await turnOffTwoStep(password, code);
      setPassword('');
      setConfirmOff(false);
      go({ s: 'off', turnedOff: true });
    });

  const open = async (uri: string) => {
    setNote(null);
    try {
      await Linking.openURL(uri);
    } catch {
      // No app on this phone takes otpauth links: the key below works in any of them
      setNote(securityCopy['twoStep.add.noApp']);
    }
  };

  const errorLine = error ? (
    <Text accessibilityLiveRegion="polite" style={[label, { color: t.text, paddingHorizontal: 6 }]}>
      {error}
    </Text>
  ) : null;

  const codeField = (labelText: string, appOnly: boolean, onSubmit: () => void, onFocus?: () => void) => (
    <Field
      ref={codeRef}
      testID="two-step-settings-code"
      label={labelText}
      value={code}
      onChangeText={(v) => setCode(appOnly ? v.replace(/\D/g, '').slice(0, 6) : v.slice(0, 64))}
      keyboardType={appOnly ? 'number-pad' : 'default'}
      inputMode={appOnly ? 'numeric' : 'text'}
      autoCapitalize="none"
      autoComplete={appOnly ? 'one-time-code' : 'off'}
      textContentType={appOnly ? 'oneTimeCode' : 'none'}
      returnKeyType="go"
      onSubmitEditing={onSubmit}
      onFocus={onFocus}
    />
  );

  /** Alone (the first step) it submits; above the code field, Next moves to the code, keyboard up. */
  const passwordField = (onSubmit?: () => void, onFocus?: () => void) => (
    <Field
      testID="two-step-password"
      label={securityCopy['twoStep.password.label']}
      password
      value={password}
      onChangeText={setPassword}
      autoComplete="current-password"
      textContentType="password"
      returnKeyType={onSubmit ? 'go' : 'next'}
      submitBehavior={onSubmit ? undefined : 'submit'}
      onSubmitEditing={onSubmit ?? (() => codeRef.current?.focus())}
      onFocus={onFocus}
    />
  );

  let content;
  switch (step.s) {
    case 'loading':
      content = <Text style={[label, { color: t.muted, paddingHorizontal: 6 }]}>Loading…</Text>;
      break;
    case 'loadError':
      content = (
        <View style={{ gap: 8 }}>
          <Text style={[body, { color: t.text, paddingHorizontal: 6 }]}>{step.message}</Text>
          <Button variant="secondary" icon="refresh" title={securityCopy['sessions.retry']} onPress={() => setTick((n) => n + 1)} />
        </View>
      );
      break;
    case 'off':
      content = (
        <>
          {step.turnedOff ? (
            <Banner tone="info" icon="check_circle">
              {securityCopy['twoStep.off.done']}
            </Banner>
          ) : null}
          <Card>
            <Icon name="phonelink_lock" size={28} color={t.accent} />
            <Text style={[body, { color: t.text }]}>{securityCopy['twoStep.intro']}</Text>
            <Text style={[body, { color: t.muted }]}>{securityCopy['twoStep.intro.apps']}</Text>
          </Card>
          <Button title={securityCopy['twoStep.start']} onPress={() => go({ s: 'password' })} />
        </>
      );
      break;
    case 'password':
      content = (
        <>
          <Heading title={securityCopy['twoStep.password.title']} sub={securityCopy['twoStep.password.body']} />
          {passwordField(() => password && void start())}
          {errorLine}
          <KeepAboveKeyboard testID="two-step-password-submit-wrap">
            <Button title={securityCopy['twoStep.continue']} disabled={!password} busy={busy} onPress={() => void start()} />
          </KeepAboveKeyboard>
        </>
      );
      break;
    case 'add': {
      const { setup } = step;
      content = (
        <>
          <NoScreenCapture />
          <Heading title={securityCopy['twoStep.add.title']} />
          <Button icon="open_in_new" title={securityCopy['twoStep.add.open']} onPress={() => void open(setup.uri)} />
          {note ? <Banner tone="info">{note}</Banner> : null}
          <Card>
            <Text style={[body, { color: t.text }]}>{securityCopy['twoStep.add.manual.body']}</Text>
            <Secret testID="two-step-key" text={groupKey(setup.key)} />
            <CopyButton
              text={setup.key}
              title={securityCopy['twoStep.add.copyKey']}
              done={securityCopy['twoStep.add.copied']}
            />
          </Card>
          <Button variant="secondary" title={securityCopy['twoStep.continue']} onPress={() => go({ s: 'verify', setup })} />
        </>
      );
      break;
    }
    case 'verify': {
      const { setup } = step;
      const ready = APP_CODE.test(code);
      content = (
        <>
          <Heading title={securityCopy['twoStep.verify.title']} sub={securityCopy['twoStep.verify.body']} />
          {codeField(securityCopy['twoStep.verify.label'], true, () => ready && void confirm(setup))}
          {errorLine}
          <KeepAboveKeyboard testID="two-step-verify-submit-wrap">
            <Button title={securityCopy['twoStep.verify.submit']} disabled={!ready} busy={busy} onPress={() => void confirm(setup)} />
          </KeepAboveKeyboard>
        </>
      );
      break;
    }
    case 'codes':
      content = (
        <>
          <NoScreenCapture />
          {step.after === 'on' ? (
            <Banner tone="info" icon="check_circle" title={securityCopy['twoStep.on']}>
              {securityCopy['twoStep.on.othersSignedOut']}
            </Banner>
          ) : (
            <Banner tone="info" icon="check_circle">
              {securityCopy['backup.regenerate.done']}
            </Banner>
          )}
          <Heading title={securityCopy['backup.title']} sub={securityCopy['backup.body']} />
          <Card>
            <View testID="backup-codes" style={styles.codes}>
              {step.codes.map((c, i) => (
                <Text key={i} selectable style={[styles.code, { color: t.text }]}>
                  {c}
                </Text>
              ))}
            </View>
            <CopyButton text={step.codes.join('\n')} title={securityCopy['backup.copy']} done={securityCopy['backup.copied']} />
          </Card>
          <Button title={securityCopy['backup.done']} onPress={() => go({ s: 'on' })} />
        </>
      );
      break;
    case 'on':
      content = (
        <>
          <Card>
            <View style={styles.statusRow}>
              <Icon name="verified_user" size={24} color={t.accent} />
              <Text style={[body, { color: t.text, fontFamily: fonts.body600, flex: 1 }]}>
                {securityCopy['security.twoStep.row.on']}
              </Text>
            </View>
          </Card>
          <Section>
            <View style={{ gap: 8 }}>
              <Button
                variant="secondary"
                icon="key"
                title={securityCopy['backup.regenerate']}
                onPress={() => {
                  setPassword('');
                  go({ s: 'regenerate' });
                }}
              />
              <Button
                variant="secondary"
                icon="lock_open"
                title={securityCopy['twoStep.off.button']}
                onPress={() => {
                  setPassword('');
                  setCode('');
                  setError(null);
                  setConfirmOff(true);
                }}
              />
            </View>
          </Section>
        </>
      );
      break;
    case 'regenerate': {
      const ready = !!password && code.trim().length > 0;
      content = (
        <>
          <Heading title={securityCopy['backup.regenerate']} sub={securityCopy['backup.regenerate.body']} />
          {passwordField()}
          {codeField(securityCopy['twoStep.code.label'], false, () => ready && void regenerate())}
          {errorLine}
          <KeepAboveKeyboard testID="two-step-regenerate-submit-wrap">
            <Button title={securityCopy['backup.regenerate.submit']} disabled={!ready} busy={busy} onPress={() => void regenerate()} />
          </KeepAboveKeyboard>
          <Button variant="plain" title={securityCopy['sessions.signOutOthers.confirm.cancel']} disabled={busy} onPress={() => go({ s: 'on' })} />
        </>
      );
      break;
    }
  }

  const offReady = !!password && code.trim().length > 0;
  // The confirm's code field is kept in its scroll window above the keyboard, with its border and
  // a gap under it: while the password is typed (as far as the password allows: it wins), and
  // when Next moves to the code (QA nits on #177).
  const offCover = useKeyboardCover(confirmOff);
  const offKeep = useKeepAboveKeyboard(offCover);
  const offMax = Math.round(height * 0.55);
  const sheet = confirmOff ? (
    <Sheet onDismiss={() => (busy ? undefined : setConfirmOff(false))}>
      {/* Large text: the confirm's words and fields scroll, so the buttons stay on screen */}
      <ScrollView
        {...offKeep.scrollProps}
        testID="two-step-off-scroll"
        style={{ maxHeight: offMax, minHeight: Math.min(OFF_SCROLL_MIN, offMax), flexShrink: 1 }}
        // Room under the last field, so a scroll can show its bottom border and the gap
        contentContainerStyle={{ gap: 14, paddingBottom: KEYBOARD_GAP + 4 }}
        keyboardShouldPersistTaps="handled"
      >
        <KeyboardHost host={offKeep.host}>
          <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
            {securityCopy['twoStep.off.confirm.title']}
          </Text>
          <Text style={[body, { color: t.muted }]}>{securityCopy['twoStep.off.confirm.body']}</Text>
          {passwordField(undefined, offKeep.recheck)}
          <KeepAboveKeyboard testID="two-step-off-code-wrap" style={{ flexShrink: 0 }}>
            {codeField(securityCopy['twoStep.code.label'], false, () => offReady && void turnOff(), offKeep.recheck)}
          </KeepAboveKeyboard>
          {errorLine}
        </KeyboardHost>
      </ScrollView>
      <View style={{ gap: 8 }}>
        <Button title={securityCopy['twoStep.off.submit']} disabled={!offReady} busy={busy} onPress={() => void turnOff()} />
        <Button
          variant="plain"
          title={securityCopy['twoStep.off.cancel']}
          disabled={busy}
          onPress={() => {
            setConfirmOff(false);
            setPassword('');
            setCode('');
            setError(null);
          }}
        />
      </View>
    </Sheet>
  ) : null;

  return (
    <SettingsScreen title={securityCopy['twoStep.title']} overlay={sheet} keyboard>
      {content}
    </SettingsScreen>
  );
}

function Card({ children }: { children: ReactNode }) {
  const { t } = useTheme();
  return <View style={[styles.card, { backgroundColor: t.surface }]}>{children}</View>;
}

function Heading({ title, sub }: { title: string; sub?: string }) {
  const { t } = useTheme();
  return (
    <View style={{ gap: 6, paddingHorizontal: 6 }}>
      <Text accessibilityRole="header" style={[titleStyle, { color: t.text }]}>
        {title}
      </Text>
      {sub ? <Text style={[body, { color: t.muted }]}>{sub}</Text> : null}
    </View>
  );
}

function Secret({ text, testID }: { text: string; testID?: string }) {
  const { t } = useTheme();
  return (
    <Text testID={testID} selectable style={[styles.secret, { color: t.text }]}>
      {text}
    </Text>
  );
}

/** Copies with the sensitive flag (cleared from the clipboard in a minute); says so for a while. */
function CopyButton({ text, title, done }: { text: string; title: string; done: string }) {
  const { t } = useTheme();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 6000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? done : title}
      onPress={() => {
        void copySensitive(text)
          .then(() => setCopied(true))
          .catch(() => undefined);
      }}
      style={({ pressed }) => [styles.copy, { backgroundColor: t.surface2, opacity: pressed ? 0.85 : 1 }]}
    >
      <Icon name={copied ? 'check' : 'content_copy'} size={20} color={t.text} />
      <Text accessibilityLiveRegion="polite" style={[label, { color: t.text, fontFamily: fonts.body600, flexShrink: 1 }]}>
        {copied ? done : title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, padding: 18, borderRadius: radii.lg },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  secret: { fontFamily: fonts.numeral500, fontSize: 18, lineHeight: 24, fontVariant: ['tabular-nums'], letterSpacing: 0.5 },
  codes: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 6 },
  // Backup codes are mixed case: a monospace face keeps I, l and 1 apart (PM ruling). Shown exactly as
  // the server issued them; the copy button gives the raw codes.
  code: { fontFamily: 'monospace', fontSize: 18, lineHeight: 24, letterSpacing: 1 },
  copy: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: radii.full,
    alignSelf: 'flex-start',
  },
});
