/**
 * PAR-Q+ readiness step, shown once before the first gym session. The result
 * lives on the device (kv `gym.readiness`). Re-run it any time with
 * <ReadinessFlow /> (the gym day screen has a "Readiness check" button).
 */
import { useState, type ReactNode } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme/ThemeProvider';
import { body, headline } from '@/theme/type';
import { copy, type CopyKey } from './copy';
import { isCleared, setReadiness, useReadiness, type ReadinessTier } from './readiness';
import { Card, GymButton, StopSignsPanel } from './ui';

export const PARQ_URL = 'https://eparmedx.com';

type Step =
  | { kind: 'intro' }
  | { kind: 'which' }
  | { kind: 'tier'; tier: Exclude<ReadinessTier, 'clear'>; confirming: boolean }
  | { kind: 'stops'; tier: ReadinessTier; cleared: boolean };

const TIER_MSG: Record<Exclude<ReadinessTier, 'clear'>, CopyKey> = {
  hold: 'ready.tier.hold.msg',
  refer: 'ready.tier.refer.msg',
  caution: 'ready.tier.caution.msg',
};

function Shell({ children }: { children: ReactNode }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top }}>
      <ScrollView
        contentContainerStyle={{ padding: 20, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' }}
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** The readiness questions flow. Calls onDone once a result is stored. */
export function ReadinessFlow({ onDone }: { onDone?: () => void }) {
  const { t } = useTheme();
  const [step, setStep] = useState<Step>({ kind: 'intro' });
  const now = () => new Date().toISOString();

  const finish = (tier: ReadinessTier, cleared: boolean) => {
    setReadiness({ tier, cleared, at: now() });
    onDone?.();
  };

  const heading = (
    <Text accessibilityRole="header" style={[headline, { color: t.text }]}>
      {copy['ready.title']}
    </Text>
  );

  if (step.kind === 'intro') {
    return (
      <Shell>
        {heading}
        <Text style={[body, { color: t.text }]}>{copy['ready.body']}</Text>
        <GymButton
          testID="parq-link"
          icon="open_in_new"
          label={copy['ready.open']}
          accessibilityLabel={copy['ready.open']}
          onPress={() => void Linking.openURL(PARQ_URL).catch(() => undefined)}
        />
        <GymButton
          testID="ready-all-no"
          primary
          label={copy['ready.allNo']}
          onPress={() => setStep({ kind: 'stops', tier: 'clear', cleared: false })}
        />
        <GymButton testID="ready-any-yes" label={copy['ready.anyYes']} onPress={() => setStep({ kind: 'which' })} />
      </Shell>
    );
  }

  if (step.kind === 'which') {
    const pick = (tier: Exclude<ReadinessTier, 'clear'>) => {
      // A doctor-first tier is stored at once, so leaving here keeps the plan on hold.
      if (tier !== 'caution') setReadiness({ tier, cleared: false, at: now() });
      setStep({ kind: 'tier', tier, confirming: false });
    };
    return (
      <Shell>
        {heading}
        <Text style={[body, { color: t.text }]}>{copy['ready.yes.ask']}</Text>
        <GymButton testID="tier-hold" label={copy['ready.tier.hold']} onPress={() => pick('hold')} />
        <GymButton testID="tier-refer" label={copy['ready.tier.refer']} onPress={() => pick('refer')} />
        <GymButton testID="tier-caution" label={copy['ready.tier.caution']} onPress={() => pick('caution')} />
        <GymButton label={copy['ready.back']} onPress={() => setStep({ kind: 'intro' })} />
      </Shell>
    );
  }

  if (step.kind === 'tier') {
    return (
      <Shell>
        {heading}
        <Card>
          <Text testID="tier-message" style={[body, { color: t.text }]}>
            {copy[TIER_MSG[step.tier]]}
          </Text>
        </Card>
        {step.tier === 'caution' ? (
          <GymButton
            testID="ready-continue"
            primary
            label={copy['ready.continue']}
            onPress={() => setStep({ kind: 'stops', tier: 'caution', cleared: false })}
          />
        ) : step.confirming ? (
          <GymButton
            testID="ready-cleared-confirm"
            primary
            label={copy['ready.cleared.confirm']}
            onPress={() => setStep({ kind: 'stops', tier: step.tier, cleared: true })}
          />
        ) : (
          <GymButton
            testID="ready-cleared"
            label={copy['ready.cleared']}
            onPress={() => setStep({ ...step, confirming: true })}
          />
        )}
        <GymButton label={copy['ready.back']} onPress={() => setStep({ kind: 'which' })} />
      </Shell>
    );
  }

  return (
    <Shell>
      {heading}
      <Card>
        <StopSignsPanel />
      </Card>
      <GymButton
        testID="ready-finish"
        primary
        label={copy['ready.continue']}
        onPress={() => finish(step.tier, step.cleared)}
      />
    </Shell>
  );
}

/** Renders children once the user is cleared; otherwise the readiness step (or the hold notice). */
export function ReadinessGate({ children }: { children: ReactNode }) {
  const readiness = useReadiness();
  // Once the flow starts it stays up until it finishes, even though a
  // doctor-first answer is stored part-way through.
  const [inFlow, setInFlow] = useState(() => readiness === null);
  const { t } = useTheme();
  if (inFlow || readiness === null) return <ReadinessFlow onDone={() => setInFlow(false)} />;
  if (isCleared(readiness)) return <>{children}</>;
  return (
    <Shell>
      <Text testID="ready-held" style={[body, { color: t.text }]}>
        {copy['move.empty.held']}
      </Text>
      <GymButton testID="ready-redo" label={copy['ready.redo']} onPress={() => setInFlow(true)} />
    </Shell>
  );
}
