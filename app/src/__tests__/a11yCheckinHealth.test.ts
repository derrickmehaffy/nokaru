/**
 * Check-in and Health Connect with TalkBack (accessibility sweep; accessibility-only changes). The
 * sheet's modality over Today, the steps-option label and the week header have render tests
 * (deepLink.test, sheet.test); these are the smaller pieces.
 */
const fs = jest.requireActual<typeof import('fs')>('fs');
const path = jest.requireActual<typeof import('path')>('path');
const read = (f: string) => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');

it("the check-in hero's signed number is hidden from TalkBack (the line below says it in words)", () => {
  expect(read('features/checkin/cards/HeroStats.tsx')).toMatch(/accessible=\{false\}\s+importantForAccessibility="no"\s+accessibilityElementsHidden/);
});

it('check-in card labels ("One idea for this week", "Your plans") are headers', () => {
  expect(read('features/checkin/cards/ui.tsx')).toMatch(/<Text accessibilityRole="header" style=\{\[sectionLabel, styles\.flex/);
});

it('Health Connect announces its status after Sync now, and the status row wraps', () => {
  const src = read('features/health/HealthScreen.tsx');
  expect(src).toMatch(/testID="health-status" accessibilityLiveRegion="polite"/);
  expect(src).toMatch(/head: \{ flexDirection: 'row', flexWrap: 'wrap'/);
});

it('the offer option rows and the if-then input have a 3:1 edge (inputBorder, not the faint border)', () => {
  const offer = read('features/checkin/cards/OfferCard.tsx');
  expect(offer).toMatch(/borderColor: on \? t\.accent : t\.inputBorder/);
  const ifThen = read('features/checkin/cards/IfThenCard.tsx');
  expect(ifThen).toMatch(/styles\.input, \{ color: t\.text, borderColor: t\.inputBorder/);
  for (const src of [offer, ifThen]) expect(src).not.toMatch(/borderColor: (on \? t\.accent : )?t\.border\b/);
});
