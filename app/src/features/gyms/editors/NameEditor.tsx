/** Rename a gym (brief §1.4): trimmed, 1–80 characters; empty is refused with gyms.name.error. */
import { useState } from 'react';

import { gymsCopy } from '../copy';
import { GymField } from '../ui';
import { SaveButton, useGymSave, type EditorProps } from './shared';

export function NameEditor({ gym, onDone }: EditorProps) {
  const [name, setName] = useState(gym.name);
  const [empty, setEmpty] = useState(false);
  const { save, failed } = useGymSave(gym, onDone);
  const submit = () => {
    if (name.trim().length === 0) {
      setEmpty(true);
      return;
    }
    save({ name: name.trim() });
  };
  return (
    <>
      <GymField
        label={gymsCopy['gyms.name.label']}
        placeholder={gymsCopy['gyms.name.placeholder']}
        value={name}
        maxLength={80}
        autoCapitalize="words"
        returnKeyType="done"
        onSubmitEditing={submit}
        error={empty ? gymsCopy['gyms.name.error'] : failed ? gymsCopy['gyms.saveFailed'] : null}
        onChangeText={(v) => {
          setName(v);
          setEmpty(false);
        }}
      />
      <SaveButton onPress={submit} />
    </>
  );
}
