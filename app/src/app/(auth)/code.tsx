import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';

import { AuthError, requestCode, signInWithCode, type AuthErrorKind } from '@/auth/client';
import { looksLikeEmail } from '@/auth/password';
import { useAuth } from '@/auth/state';
import { ErrorBanner } from '@/auth/ui/ErrorBanner';
import { AuthScreen, BackButton, Button, Field, IconTile, SectionLabel, TextLink, Title } from '@/auth/ui/kit';
import { formatSeconds, RESEND_COOLDOWN_S, useCountdown } from '@/auth/ui/useCountdown';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { KeepAboveKeyboard } from '@/ui/keyboard';

const LENGTH = 6;

/**
 * "Email me a code": six boxes over one hidden numeric input, so typing,
 * pasting a whole code (spaces and dashes are dropped) and SMS/one-time-code
 * autofill all work. Opened from Login with `?email=`, it sends the code once.
 */
export default function Code() {
  const { t } = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email && looksLikeEmail(params.email) ? params.email : '');
  const [editing, setEditing] = useState(!email);
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AuthErrorKind | null>(null);
  const { remaining, start } = useCountdown();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const sentFor = useRef<string | null>(null);

  const send = async (to: string) => {
    sentFor.current = to;
    setError(null);
    try {
      await requestCode(to);
      start(RESEND_COOLDOWN_S);
    } catch (e) {
      setError(e instanceof AuthError ? e.kind : 'server');
    }
  };

  // Send once on arrival with an address (guarded against double effects).
  useEffect(() => {
    if (!editing && email && sentFor.current !== email) void send(email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, email]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithCode(email, code);
    } catch (e) {
      // Two-step sign-in is on for this account: an emailed code can't sign in. Password sign-in, with a note.
      if (e instanceof AuthError && e.kind === 'passwordSignInRequired') {
        useAuth.setState({ notice: 'passwordSignInRequired' });
        router.replace({ pathname: '/login', params: { email: email.trim() } });
        return;
      }
      setError(e instanceof AuthError ? e.kind : 'server');
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const left = LENGTH - code.length;

  return (
    <AuthScreen
      footer={
        <Button
          variant="secondary"
          icon="password"
          title="Use password instead"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/login'))}
        />
      }
    >
      <BackButton />
      <IconTile name="pin" />
      <Title sub={editing ? "Enter your email and we'll send a 6-digit code. No password needed." : 'We sent a 6-digit code to your email. No password needed.'}>
        Sign in with a code
      </Title>
      {error ? <ErrorBanner kind={error} onRetry={() => void (code.length === LENGTH ? submit() : send(email))} /> : null}

      {editing ? (
        <>
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            inputMode="email"
          />
          <KeepAboveKeyboard testID="code-send-wrap">
            <Button title="Send code" disabled={!looksLikeEmail(email)} onPress={() => setEditing(false)} />
          </KeepAboveKeyboard>
        </>
      ) : (
        <>
          <View style={[styles.emailRow, { backgroundColor: t.surface }]}>
            <Icon name="mail" size={20} color={t.muted} />
            {/* No line limit: a long address isn't cut short at large text */}
            <Text style={[body, { color: t.text, flex: 1 }]}>
              {email}
            </Text>
            <TextLink
              title="Change"
              onPress={() => {
                setCode('');
                setEditing(true);
              }}
            />
          </View>

          <View style={{ gap: 10 }}>
            <SectionLabel>Code</SectionLabel>
            <View style={styles.boxes}>
              {Array.from({ length: LENGTH }, (_, i) => {
                const digit = code[i] ?? '';
                const current = focused && i === Math.min(code.length, LENGTH - 1) && code.length < LENGTH;
                return (
                  <Pressable
                    key={i}
                    testID={`code-box-${i}`}
                    accessible={false}
                    // TalkBack stops only on the hidden input ("6-digit code, 2 of 6 entered"), not on each box
                    importantForAccessibility="no-hide-descendants"
                    onPress={() => input.current?.focus()}
                    style={[
                      styles.box,
                      { backgroundColor: t.surface2 },
                      current && { borderColor: t.accent, borderWidth: 2, backgroundColor: t.surfaceHi },
                    ]}
                  >
                    <Text maxFontSizeMultiplier={1.6} style={[styles.digit, { color: t.text }]}>
                      {digit || (current ? '|' : '')}
                    </Text>
                  </Pressable>
                );
              })}
              <TextInput
                ref={input}
                accessibilityLabel="6-digit code"
                accessibilityHint={`${code.length} of 6 digits entered`}
                value={code}
                onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, LENGTH))}
                keyboardType="number-pad"
                inputMode="numeric"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                autoFocus
                caretHidden
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onSubmitEditing={() => {
                  if (code.length === LENGTH) void submit();
                }}
                style={styles.hiddenInput}
              />
            </View>
            <View style={styles.meta}>
              <Text style={[caption, { color: t.muted, flexShrink: 1 }]}>Expires in 10 minutes</Text>
              {remaining > 0 ? (
                <View style={styles.resendRow} accessible accessibilityLabel={`Resend in ${formatSeconds(remaining)}`}>
                  <Icon name="schedule" size={16} color={t.muted} />
                  <Text style={[caption, { color: t.muted }]}>Resend in</Text>
                  <Text style={[caption, { color: t.text, fontFamily: fonts.numeral600, fontVariant: ['tabular-nums'] }]}>
                    {formatSeconds(remaining)}
                  </Text>
                </View>
              ) : (
                <TextLink title="Resend code" onPress={() => void send(email)} />
              )}
            </View>
          </View>

          <KeepAboveKeyboard testID="code-submit-wrap">
            <Button
              title="Sign in"
              detail={left > 0 ? `· ${left} ${left === 1 ? 'digit' : 'digits'} to go` : undefined}
              disabled={left > 0}
              busy={busy}
              onPress={() => void submit()}
            />
          </KeepAboveKeyboard>
        </>
      )}
    </AuthScreen>
  );
}

const styles = StyleSheet.create({
  emailRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 16, paddingRight: 8, minHeight: 56, borderRadius: radii.md },
  boxes: { flexDirection: 'row', gap: 8 },
  box: {
    flex: 1,
    minHeight: 64,
    borderRadius: radii.md,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  digit: { fontFamily: fonts.numeral600, fontSize: 26, lineHeight: 32, fontVariant: ['tabular-nums'] },
  // Covers the boxes so a tap anywhere focuses it; invisible but still focusable and pasteable.
  hiddenInput: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.011, color: 'transparent' },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  resendRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48 },
});
