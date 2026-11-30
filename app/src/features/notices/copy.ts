/** Notices copy. Calm: an info tone for every kind, never red, never a warning icon. */
export const noticesCopy = {
  'banner.dismiss': 'Dismiss',
  'banner.dismiss.spoken': 'Dismiss this notice',
  'banner.open': 'Open',
  'banner.open.spoken': 'Open the link in your browser',
  'section.title': 'Notices',
  'section.empty': 'No notices right now.',
  'section.dismissed': 'Dismissed',
} as const;

/** The icon per kind (Material Symbols). */
export const NOTICE_ICON = { announcement: 'campaign', maintenance: 'build', compat: 'system_update' } as const;
