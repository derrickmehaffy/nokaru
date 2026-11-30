/** Notes on a gym (brief §1.4): up to 500 characters, with gyms.notes.help (no codes or numbers). */
import { useState } from 'react';

import { gymsCopy } from '../copy';
import { GymField } from '../ui';
import { SaveButton, textOrNull, useGymSave, type EditorProps } from './shared';

export function NotesEditor({ gym, onDone }: EditorProps) {
  const [notes, setNotes] = useState(gym.notes ?? '');
  const { save, failed } = useGymSave(gym, onDone);
  return (
    <>
      <GymField
        label={gymsCopy['gyms.notes.label']}
        help={gymsCopy['gyms.notes.help']}
        value={notes}
        maxLength={500}
        multiline
        counter
        onChangeText={setNotes}
        error={failed ? gymsCopy['gyms.saveFailed'] : null}
      />
      <SaveButton onPress={() => save({ notes: textOrNull(notes) })} />
    </>
  );
}
