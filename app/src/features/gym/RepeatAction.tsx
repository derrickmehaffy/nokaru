/**
 * "Do this again" on a saved gym session's review (P14 phase 1): one button, then a one-line choice
 * of weights (Suggest next, the default, or Same as last time), then startRepeat. Not on an incline
 * walk, and not while another gym session is open (then one muted line says why).
 *
 * A hook, so the review places the two pieces: the button in its list, the sheet last in the screen
 * (AdaptiveSheet covers the container it is placed in).
 */
import { useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { View } from 'react-native';
import { useIsFocused } from 'expo-router';

import type { Db } from '@/data/db';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { copy } from './copy';
import { useSessionsVersion } from './data';
import { canRepeat, gymDraftOpen, startRepeat, type RepeatFill } from './repeat';
import type { WorkoutSessionRow } from './schema';
import { GymButton, Muted } from './ui';

export function useRepeatAction(
  db: Db,
  row: Pick<WorkoutSessionRow, 'clientId' | 'sets' | 'sequenceNo' | 'deletedAt'> | null,
): { button: ReactNode; sheet: ReactNode } {
  const [open, setOpen] = useState(false);
  const opener = useRef<ComponentRef<typeof View>>(null);
  // Re-read on focus (back from a gym day) and when sessions change: the draft lives outside React,
  // and the React Compiler would otherwise memoize the read on `db` alone.
  const focused = useIsFocused();
  const version = useSessionsVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- focused/version are refresh keys
  const busy = useMemo(() => gymDraftOpen(db), [db, focused, version]);
  if (!canRepeat(row)) return { button: null, sheet: null };
  if (busy) {
    return { button: <Muted testID="repeat-blocked">{copy['repeat.blocked']}</Muted>, sheet: null };
  }
  const go = (fill: RepeatFill) => {
    setOpen(false);
    startRepeat(row!.clientId, fill);
  };
  return {
    button: (
      <View ref={opener} collapsable={false}>
        <GymButton
          testID="repeat-open"
          icon="replay"
          label={copy['repeat.button']}
          accessibilityHint={copy['repeat.button.a11y.hint']}
          onPress={() => setOpen(true)}
        />
      </View>
    ),
    sheet: (
      <AdaptiveSheet
        open={open}
        onClose={() => setOpen(false)}
        cover="bottom"
        inner="side"
        title={copy['repeat.sheet.title']}
        testID="repeat-sheet"
        returnFocusRef={opener}
      >
        <View style={{ gap: 8 }}>
          <GymButton
            testID="repeat-fill-next"
            primary
            label={copy['repeat.fill.next']}
            accessibilityHint={copy['repeat.fill.next.a11y.hint']}
            onPress={() => go('next')}
          />
          <GymButton
            testID="repeat-fill-same"
            label={copy['repeat.fill.same']}
            accessibilityHint={copy['repeat.fill.same.a11y.hint']}
            onPress={() => go('same')}
          />
          <GymButton testID="repeat-cancel" label={copy['repeat.cancel']} onPress={() => setOpen(false)} />
        </View>
      </AdaptiveSheet>
    ),
  };
}
