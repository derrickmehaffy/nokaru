/**
 * Quick readiness check (our own questions; see readiness.ts). Runs once
 * before the first gym session, and again only on re-check. The full
 * stop-signs list is shown once, as the last step of this flow. On the gate
 * (which has the database), a check that opens the plan arms the optional
 * "Where do you train?" step (features/gyms/firstRun), which the gate shows once the
 * gyms are pulled and the account has none.
 */
import { useState, type ReactNode } from 'react';
import { Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { Db } from '@/data/db';
import { FirstGymStep } from '@/features/gyms/FirstGymStep';
import { markFirstGymPending, shouldAskFirstGym } from '@/features/gyms/firstRun';
import { loadDraft } from './draft';
import { useTheme } from '@/theme/ThemeProvider';
import { body, caption, headline, label, title } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { copy, type CopyKey } from './copy';
import { profileToday } from './profileDate';
import {
  assessReadiness,
  getReadiness,
  isCleared,
  questions,
  markStopSignsSeen,
  setReadiness,
  useReadiness,
  type Answers,
  type QuestionId,
  type Readiness,
  type ReadinessResult,
} from './readiness';
import { READINESS } from './library';
import { Card, GymButton, StopSignsPanel, UrgentLine } from './ui';

/** "Learn more" opens the official PAR-Q+ site (library readiness.learnMore). */
export const LEARN_MORE_URL: string = READINESS.learnMore;

type Step =
  | { kind: 'questions' }
  | { kind: 'result'; result: ReadinessResult }
  | { kind: 'stops'; record: Readiness };

function Shell({ children }: { children: ReactNode }) {
  const { t } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    // The frame, not the scroll content, clears the navigation bar: the scroll stops above it, so a
    // button low on the cover never sits under the bar (where a tap goes Home) and the last one is
    // reachable at the end of the scroll.
    <View testID="readiness-frame" style={{ flex: 1, backgroundColor: t.gymBg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <ScrollView
        contentContainerStyle={{ padding: 20, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' }}
      >
        {children}
      </ScrollView>
    </View>
  );
}

const RESULT_TEXT: Record<ReadinessResult['tier'], { title: CopyKey; body: CopyKey }> = {
  start: { title: 'ready.result.start.title', body: 'ready.result.start.body' },
  caution: { title: 'ready.result.caution.title', body: 'ready.result.caution.body' },
  refer: { title: 'ready.result.refer.title', body: 'ready.result.refer.body' },
  hold: { title: 'ready.result.hold.title', body: 'ready.result.hold.body' },
};

/** Result title, body and any notes for a tier. */
function ResultText({ result }: { result: ReadinessResult }) {
  const { t } = useTheme();
  const text = RESULT_TEXT[result.tier];
  return (
    <>
      <Text testID="ready-result-title" accessibilityRole="header" style={[headline, { color: t.text }]}>
        {copy[text.title]}
      </Text>
      <Text style={[body, { color: t.text }]}>{copy[text.body]}</Text>
      {result.tier === 'hold' ? <UrgentLine /> : null}
      {result.notes.disease ? (
        <Text testID="ready-note-disease" style={[body, { color: t.muted }]}>
          {copy['ready.result.start.disease.note']}
        </Text>
      ) : null}
      {result.notes.joint ? (
        <Text testID="ready-note-joint" style={[body, { color: t.muted }]}>
          {copy['ready.result.caution.body']}
        </Text>
      ) : null}
    </>
  );
}

function YesNo({
  id,
  value,
  onChange,
}: {
  id: QuestionId;
  value: boolean | undefined;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {([true, false] as const).map((v) => {
        const selected = value === v;
        return (
          <GymButton
            key={String(v)}
            testID={`q-${id}-${v ? 'yes' : 'no'}`}
            primary={selected}
            icon={selected ? 'check' : undefined}
            label={copy[v ? 'ready.yes' : 'ready.no']}
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(v)}
            style={{ flex: 1 }}
          />
        );
      })}
    </View>
  );
}

/**
 * The readiness questions, result and one-time stop signs. `confirm` starts at
 * the stop-signs step for a held user who now says they've checked. With `db`, a check
 * that ends with the plan open arms "Where do you train?" (firstRun.ts: pending until the
 * gyms are pulled; ReadinessGate shows it).
 */
export function ReadinessFlow({
  onDone,
  confirm,
  onExit,
  db,
}: {
  onDone?: () => void;
  confirm?: Readiness;
  /** Shows a Back button on the questions screen. */
  onExit?: () => void;
  /** Arms the first-run gym step (the gate that has the db shows it). */
  db?: Db;
}) {
  const { t } = useTheme();
  const [step, setStep] = useState<Step>(() =>
    confirm ? { kind: 'stops', record: { ...confirm, cleared: true } } : { kind: 'questions' },
  );
  const [answers, setAnswers] = useState<Partial<Answers>>({});
  // A record already stored (kv `gym.readiness`) makes this a recheck: the gym day's link, a
  // held plan's redo, Move's nudge. Read once, so a hold stored on submit doesn't change it (PM).
  const [recheck] = useState(() => getReadiness() !== null);

  if (step.kind === 'questions') {
    const complete = questions.every((q) => answers[q.id] !== undefined);
    return (
      <Shell>
        <Text accessibilityRole="header" style={[headline, { color: t.text }]}>
          {copy['ready.title']}
        </Text>
        <Text testID="ready-intro" style={[body, { color: t.muted }]}>
          {copy[recheck ? 'readiness.intro.recheck' : 'ready.intro']}
        </Text>
        {questions.map((q, i) => (
          <Card key={q.id}>
            <Text style={[body, { color: t.text }]}>{`${i + 1}. ${copy[q.key]}`}</Text>
            <YesNo id={q.id} value={answers[q.id]} onChange={(v) => setAnswers((a) => ({ ...a, [q.id]: v }))} />
          </Card>
        ))}
        <GymButton
          testID="ready-submit"
          primary
          disabled={!complete}
          label={copy['ready.submit']}
          onPress={() => {
            const result = assessReadiness(answers as Answers);
            // Doctor-first tiers are stored at once, so leaving keeps the plan on hold.
            if (result.tier === 'hold' || result.tier === 'refer') {
              setReadiness({ ...result, date: profileToday(), cleared: false });
            }
            setStep({ kind: 'result', result });
          }}
        />
        <Pressable
          testID="learn-more"
          accessibilityRole="link"
          onPress={() => void Linking.openURL(LEARN_MORE_URL).catch(() => undefined)}
          style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}
        >
          <Icon name="open_in_new" size={18} color={t.muted} />
          <Text style={[label, { color: t.muted, textDecorationLine: 'underline', flex: 1 }]}>
            {copy['ready.learnMore']}
          </Text>
        </Pressable>
        <Text style={[caption, { color: t.muted }]}>{copy['ready.learnMore.note']}</Text>
        {onExit ? <GymButton testID="ready-back" label={copy['ready.back']} onPress={onExit} /> : null}
      </Shell>
    );
  }

  if (step.kind === 'result') {
    const { result } = step;
    const record = (cleared: boolean): Readiness => ({ ...result, date: profileToday(), cleared });
    // The plan stays on hold; the stored record already says so.
    const leave = () => onDone?.();
    return (
      <Shell>
        <ResultText result={result} />
        {result.tier === 'hold' ? (
          <>
            <GymButton
              testID="ready-hold-checked"
              label={copy['ready.result.hold.cta']}
              onPress={() => setStep({ kind: 'stops', record: record(true) })}
            />
            <GymButton testID="ready-not-now" label={copy['ready.notNow']} onPress={leave} />
          </>
        ) : result.tier === 'refer' ? (
          <>
            <GymButton
              testID="ready-refer-checked"
              label={copy['ready.result.refer.cta1']}
              onPress={() => setStep({ kind: 'stops', record: record(true) })}
            />
            <GymButton testID="ready-refer-walk" label={copy['ready.result.refer.cta2']} onPress={leave} />
          </>
        ) : (
          <GymButton
            testID="ready-continue"
            primary
            label={copy['ready.continue']}
            onPress={() => setStep({ kind: 'stops', record: record(false) })}
          />
        )}
        <Text style={[caption, { color: t.muted, marginTop: 8 }]}>{copy['ready.result.disclaimer']}</Text>
      </Shell>
    );
  }

  // Shown once: the full stop-signs list, as the last step of the check.
  const record = step.kind === 'stops' ? step.record : null;
  return (
    <Shell>
      <Card>
        <StopSignsPanel />
      </Card>
      <GymButton
        testID="ready-finish"
        primary
        label={copy['ready.continue']}
        onPress={() => {
          if (!record) return;
          markStopSignsSeen();
          setReadiness(record);
          if (db && isCleared(record)) markFirstGymPending(db);
          onDone?.();
        }}
      />
    </Shell>
  );
}

/** Walking stays available while the strength plan is held. */
export function WalkingCard() {
  const { t } = useTheme();
  return (
    <Card testID="walking-card">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Icon name="directions_walk" color={t.accent} />
        <Text style={[body, { color: t.text, flex: 1 }]}>{copy['ready.walk.card']}</Text>
      </View>
    </Card>
  );
}

/**
 * Renders children once the user may start the gym plan; otherwise the check
 * or the held screen. `onExit` adds a Back to the host on those screens.
 */
export function ReadinessGate({ children, onExit, db }: { children: ReactNode; onExit?: () => void; db?: Db }) {
  const readiness = useReadiness();
  // Once the flow starts it stays up until it finishes, even though a
  // doctor-first result is stored part-way through.
  const [flow, setFlow] = useState<'off' | 'check' | 'confirm'>(() => (readiness === null ? 'check' : 'off'));
  // The pending first-run step, checked as the gate opens and as a check finishes: never in
  // the middle of a session (it would replace the open gym day), and only once gyms are known.
  const firstGymDue = () => !!db && loadDraft() === null && shouldAskFirstGym(db);
  const [askGym, setAskGym] = useState(() => readiness !== null && isCleared(readiness) && firstGymDue());
  const { t } = useTheme();
  if (flow !== 'off' || readiness === null) {
    return (
      <ReadinessFlow
        confirm={flow === 'confirm' && readiness ? readiness : undefined}
        onDone={() => {
          setFlow('off');
          setAskGym(firstGymDue());
        }}
        onExit={onExit}
        db={db}
      />
    );
  }
  if (isCleared(readiness)) {
    if (askGym && db) return <FirstGymStep db={db} onDone={() => setAskGym(false)} />;
    return <>{children}</>;
  }
  const held = readiness.tier === 'hold' ? 'hold' : 'refer';
  return (
    <Shell>
      <View testID="ready-held" style={{ gap: 12 }}>
        <Text style={[title, { color: t.text }]}>{copy[RESULT_TEXT[held].title]}</Text>
        <Text style={[body, { color: t.text }]}>{copy[RESULT_TEXT[held].body]}</Text>
      </View>
      {held === 'hold' ? <UrgentLine /> : null}
      {held === 'refer' ? <WalkingCard /> : null}
      <GymButton
        testID="ready-held-checked"
        label={copy[held === 'hold' ? 'ready.result.hold.cta' : 'ready.result.refer.cta1']}
        onPress={() => setFlow('confirm')}
      />
      <GymButton testID="ready-redo" label={copy['ready.redo']} onPress={() => setFlow('check')} />
      {onExit ? <GymButton testID="ready-held-back" label={copy['ready.back']} onPress={onExit} /> : null}
    </Shell>
  );
}
