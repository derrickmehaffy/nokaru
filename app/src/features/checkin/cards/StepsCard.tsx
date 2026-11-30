/**
 * The steps target at the check-in (A18–A21; copy deck "Steps target"), from `stepsView`
 * (stepsTarget.ts). Shown only with a steps source (Health Connect, PR 13).
 * - The baseline (A18) and the raise (A19) are applied by the sheet without Accept and told here;
 *   the raise keeps a one-tap "Keep {old}", also while the change waits to be sent (a Keep then
 *   joins the same pending change).
 * - The step back (A20) is an offer: Set to {n} / Keep {old}.
 * - `pending`: the change waits in the profile patch (`checkin.savePending`); `error`: it was
 *   refused (`checkin.saveFailed`).
 */
import { cfmt, checkinCopy } from '../copy';
import type { StepsView } from '../stepsTarget';
import { Buttons, Card, CardButton, groupThousands, Note, Para } from './ui';

export function StepsCard({
  view,
  pending = false,
  error = false,
  busy = false,
  onKeep,
  onSet,
  onKeepOffer,
  waiting = false,
}: {
  view: StepsView;
  /** The automatic change isn't applied yet (waiting for a completed check-in pull): no Keep. */
  waiting?: boolean;
  pending?: boolean;
  error?: boolean;
  busy?: boolean;
  /** Keep {old} after a raise: back to the old target. */
  onKeep?: (old: number) => void;
  /** Set to {n}: accept the step back. */
  onSet?: (to: number) => void;
  /** Keep {old} on the step-back offer: nothing changes. */
  onKeepOffer?: () => void;
}) {
  const notes = (
    <>
      {pending ? <Note>{checkinCopy['checkin.savePending']}</Note> : null}
      {error ? <Note>{checkinCopy['checkin.saveFailed']}</Note> : null}
    </>
  );
  switch (view.kind) {
    case 'baselineSet':
      return (
        <Card testID="card-steps">
          <Para>{cfmt('steps.baseline.set', { n: groupThousands(view.n) })}</Para>
          {notes}
        </Card>
      );
    case 'baselineShort':
      return (
        <Card testID="card-steps">
          <Para>{checkinCopy['steps.baseline.short']}</Para>
        </Card>
      );
    case 'raised': {
      const old = groupThousands(view.from);
      return (
        <Card testID="card-steps">
          <Para>{cfmt('steps.raise', { old, n: groupThousands(view.to) })}</Para>
          {notes}
          {error || waiting ? null : (
            <Buttons>
              <CardButton title={cfmt('steps.raise.undo', { old })} disabled={busy} onPress={() => onKeep?.(view.from)} />
            </Buttons>
          )}
        </Card>
      );
    }
    case 'kept':
      return (
        <Card testID="card-steps">
          <Para>{cfmt('steps.raise.undone', { old: groupThousands(view.old) })}</Para>
          {notes}
        </Card>
      );
    case 'stepBackOffer': {
      const old = groupThousands(view.from);
      const n = groupThousands(view.to);
      return (
        <Card testID="card-steps">
          <Para>{cfmt('steps.stepBack', { old, n })}</Para>
          {error ? <Note>{checkinCopy['checkin.saveFailed']}</Note> : null}
          <Buttons>
            <CardButton title={cfmt('steps.stepBack.set', { n })} variant="primary" disabled={busy} onPress={() => onSet?.(view.to)} />
            <CardButton title={cfmt('steps.stepBack.keep', { old })} disabled={busy} onPress={() => onKeepOffer?.()} />
          </Buttons>
        </Card>
      );
    }
    case 'stepBackDone':
      return (
        <Card testID="card-steps">
          <Para>{cfmt('steps.stepBack.done', { n: groupThousands(view.to) })}</Para>
          {notes}
        </Card>
      );
    case 'atCap':
      return (
        <Card testID="card-steps">
          <Para>{checkinCopy['steps.raise.cap']}</Para>
        </Card>
      );
  }
}
