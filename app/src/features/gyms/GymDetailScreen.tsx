/**
 * A gym's detail (brief §1.4): a list of sections, each opening its editor. An empty
 * section shows a one-line "Add …" prompt, never a blank form. Editors open as bottom
 * sheets on the cover screen and in the right pane, with Back, on the inner screen (§5).
 *
 * Sections here: name and default, equipment (its summary; the editor is task E2),
 * membership (§1.7), check-in (§1.8), location, notes, and Delete (§6.1). Hours and
 * "What you'll do here" come with groups F and E.
 *
 * On the cover screen it is its own screen with Back; on the inner screen it fills the
 * right pane of My gyms (`embedded`).
 */
import { useState } from 'react';
import { useRouter } from 'expo-router';

import { useDb } from '@/data/DbProvider';
import { useLive } from '@/data/live';
import { Row, Section } from '@/features/settings/ui';
import { AdaptiveSheet } from '@/ui/AdaptiveSheet';
import { gfmt, gymsCopy } from './copy';
import { effectiveDefault, findGym, listGyms, setDefaultGym } from './data';
import { DeleteGymSheet } from './DeleteGymSheet';
import { checkInLabel, CheckInEditor } from './editors/CheckInEditor';
import { formatLocalDate } from './editors/DateField';
import { LocationEditor } from './editors/LocationEditor';
import { MembershipEditor } from './editors/MembershipEditor';
import { NameEditor } from './editors/NameEditor';
import { NotesEditor } from './editors/NotesEditor';
import { GymsToastView } from './GymsList';
import { noticeDefaultSet } from './notice';
import type { GymRow } from './schema';
import { presetSummary } from './summary';
import { GymFrame } from './ui';

const GYMS_PATH = '/settings/gyms';

type Editor = 'name' | 'membership' | 'checkIn' | 'location' | 'notes';

const EDITOR_TITLES: Record<Editor, string> = {
  name: gymsCopy['gyms.name.label'],
  membership: gymsCopy['gyms.membership.title'],
  checkIn: gymsCopy['gyms.checkIn.label'],
  location: gymsCopy['gyms.location.label'],
  notes: gymsCopy['gyms.notes.label'],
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
      </AdaptiveSheet>
      <DeleteGymSheet gym={deleting ? gym : null} inner="side" onClose={() => setDeleting(false)} onDeleted={afterDelete} />
      {/* On the inner screen the layout's list shows the toast over both panes. */}
      {embedded ? null : <GymsToastView />}
    </>
  ) : embedded ? null : (
    <GymsToastView />
  );

  const membership = gym ? membershipParts(gym) : [];

  return (
    <GymFrame
      title={gym?.name ?? gymsCopy['gyms.title']}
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
            <Row icon="fitness_center" title={gymsCopy['equip.title']} sub={presetSummary(gym)} last />
          </Section>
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
