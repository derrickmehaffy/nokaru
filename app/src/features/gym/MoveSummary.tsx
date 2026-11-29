/**
 * Move tab card: the next (or in-progress) gym session plus the last 3 sessions.
 * Route-agnostic: the host decides what "Start" opens (the GymDayScreen).
 */
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import type { Db } from '@/data/db';
import { useTheme } from '@/theme/ThemeProvider';
import { body, title } from '@/theme/type';
import { copy, fmt } from './copy';
import { listSessions, nextSequenceNo, onSessionsChanged } from './data';
import { loadDraft } from './draft';
import { weekLabel } from './plan';
import { isCleared, localToday, setReadiness, useReadiness } from './readiness';
import { WalkingCard } from './ReadinessGate';
import { Card, GymButton, Muted, SectionLabel, UrgentLine } from './ui';

function shortDate(localDate: string): string {
  const [y, m, d] = localDate.split('-').map(Number);
  if (!y || !m || !d) return localDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1]} ${d}`;
}

export function MoveSummary({ db, onStart }: { db: Db; onStart: () => void }) {
  const { t } = useTheme();
  const readiness = useReadiness();
  const [version, setVersion] = useState(0);
  useEffect(() => onSessionsChanged(() => setVersion((v) => v + 1)), []);

  // version is a refresh key: re-read after each save.
  void version;
  const next = nextSequenceNo(db);
  const recent = listSessions(db, 3);
  const draft = loadDraft();
  const resuming = draft !== null && draft.sequenceNo >= next;

  let main;
  if (!readiness) {
    main = (
      <>
        <Text style={[body, { color: t.text }]}>{copy['move.empty.noPlan']}</Text>
        <GymButton testID="move-start" primary label={copy['move.empty.noPlan.cta']} onPress={onStart} />
      </>
    );
  } else if (!isCleared(readiness)) {
    // Held: no Start. The user can confirm they've checked, which unlocks the plan directly.
    main = (
      <>
        <Text testID="move-held" style={[body, { color: t.text }]}>
          {copy['move.empty.held']}
        </Text>
        {readiness.tier === 'hold' ? <UrgentLine /> : null}
        {readiness.tier === 'refer' ? <WalkingCard /> : null}
        <GymButton
          testID="move-held-cleared"
          label={copy['move.held.cleared']}
          onPress={() => setReadiness({ ...readiness, cleared: true, date: localToday() })}
        />
      </>
    );
  } else {
    main = (
      <>
        <Text testID="move-next" style={[title, { color: t.text }]}>
          {fmt('move.next.card', { n: next, w: weekLabel(next) })}
        </Text>
        <GymButton
          testID="move-start"
          primary
          label={resuming ? fmt('move.resume', { n: next }) : copy['move.start']}
          onPress={onStart}
        />
      </>
    );
  }

  return (
    <View style={{ gap: 12 }} testID="move-summary">
      <Card active>{main}</Card>
      <SectionLabel>{copy['move.recent']}</SectionLabel>
      {recent.length === 0 ? (
        <Muted>{copy['move.sessions.empty']}</Muted>
      ) : (
        recent.map((s) => (
          <Text key={s.clientId} style={[body, { color: t.text }]} testID="move-recent-row">
            {fmt('move.recent.row', {
              n: s.sequenceNo,
              date: shortDate(s.localDate),
              sets: s.sets.filter((x) => x.done).length,
            })}
          </Text>
        ))
      )}
    </View>
  );
}
