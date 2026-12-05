/**
 * If-then plans (spec §8.5 step 3; copy deck "If-then plans"; A27–A32):
 * - a plan that graduated this week reads `ifthen.habit` (once: it graduates once);
 * - "Did it stick?" for each pending plan the shared reducer asks about: Yes keeps it ("Keeping
 *   it."); Not really offers the barrier version ("If {obstacle} gets in the way, I'll…", the
 *   obstacle editable) or another plan;
 * - one suggestion, phrased as adding something, for the first gap without a plan (A31), with
 *   Try it / Another / Skip and an editable cue. None in a safety week (A30) or with 3 counted
 *   plans (A29, `ifthen.full`).
 * The card only says what happened; the answers are written by the sheet (complete.ts).
 */
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { IfThenEventRecord, PlanArea } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, fonts } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { cfmt, checkinCopy } from '../copy';
import type { PlanWithWords } from '../inputs';
import { Buttons, Card, CardButton, CardLabel, Note, Para } from './ui';

const AREAS: readonly PlanArea[] = ['logging', 'protein', 'steps', 'workouts'];

/**
 * Each area's suggestion as cue and action (A31). `ifthen.example` fills them back into the
 * deck's sentence ("After {cue}, I'll {action}."), which a test checks word for word.
 */
const SUGGESTIONS: Record<PlanArea, { cue: string; action: string }> = {
  logging: { cue: 'I sit down to eat', action: "type what's on the plate" },
  protein: { cue: 'my gym session', action: 'have a shake' },
  steps: { cue: 'lunch', action: 'walk for 10 minutes' },
  workouts: { cue: 'work on gym days', action: 'go straight to the gym' },
};
export const areaSuggestion = (area: PlanArea) => SUGGESTIONS[area];

/** A plan in words without the closing full stop, for the quoted lines. */
export function planWords(p: { area: PlanArea; kind?: 'plan' | 'barrier'; cue?: string; action?: string }): string {
  const s = SUGGESTIONS[p.area];
  const cue = p.cue ?? s.cue;
  const action = p.action ?? s.action;
  if (p.kind === 'barrier') return `If ${cue} gets in the way, I'll ${action}`;
  return cfmt('ifthen.example', { cue, action }).replace(/\.$/, '');
}

export interface IfThenView {
  plans: PlanWithWords[];
  askDidItStick: number[];
  graduated: number[];
  /** A safety message showed this week (A30): no suggestion. */
  safetyWeek: boolean;
  /** Counted plans before this week's answers (A29). */
  counted: number;
  /** The gaps in priority order, and the first without a counted plan. */
  area: PlanArea | null;
  gaps: PlanArea[];
  canSuggest: boolean;
  /** A steps source exists (Health Connect): without one, never a steps plan. */
  hasSteps: boolean;
  /** A workout plan is active: without one, never a workouts plan. */
  planActive: boolean;
  /** A gym plan to speak of (model.ts hasGymPlan): without one, never the gym-session cue (protein). */
  hasGym: boolean;
  /** This week's answers so far (the row's events after `checkIn`). */
  answers: IfThenEventRecord[];
  skipped: boolean;
  /** The counted plans as they stand now (this week's answers applied): each has the plan menu. */
  removable: PlanWithWords[];
  /** Counted plans not shown by a stick question: listed under `ifthen.plans`. */
  listed: PlanWithWords[];
  /** A plan was removed this week (`ifthen.removed`). */
  removedNow: boolean;
  /** This week's Try it plan was then removed: "Added." no longer applies. */
  addedThenRemoved: boolean;
}

export interface Suggestion {
  area: PlanArea;
  cue: string;
  action: string;
}

/** The areas a suggestion may come from, in order: the gaps first, then the rest (Another). */
function candidates(v: IfThenView): PlanArea[] {
  const taken = new Set(v.plans.filter((p) => p.status === 'pending' || p.status === 'active').map((p) => p.area));
  // Areas with nothing to act on are never suggested (no steps source, no active workout plan)
  if (!v.hasSteps) taken.add('steps');
  if (!v.planActive) taken.add('workouts');
  // The protein example's cue is the gym session (QA): not offered to someone with no gym plan
  if (!v.hasGym) taken.add('protein');
  const first = v.area && !taken.has(v.area) ? [v.area] : [];
  const rest = [...v.gaps, ...AREAS].filter((a) => !taken.has(a) && !first.includes(a));
  return [...new Set([...first, ...rest])];
}

function EditableWord({ word, onChange, testID }: { word: string; onChange: (w: string) => void; testID: string }) {
  const { t } = useTheme();
  const [editing, setEditing] = useState(false);
  if (!editing) return <CardButton title={cfmt('ifthen.cue.edit', { cue: word })} variant="plain" onPress={() => setEditing(true)} />;
  return (
    <TextInput
      testID={testID}
      accessibilityLabel={cfmt('ifthen.cue.edit', { cue: word })}
      autoFocus
      value={word}
      maxLength={200}
      onChangeText={onChange}
      onSubmitEditing={() => setEditing(false)}
      onBlur={() => setEditing(false)}
      style={[body, styles.input, { color: t.text, borderColor: t.inputBorder, backgroundColor: t.surface }]}
    />
  );
}

/**
 * A counted plan's line with its menu (copy deck `ifthen.remove`, "plan menu"): a 48 dp button
 * opens Remove plan; Remove asks first, calmly, and only the confirm writes.
 */
function PlanWithMenu({ plan, onRemove, children }: { plan: string; onRemove: (() => void) | null; children: ReactNode }) {
  const { t } = useTheme();
  const [open, setOpen] = useState<'closed' | 'menu' | 'confirm'>('closed');
  if (!onRemove) return <>{children}</>;
  return (
    <View style={styles.block}>
      <View style={styles.planRow}>
        <View style={styles.flex}>{children}</View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={cfmt('ifthen.menu', { plan })}
          accessibilityState={{ expanded: open !== 'closed' }}
          onPress={() => setOpen((o) => (o === 'closed' ? 'menu' : 'closed'))}
          style={({ pressed }) => [styles.menuButton, { opacity: pressed ? 0.7 : 1 }]}
        >
          <Icon name="more_vert" color={t.muted} />
        </Pressable>
      </View>
      {open === 'menu' ? (
        <Buttons>
          <CardButton title={checkinCopy['ifthen.remove']} onPress={() => setOpen('confirm')} />
        </Buttons>
      ) : null}
      {open === 'confirm' ? (
        <View style={styles.block}>
          <Para>{cfmt('ifthen.remove.confirm', { plan })}</Para>
          <Buttons>
            <CardButton title={checkinCopy['ifthen.remove.yes']} variant="primary" onPress={() => {
                setOpen('closed');
                onRemove();
              }} />
            <CardButton title={checkinCopy['ifthen.remove.keep']} onPress={() => setOpen('closed')} />
          </Buttons>
        </View>
      ) : null}
    </View>
  );
}

export function IfThenCard({
  view,
  onTry,
  onSkip,
  onStick,
  onRemove,
}: {
  view: IfThenView;
  onTry: (record: IfThenEventRecord, suggestion: Suggestion | null) => void;
  onSkip: (suggestion: Suggestion) => void;
  onStick: (id: number, yes: boolean) => void;
  onRemove: (id: number) => void;
}) {
  const { t } = useTheme();
  const options = candidates(view);
  const [index, setIndex] = useState(0);
  const [cue, setCue] = useState<string | null>(null);
  const [differentPlan, setDifferentPlan] = useState(false);
  const [obstacles, setObstacles] = useState<Record<number, string>>({});

  const triedPlan = view.answers.some((e) => e.type === 'tryIt' && e.kind !== 'barrier');
  const triedBarrier = (area: PlanArea) => view.answers.some((e) => e.type === 'tryIt' && e.kind === 'barrier' && e.area === area);
  const stuck = (id: number) => view.answers.find((e) => (e.type === 'stuckYes' || e.type === 'stuckNo') && e.id === id)?.type;
  const byId = new Map(view.plans.map((p) => [p.id, p]));
  const saidNo = view.askDidItStick.some((id) => stuck(id) === 'stuckNo');
  const removable = new Set(view.removable.map((p) => p.id));
  /** The plan menu for a plan that is still counted, else none. */
  const menuFor = (id: number) => (removable.has(id) ? () => onRemove(id) : null);

  const full = view.counted >= 3;
  const area = options[index % Math.max(1, options.length)] ?? null;
  const showSuggestion =
    !view.safetyWeek && !triedPlan && !view.skipped && area !== null && ((view.canSuggest && view.area !== null) || (differentPlan && saidNo));
  const suggestion: Suggestion | null = area ? { area, cue: cue ?? SUGGESTIONS[area].cue, action: SUGGESTIONS[area].action } : null;

  const blocks: ReactNode[] = [];

  for (const id of view.graduated) {
    const p = byId.get(id);
    if (p) blocks.push(<Para key={`habit-${id}`}>{cfmt('ifthen.habit', { plan: planWords(p) })}</Para>);
  }

  for (const id of view.askDidItStick) {
    const p = byId.get(id);
    if (!p) continue;
    const answer = stuck(id);
    if (answer === 'stuckYes') {
      blocks.push(
        <View key={`stick-${id}`} style={styles.block}>
          <PlanWithMenu plan={planWords(p)} onRemove={menuFor(id)}>
            <Para muted>{cfmt('ifthen.stick.q', { plan: planWords(p) })}</Para>
          </PlanWithMenu>
          <Note>{checkinCopy['ifthen.stick.yes.done']}</Note>
        </View>,
      );
    } else if (answer === 'stuckNo') {
      const obstacle = obstacles[id] ?? checkinCopy['ifthen.barrier.obstacle'];
      const action = p.action ?? SUGGESTIONS[p.area].action;
      blocks.push(
        <View key={`stick-${id}`} style={styles.block}>
          {triedBarrier(p.area) ? (
            <Note>{checkinCopy['ifthen.added']}</Note>
          ) : differentPlan ? (
            <Para muted>{cfmt('ifthen.stick.q', { plan: planWords(p) })}</Para>
          ) : (
            <>
              <Para>{cfmt('ifthen.barrier', { obstacle, action })}</Para>
              <EditableWord testID={`ifthen-obstacle-input-${id}`} word={obstacle} onChange={(w) => setObstacles((o) => ({ ...o, [id]: w }))} />
              <Buttons>
                <CardButton
                  title={checkinCopy['ifthen.try']}
                  variant="primary"
                  onPress={() =>
                    onTry({ week: 0, type: 'tryIt', area: p.area, kind: 'barrier', cue: obstacle.trim() || checkinCopy['ifthen.barrier.obstacle'], action }, null)
                  }
                />
                {!view.safetyWeek && !view.skipped && !triedPlan ? (
                  <CardButton title={checkinCopy['ifthen.barrier.another']} variant="plain" onPress={() => setDifferentPlan(true)} />
                ) : null}
              </Buttons>
            </>
          )}
        </View>,
      );
    } else {
      blocks.push(
        <View key={`stick-${id}`} style={styles.block}>
          <PlanWithMenu plan={planWords(p)} onRemove={menuFor(id)}>
            <Para>{cfmt('ifthen.stick.q', { plan: planWords(p) })}</Para>
          </PlanWithMenu>
          <Buttons>
            <CardButton title={checkinCopy['ifthen.stick.yes']} variant="primary" onPress={() => onStick(id, true)} />
            <CardButton title={checkinCopy['ifthen.stick.no']} onPress={() => onStick(id, false)} />
          </Buttons>
        </View>,
      );
    }
  }

  if (view.listed.length > 0) {
    blocks.push(
      <View key="plans" style={styles.block}>
        <CardLabel icon="checklist">{checkinCopy['ifthen.plans']}</CardLabel>
        {view.listed.map((p) => (
          <PlanWithMenu key={`plan-${p.id}`} plan={planWords(p)} onRemove={menuFor(p.id)}>
            <Para>{planWords(p)}</Para>
          </PlanWithMenu>
        ))}
      </View>,
    );
  }
  if (view.removedNow) blocks.push(<Note key="removed">{checkinCopy['ifthen.removed']}</Note>);

  if (triedPlan) {
    if (!view.addedThenRemoved) blocks.push(<Note key="added">{checkinCopy['ifthen.added']}</Note>);
  } else if (showSuggestion && suggestion) {
    blocks.push(
      <View key="suggestion" style={styles.block}>
        <CardLabel icon="lightbulb">{checkinCopy['ifthen.title']}</CardLabel>
        <Text style={[styles.plan, { color: t.text }]}>{cfmt('ifthen.example', { cue: suggestion.cue, action: suggestion.action })}</Text>
        <EditableWord testID="ifthen-cue-input" word={suggestion.cue} onChange={setCue} />
        <Buttons>
          <CardButton
            title={checkinCopy['ifthen.try']}
            variant="primary"
            onPress={() =>
              onTry(
                { week: 0, type: 'tryIt', area: suggestion.area, kind: 'plan', cue: suggestion.cue.trim() || SUGGESTIONS[suggestion.area].cue, action: suggestion.action },
                suggestion,
              )
            }
          />
          <CardButton
            title={checkinCopy['ifthen.another']}
            onPress={() => {
              setIndex((i) => i + 1);
              setCue(null);
            }}
          />
          <CardButton title={checkinCopy['ifthen.skip']} variant="plain" onPress={() => onSkip(suggestion)} />
        </Buttons>
      </View>,
    );
  } else if (full && !view.safetyWeek) {
    blocks.push(<Note key="full">{checkinCopy['ifthen.full']}</Note>);
  }

  if (blocks.length === 0) return null;
  return (
    <Card testID="card-ifthen" tone="surfaceHi">
      {blocks}
    </Card>
  );
}

const styles = StyleSheet.create({
  block: { gap: 10 },
  planRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  flex: { flex: 1, flexShrink: 1 },
  menuButton: { minWidth: 48, minHeight: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  plan: { fontFamily: fonts.numeral600, fontSize: 18, lineHeight: 24 },
  input: { minHeight: 48, borderRadius: radii.md, borderWidth: 1, paddingHorizontal: 12 },
});
