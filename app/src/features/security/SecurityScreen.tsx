import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect, useRouter, type Href } from 'expo-router';

import { getMe } from '@/auth/client';
import { twoStepEnabled } from '@/auth/twoStep';
import { Row, Section, SettingsScreen } from '@/features/settings/ui';
import { securityCopy } from './copy';

export const SECURITY_PATH = '/settings/security';

/**
 * Settings › Security (phase 4): where you're signed in, your email, your password, two-step
 * sign-in (on or off, read from `get-session` each time the screen shows) and connected apps.
 * Built from the Settings kit (no mockup).
 */
export function SecurityScreen() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [twoStep, setTwoStep] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    getMe()
      .then((m) => live && setEmail(m.user.email))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  // Read again on every visit: turning it on or off happens one screen down
  useFocusEffect(
    useCallback(() => {
      let live = true;
      twoStepEnabled()
        .then((on) => live && setTwoStep(on))
        .catch(() => undefined);
      return () => {
        live = false;
      };
    }, []),
  );

  return (
    <SettingsScreen title={securityCopy['security.title']}>
      <Section>
        <Row
          testID="security-sessions-row"
          icon="devices"
          title={securityCopy['security.sessions.row']}
          onPress={() => router.push(`${SECURITY_PATH}/sessions` as Href)}
        />
        <Row
          testID="security-email-row"
          icon="mail"
          title={securityCopy['security.email.row']}
          sub={email ?? undefined}
          onPress={() => router.push(`${SECURITY_PATH}/email` as Href)}
        />
        <Row
          testID="security-password-row"
          icon="password"
          title={securityCopy['security.password.row']}
          onPress={() => router.push(`${SECURITY_PATH}/password` as Href)}
        />
        <Row
          testID="security-two-step-row"
          icon="phonelink_lock"
          title={securityCopy['security.twoStep.row']}
          sub={twoStep == null ? undefined : securityCopy[twoStep ? 'security.twoStep.row.on' : 'security.twoStep.row.off']}
          onPress={() => router.push(`${SECURITY_PATH}/two-step` as Href)}
          last
        />
      </Section>
      <Section>
        <Row
          testID="security-connected-apps-row"
          icon="smart_toy"
          title={securityCopy['security.connectedApps.row']}
          onPress={() => router.push('/settings/claude' as Href)}
          last
        />
      </Section>
    </SettingsScreen>
  );
}
