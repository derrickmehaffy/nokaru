/**
 * A gym's detail (brief §1.4): a list of sections, each opening its editor. An empty
 * section shows a one-line "Add …" prompt, never a blank form. Editors open as bottom
 * sheets on the cover screen and in the right pane, with Back, on the inner screen (§5).
 *
 * Sections here: name and default, equipment (its summary and "{n} of 6 lifts on their
 * usual machine"; the row opens the equipment editor, with the bands tip under it for a
 * bodyweight-only gym), "What you'll do here" (a slot opens its options), membership
 * hours (today's chip and the week, §1.6; the editor is its own screen), holiday hours,
 * membership (§1.7), check-in (§1.8), location, notes, and Delete (§6.1).
 *
 * On the cover screen it is its own screen with Back; on the inner screen it fills the
 * right pane of My gyms (`embedded`).
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import type { SlotId } from '@/features/gym/library';
import { Row, Section } from '@/features/settings/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { label } from '@/theme/type';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { Icon } from '@/ui/Icon';
import { bandsTipApplies, dismissBandsTip, isBandsTipDismissed } from './bandsTip';
import { gfmt, gymsCopy } from './copy';
import { effectiveDefault, findGym, listGyms, setDefaultGym } from './data';
import { DeleteGymSheet } from './DeleteGymSheet';
import { checkInLabel, CheckInEditor } from './editors/CheckInEditor';
import { formatLocalDate } from './editors/DateField';
import { HolidayEditor } from './editors/HolidayEditor';
import { LocationEditor } from './editors/LocationEditor';
import { MembershipEditor } from './editors/MembershipEditor';
import { NameEditor } from './editors/NameEditor';
import { NotesEditor } from './editors/NotesEditor';
import { GymsToastView } from './GymsList';
import { HoursChipLine, HolidayNotesSheet } from './HoursChip';
import { weekSummary } from './HoursEditor';
import { firstWeekday, uses24hClock } from './locale';
import { noticeDefaultSet } from './notice';
import { PlanPreview, SlotOptionsSheet } from './PlanPreview';
import { previewFor } from './preview';
import type { GymRow } from './schema';
import { presetSummary } from './summary';
import { GymFrame } from './ui';

const GYMS_PATH = '/settings/gyms';

type Editor = 'name' | 'membership' | 'checkIn' | 'location' | 'notes' | 'holiday';

const EDITOR_TITLES: Record<Editor, string> = {
  name: gymsCopy['gyms.name.label'],
  membership: gymsCopy['gyms.membership.title'],
  checkIn: gymsCopy['gyms.checkIn.label'],
  location: gymsCopy['gyms.location.label'],
  notes: gymsCopy['gyms.notes.label'],
  holiday: gymsCopy['hours.holiday.label'],
};

/** "€29.50" in the device's language; the bare number and code if the platform can't format it. */
function formatCost(cost: number, currency: string | null): string {
  if (!currency) return String(cost);
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cost);
  } catch {
    return `${cost.toFixed(2)} ${currency}`;
  }
}

/** The membership row's parts: plan · cost a month · Renews {date}. */
export function membershipParts(g: Pick<GymRow, 'planName' | 'monthlyCost' | 'currency' | 'renewalDate'>): string[] {
  const parts: string[] = [];
  if (g.planName) parts.push(g.planName);
  if (g.monthlyCost != null) parts.push(gfmt('gyms.membership.costValue', { cost: formatCost(g.monthlyCost, g.currency) }));
  if (g.renewalDate) parts.push(gfmt('gyms.membership.renews', { date: formatLocalDate(g.renewalDate) }));
  return parts;
}

export function GymDetailScreen({ clientId, embedded }: { clientId: string | null; embedded: boolean }) {
  const db = useDb();
  const router = useRouter();
  const { gym, isDefault } = useLive(
    () => {
      const g = findGym(db, clientId);
      return { gym: g, isDefault: g ? effectiveDefault(listGyms(db))?.clientId === g.clientId : false };
    },
    [db, clientId],
    ['gyms'],
  );
  const [editing, setEditing] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [slot, setSlot] = useState<SlotId | null>(null);
  // ⓘ on the hours chip: the holiday notes, read-only (the Holiday hours row edits them).
  const [notesOpen, setNotesOpen] = useState(false);
  // The stored flag is read on render; a dismiss here hides the tip at once.
  const [tipDismissed, setTipDismissed] = useState<Record<string, boolean>>({});

  const makeDefault = (g: GymRow) => {
    setDefaultGym(db, g.clientId);
    noticeDefaultSet(g.name);
  };
  const afterDelete = () => {
    setDeleting(false);
    if (embedded) router.replace(GYMS_PATH);
    else if (router.canGoBack()) router.back();
    else router.replace(GYMS_PATH);
  };
  const close = () => setEditing(null);

  const overlay = gym ? (
    <>
      <AdaptiveSheet
        open={editing !== null}
        onClose={close}
        cover="bottom"
        inner="pane"
        title={editing ? EDITOR_TITLES[editing] : ''}
        testID="gym-editor"
      >
        {editing === 'name' ? <NameEditor gym={gym} onDone={close} /> : null}
        {editing === 'membership' ? <MembershipEditor gym={gym} onDone={close} /> : null}
        {editing === 'checkIn' ? <CheckInEditor gym={gym} onDone={close} /> : null}
        {editing === 'location' ? <LocationEditor gym={gym} onDone={close} /> : null}
        {editing === 'notes' ? <NotesEditor gym={gym} onDone={close} /> : null}
        {editing === 'holiday' ? <HolidayEditor gym={gym} onDone={close} /> : null}
      </AdaptiveSheet>
      <SlotOptionsSheet slot={slot} equipment={gym.equipment} onClose={() => setSlot(null)} />
      <HolidayNotesSheet gym={notesOpen ? gym : null} onClose={() => setNotesOpen(false)} />
      <DeleteGymSheet gym={deleting ? gym : null} inner="side" onClose={() => setDeleting(false)} onDeleted={afterDelete} />
      {/* On the inner screen the layout's list shows the toast over both panes. */}
      {embedded ? null : <GymsToastView />}
    </>
  ) : embedded ? null : (
    <GymsToastView />
  );

  const membership = gym ? membershipParts(gym) : [];
  const equipSummary = gym ? presetSummary(gym) : '';
  const onMachine = gym ? previewFor(gym.equipment).onMachine : 0;
  const equipLifts = !gym ? '' : onMachine === 0 ? gfmt('gyms.preview.lifts.none') : gfmt('gyms.preview.lifts', { n: onMachine });
  const showTip =
    gym !== null && bandsTipApplies(gym.equipment) && !(tipDismissed[gym.clientId] ?? isBandsTipDismissed(gym.clientId));
  const dismissTip = (g: GymRow) => {
    dismissBandsTip(g.clientId);
    setTipDismissed((m) => ({ ...m, [g.clientId]: true }));
  };

  return (
    <GymFrame
      title={gym?.name ?? (embedded ? '' : gymsCopy['gyms.title'])}
      embedded={embedded}
      overlay={overlay}
      testID={gym ? `gym-detail-${gym.clientId}` : undefined}
    >
      {gym ? (
        <>
          <Section>
            <Row
              icon="edit"
              title={gym.name}
              sub={isDefault ? `★ ${gymsCopy['gyms.row.default']}` : undefined}
              accessibilityLabel={[gymsCopy['gyms.name.label'], gym.name, isDefault ? gymsCopy['gyms.row.default'] : null]
                .filter(Boolean)
                .join(', ')}
              onPress={() => setEditing('name')}
              last={isDefault}
            />
            {isDefault ? null : (
              <Row icon="star" title={gymsCopy['gyms.makeDefault']} chevron={false} onPress={() => makeDefault(gym)} last />
            )}
          </Section>
          <Section title={gymsCopy['equip.title']}>
            <Row
              icon="fitness_center"
              title={equipSummary}
              sub={equipLifts}
              accessibilityLabel={[gymsCopy['equip.title'], equipSummary, equipLifts].join(', ')}
              onPress={() => router.push(`${GYMS_PATH}/${gym.clientId}/equipment`)}
              last
            />
          </Section>
          {showTip ? <BandsTip onDismiss={() => dismissTip(gym)} /> : null}
          <PlanPreview equipment={gym.equipment} onSlot={setSlot} />
          <HoursSection gym={gym} onHours={() => router.push(`${GYMS_PATH}/${gym.clientId}/hours`)} onHoliday={() => setNotesOpen(true)} />
          <DetailSection
            title={gymsCopy['hours.holiday.label']}
            icon="event_busy"
            add={gymsCopy['hours.holiday.add']}
            value={gym.holidayNotes}
            onPress={() => setEditing('holiday')}
          />
          <DetailSection
            title={gymsCopy['gyms.membership.title']}
            icon="card_membership"
            add={gymsCopy['gyms.membership.add']}
            value={membership[0] ?? null}
            sub={membership.slice(1).join(' · ') || undefined}
            onPress={() => setEditing('membership')}
          />
          <DetailSection
            title={gymsCopy['gyms.checkIn.label']}
            icon="badge"
            add={gymsCopy['gyms.checkIn.add']}
            value={gym.checkIn ? checkInLabel(gym.checkIn) : null}
            onPress={() => setEditing('checkIn')}
          />
          <DetailSection
            title={gymsCopy['gyms.location.label']}
            icon="location_on"
            add={gymsCopy['gyms.location.add']}
            value={gym.location}
            onPress={() => setEditing('location')}
          />
          <DetailSection
            title={gymsCopy['gyms.notes.label']}
            icon="notes"
            add={gymsCopy['gyms.notes.add']}
            value={gym.notes}
            onPress={() => setEditing('notes')}
          />
          <Section>
            <Row icon="delete" title={gymsCopy['gyms.delete.row']} chevron={false} onPress={() => setDeleting(true)} last />
          </Section>
        </>
      ) : null}
    </GymFrame>
  );
}

/**
 * Hours (brief §1.4): today's chip (with ⓘ for holiday notes) over the week's summary,
 * which opens the editor; with no hours, hours.empty as the "Add …" prompt.
 */
function HoursSection({ gym, onHours, onHoliday }: { gym: GymRow; onHours: () => void; onHoliday: () => void }) {
  const lines = weekSummary(gym.hours, firstWeekday(), uses24hClock());
  const title = gymsCopy['hours.title'];
  return (
    <Section title={title}>
      <HoursChipLine gym={gym} onInfo={onHoliday} />
      {lines.length > 0 ? (
        <Row
          testID="hours-row"
          icon="date_range"
          title={lines.join('\n')}
          accessibilityLabel={[title, ...lines].join(', ')}
          onPress={onHours}
          last
        />
      ) : (
        <Row testID="hours-row" icon="add" title={gymsCopy['hours.empty']} onPress={onHours} last />
      )}
    </Section>
  );
}

/** A section with one row: its value (said with the section's name), or the "Add …" prompt when empty. */
function DetailSection({
  title,
  icon,
  add,
  value,
  sub,
  onPress,
}: {
  title: string;
  icon: string;
  add: string;
  value: string | null;
  sub?: string;
  onPress: () => void;
}) {
  return (
    <Section title={title}>
      {value ? (
        <Row
          icon={icon}
          title={value}
          sub={sub}
          accessibilityLabel={[title, value, sub].filter(Boolean).join(', ')}
          onPress={onPress}
          last
        />
      ) : (
        <Row icon="add" title={add} onPress={onPress} last />
      )}
    </Section>
  );
}

/** equip.bandsTip: one gentle line with a dismiss; no warning icon and no red (spec §15). */
function BandsTip({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useTheme();
  return (
    <View testID="bands-tip" style={[styles.tip, { backgroundColor: t.surface }]}>
      <Text style={[label, { color: t.text, flex: 1 }]}>{gymsCopy['equip.bandsTip']}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gymsCopy['equip.bandsTip.dismiss']}
        onPress={onDismiss}
        style={[styles.tipClose, { backgroundColor: t.surfaceHi }]}
      >
        <Icon name="close" size={20} color={t.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  tip: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radii.lg, paddingLeft: 18, paddingRight: 6, paddingVertical: 6, minHeight: 56 },
  tipClose: { width: 48, height: 48, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
});
