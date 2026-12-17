import { useEffect, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused, useRouter, type Href } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { onPulled } from '@/data/sync';
import { StartWorkoutRow } from '@/features/activity/StartWorkoutRow';
import { MoveSummary } from '@/features/gym';
import { movePaneLayout } from '@/features/gym/MoveSummary';
import { listSessions, notifySessionsChanged } from '@/features/gym/data';
import { StartRequestCard } from '@/features/gym/live/StartRequestCard';
import { useStartRequest } from '@/features/gym/live/startRequest';
import { startRepeat } from '@/features/gym/repeat';
import { requestStart } from '@/features/gym/sessionStart';
import { useWidgetStartLink } from '@/features/widget/startLink';
import { useTheme } from '@/theme/ThemeProvider';
import { ScreenHeader } from '@/ui/ScreenHeader';

/**
 * Move tab: the next gym session (Start or Resume) and Recent workouts (gym sessions open their review). Start opens
 * the gym day route (app/gym/day.tsx), which runs the readiness check first if needed; "See the
 * plan" opens the plan preview (app/gym/plan.tsx); from week 5 the bonus walk card opens
 * app/gym/walk.tsx; the desk break (every day) opens app/gym/break.tsx. The widget's "Start workout" (nokaru://move?action=start) opens this tab, or
 * the gym day to resume a session in progress; it never starts one (features/widget/startLink.ts).
 * On the inner screen it's two panes (movePaneLayout): the plan and its entries on the left, Recent
 * workouts on the right, each scrolling on its own.
 */
export default function Move() {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  // Re-read on focus: an unfinished draft (Resume) shows on return.
  const focused = useIsFocused();
  // Sessions pulled from another device refresh the summary and the sequence; a gyms pull
  // refreshes the gym chip and the recent rows' gym names (brief §6.2).
  useEffect(
    () => onPulled((entity) => (entity === 'workout_sessions' || entity === 'gyms') && notifySessionsChanged()),
    [],
  );
  useWidgetStartLink(db, focused);
  // "Start my workout" by voice (mcp-voice-control.md §3): a card, and nothing starts without its tap
  const startAsk = useStartRequest(focused);
  const start = () => {
    requestStart();
    router.push('/gym/day');
  };
  const startAskCard = startAsk.request ? (
    <StartRequestCard
      request={startAsk.request}
      onStart={() => {
        const r = startAsk.act();
        // "Repeat last workout": Do this again of the latest session; with none, the planned one
        const latest = r?.kind === 'repeat' ? listSessions(db, 1)[0] : undefined;
        if (latest) startRepeat(latest.clientId);
        else start();
      }}
      onDismiss={() => void startAsk.act()}
    />
  ) : null;

  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Two panes when they fit the tab (the gym day's rule, movePaneLayout): the plan on the left,
  // the sessions on the right. The cover keeps its one column, in the same order.
  const { wide, listWidth } = movePaneLayout(width);
  const summary = (panes: { listWidth: number; bottomInset: number } | null, planFooter?: ReactNode) => (
    <MoveSummary
      db={db}
      refreshKey={focused}
      focused={focused}
      // Start (or Resume): an explicit tap, so the gym day may create the session.
      onStart={start}
      onPlan={() => router.push('/gym/plan')}
      onWalk={() => router.push('/gym/walk')}
      onExtra={() => router.push('/gym/extra?from=move')}
      onBreak={() => router.push('/gym/break')}
      onAddGym={() => router.push('/settings/gyms/add')}
      // Recent workouts: a gym session opens its review (as from History); See all opens History
      onOpenSession={(clientId) => router.push(`/history/session/${clientId}` as Href)}
      // An ad-hoc workout's row opens its summary (#737); wired after both PRs landed (PM)
      onOpenActivity={(clientId) => router.push(`/history/activity/${clientId}` as Href)}
      onSeeAll={() => router.push('/history' as Href)}
      panes={panes}
      planFooter={planFooter}
    />
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title="Move" />
      {wide && startAskCard ? <View style={{ paddingHorizontal: 20, paddingTop: 12 }}>{startAskCard}</View> : null}
      {wide ? (
        summary({ listWidth, bottomInset: insets.bottom }, <StartWorkoutRow refreshKey={focused} />)
      ) : (
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 12, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
          {startAskCard ? <View style={{ marginBottom: 16 }}>{startAskCard}</View> : null}
          {summary(null, <StartWorkoutRow refreshKey={focused} />)}
        </ScrollView>
      )}
    </View>
  );
}
