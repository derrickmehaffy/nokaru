import { PlaceholderScreen } from '@/ui/PlaceholderScreen';

const dateFmt = new Intl.DateTimeFormat('en-US', {
  weekday: 'long',
  month: 'short',
  day: 'numeric',
});

// Placeholder: the real Today (log box, totals, meals) arrives in group D.
export default function Today() {
  // Formatted per render so the date is right after midnight / a long background.
  return <PlaceholderScreen title="Today" eyebrow={dateFmt.format(new Date())} />;
}
