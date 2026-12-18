/** Settings › Gym › Check-in reminder: the device preference's switch (checkInReminder.ts). */
import { gymsCopy } from './copy';
import { changePref } from '@/features/preferences/prefs';
import { useCheckInReminder } from './checkInReminder';
import { SwitchRow } from './ui';

export function CheckInReminderRow() {
  const on = useCheckInReminder();
  return (
    <SwitchRow
      testID="checkin-reminder-row"
      title={gymsCopy['gyms.checkIn.reminder.setting']}
      sub={gymsCopy['gyms.checkIn.reminder.sub']}
      on={on}
      onChange={(on) => changePref('checkInLine', on)}
    />
  );
}
