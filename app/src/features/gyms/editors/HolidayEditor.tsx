/** Holiday hours (brief §1.4, §1.6): free text up to 500 characters. The app doesn't interpret it. */
import { useState } from 'react';

import { gymsCopy } from '../copy';
import { GymField } from '../ui';
import { SaveButton, textOrNull, useGymSave, type EditorProps } from './shared';

export function HolidayEditor({ gym, onDone }: EditorProps) {
  const [notes, setNotes] = useState(gym.holidayNotes ?? '');
  const { save, failed } = useGymSave(gym, onDone);
  return (
    <>
      <GymField
        label={gymsCopy['hours.holiday.label']}
        placeholder={gymsCopy['hours.holiday.placeholder']}
        value={notes}
        maxLength={500}
        multiline
        counter
        onChangeText={setNotes}
        error={failed ? gymsCopy['gyms.saveFailed'] : null}
      />
      <SaveButton onPress={() => save({ holidayNotes: textOrNull(notes) })} />
    </>
  );
}
