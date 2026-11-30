/**
 * The steps target at the check-in (A18–A21; copy deck "Steps target"), from shared `stepRamp`.
 * Shown only with a steps source (Health Connect, PR 13): until then the sheet never renders it.
 * The raise is the one target change without Accept (A19): it is told, with a one-tap
 * "Keep {old}". The step back is an offer (Set to {n} / Keep {old}). Applying the raise and the
 * step back to the profile is K6's (`applyStepsAtCheckIn`, PR 17).
 */
import type { StepRampResult } from '@nokaru/shared';

import { cfmt, checkinCopy } from '../copy';
import { Buttons, Card, CardButton, groupThousands, Para } from './ui';

export function StepsCard({
  ramp,
  onKeep,
  onSet,
}: {
  ramp: StepRampResult;
  /** Keep (or go back to) this target. */
  onKeep: (stepsTarget: number) => void;
  /** Accept the step back to this target. */
  onSet?: (stepsTarget: number) => void;
}) {
  if (ramp.action === 'raise') {
    const old = groupThousands(ramp.undo.stepsTarget);
    return (
      <Card testID="card-steps">
        <Para>{cfmt('steps.raise', { old, n: groupThousands(ramp.stepsTarget) })}</Para>
        <Buttons>
          <CardButton title={cfmt('steps.raise.undo', { old })} onPress={() => onKeep(ramp.undo.stepsTarget)} />
        </Buttons>
      </Card>
    );
  }
  if (ramp.action === 'offerStepBack') {
    const old = groupThousands(ramp.stepsTarget);
    const n = groupThousands(ramp.offerStepsTarget);
    return (
      <Card testID="card-steps">
        <Para>{cfmt('steps.stepBack', { old, n })}</Para>
        <Buttons>
          <CardButton title={cfmt('steps.stepBack.set', { n })} variant="primary" onPress={() => onSet?.(ramp.offerStepsTarget)} />
          <CardButton title={cfmt('steps.stepBack.keep', { old })} onPress={() => onKeep(ramp.stepsTarget)} />
        </Buttons>
      </Card>
    );
  }
  if (ramp.action === 'hold' && ramp.reason === 'atCap') {
    return (
      <Card testID="card-steps">
        <Para>{checkinCopy['steps.raise.cap']}</Para>
      </Card>
    );
  }
  return null;
}
