/**
 * The safety cards (spec §10; copy deck "Safety"), always first in the sheet, calm: an info icon
 * in the accent colour, never red, never a warning icon.
 * - **Fast** (`safety.fast`, or `safety.fast.med` in medication mode): the doctor line, when the
 *   decision has one, sits inside it as a second paragraph. Accept / Not now (OK in medication
 *   mode); after Accept, `safety.fast.accepted` with Undo. While an Accept (or an Undo) waits to be
 *   saved (offline; follow-up 3): the same text with `checkin.savePending` and no buttons.
 * - **Doctor alone** (a fast kg rate under the % line): its own card with OK.
 * - **Low intake** (`safety.lowWeek`, plus `safety.lowIntake.doctor` after two low weeks): its own
 *   card after the fast card, with OK.
 * At most one safety card plus its doctor line of each kind (the deck's rule).
 */
import type { SafetyMessage } from '@nokaru/shared';

import { useTheme } from '@/theme/ThemeProvider';
import { cfmt, checkinCopy } from '../copy';
import { Buttons, Card, CardButton, groupThousands, Note, Para } from './ui';
import { Icon } from '@/ui/Icon';
import { View } from 'react-native';

const has = (messages: readonly SafetyMessage[], key: SafetyMessage['key']) => messages.some((m) => m.key === key);

export function FastCard({
  messages,
  accepted,
  pending = false,
  error,
  busy,
  onAccept,
  onNotNow,
  onUndo,
  onOk,
}: {
  messages: readonly SafetyMessage[];
  /** The accepted target, while the +200 stands. */
  accepted: number | null;
  /** An Accept or Undo waits for its profile change to be saved. */
  pending?: boolean;
  error: boolean;
  busy: boolean;
  onAccept: () => void;
  onNotNow: () => void;
  onUndo: () => void;
  onOk: () => void;
}) {
  const med = has(messages, 'safety.fast.med');
  const doctor = has(messages, 'safety.doctor.med') ? 'safety.doctor.med' : has(messages, 'safety.doctor') ? 'safety.doctor' : null;
  return (
    <Card testID="card-safety-fast" tone="surfaceHi">
      <SafetyIcon />
      {accepted !== null ? (
        <>
          <Para strong>{cfmt('safety.fast.accepted', { n: groupThousands(accepted) })}</Para>
          {doctor ? <Para muted>{checkinCopy[doctor]}</Para> : null}
          {error ? <Note>{checkinCopy['checkin.saveFailed']}</Note> : null}
          {pending ? (
            <Note>{checkinCopy['checkin.savePending']}</Note>
          ) : (
            <Buttons>
              <CardButton title={checkinCopy['safety.fast.undo']} onPress={onUndo} disabled={busy} />
            </Buttons>
          )}
        </>
      ) : (
        <>
          <Para strong>{checkinCopy[med ? 'safety.fast.med' : 'safety.fast']}</Para>
          {doctor ? <Para muted>{checkinCopy[doctor]}</Para> : null}
          {error ? <Note>{checkinCopy['checkin.saveFailed']}</Note> : null}
          {pending ? (
            <Note>{checkinCopy['checkin.savePending']}</Note>
          ) : (
            <Buttons>
              {med ? (
                <CardButton title={checkinCopy['safety.ok']} variant="primary" onPress={onOk} />
              ) : (
                <>
                  <CardButton title={checkinCopy['safety.fast.accept']} variant="primary" onPress={onAccept} disabled={busy} />
                  <CardButton title={checkinCopy['safety.fast.notNow']} onPress={onNotNow} disabled={busy} />
                </>
              )}
            </Buttons>
          )}
        </>
      )}
    </Card>
  );
}

export function DoctorCard({ messages, onOk }: { messages: readonly SafetyMessage[]; onOk: () => void }) {
  const key = has(messages, 'safety.doctor.med') ? 'safety.doctor.med' : 'safety.doctor';
  return (
    <Card testID="card-safety-doctor" tone="surfaceHi">
      <SafetyIcon />
      <Para strong>{checkinCopy[key]}</Para>
      <Buttons>
        <CardButton title={checkinCopy['safety.ok']} variant="primary" onPress={onOk} />
      </Buttons>
    </Card>
  );
}

export function LowIntakeCard({ messages, onOk }: { messages: readonly SafetyMessage[]; onOk: () => void }) {
  return (
    <Card testID="card-safety-low" tone="surfaceHi">
      <SafetyIcon />
      <Para strong>{checkinCopy['safety.lowWeek']}</Para>
      {has(messages, 'safety.lowIntake.doctor') ? <Para muted>{checkinCopy['safety.lowIntake.doctor']}</Para> : null}
      <Buttons>
        <CardButton title={checkinCopy['safety.ok']} variant="primary" onPress={onOk} />
      </Buttons>
    </Card>
  );
}

/** The calm marker every safety card carries: an info icon in the accent colour. */
function SafetyIcon() {
  const { t } = useTheme();
  return (
    <View>
      <Icon name="info" size={20} color={t.accent} />
    </View>
  );
}
