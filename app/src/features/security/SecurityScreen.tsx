import { useEffect, useState } from 'react';
import { useRouter, type Href } from 'expo-router';

import { getMe } from '@/auth/client';
import { ComingSoonRow, Row, Section, SettingsScreen } from '@/features/settings/ui';
import { securityCopy } from './copy';

export const SECURITY_PATH = '/settings/security';

/**
 * Settings › Security (phase 4): where you're signed in, your email, and connected apps.
 * Password and two-step sign-in come in a later PR and show as "Coming soon" until then.
 * Built from the Settings kit (no mockup).
 */
export function SecurityScreen() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getMe()
      .then((m) => live && setEmail(m.user.email))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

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
        <ComingSoonRow icon="password" title={securityCopy['security.password.row']} />
        <ComingSoonRow icon="phonelink_lock" title={securityCopy['security.twoStep.row']} last />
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
