/**
 * The check-in's waist line (P10, design 2026-12-02-p10-body-tracking §2; Security S8): "Waist:
 * 96.5 cm, down 2.5 cm over 4 weeks", only when the review week's latest waist differs by 2 cm or
 * more from the waist nearest 28 days before. Worked out here from `body_measurements` when the
 * check-in is shown; never part of the week's stats, so nothing about the body is stored on the
 * check-in or sent with it. Hidden without the server's `bodyMeasurements`.
 */
import type { Units } from '@nokaru/shared';

import type { Db } from '@/data/db';
import { useLive } from '@/data/live';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { measurementsBetween, waistChange } from '@/features/progress/body/data';
import { cfmt } from '../copy';
import { Card, Para } from './ui';
import { useUnitPrefs } from '@/units/display';
import { lengthText } from '@/units/weight';

const minusDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

export function BodyLine({ db, dates, units }: { db: Db; dates: readonly string[]; units: Units }) {
  const announced = useAppConfig((s) => s.bodyMeasurements);
  if (!announced || dates.length !== 7) return null;
  return <Line db={db} from={dates[0]} to={dates[6]} units={units} />;
}

function Line({ db, from, to, units }: { db: Db; from: string; to: string; units: Units }) {
  const rows = useLive(() => measurementsBetween(db, minusDays(from, 35), to), [db, from, to], ['body_measurements']);
  const change = waistChange(rows, from, to);
  const showBoth = useUnitPrefs().showBoth;
  if (!change) return null;
  const prefs = { units, showBoth };
  const text = cfmt(change.changeCm < 0 ? 'checkin.body.down' : 'checkin.body.up', {
    value: lengthText(change.latestCm, prefs),
    change: lengthText(Math.abs(change.changeCm), prefs),
  });
  return (
    <Card testID="card-body">
      <Para testID="checkin-body-line">{text}</Para>
    </Card>
  );
}
