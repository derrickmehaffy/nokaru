/** The plan editor's shared row buttons (training-plans.md §7a). */
import { StyleSheet, View } from 'react-native';

import { copy, fmt } from './copy';
import { GymButton } from './ui';

/** Edit / Up / Down / Remove for a day or a lift. A missing handler leaves its button out; screen readers hear the row's name with each. */
export function RowActions({
  name,
  testID,
  onEdit,
  onUp,
  onDown,
  onRemove,
  moveHint,
}: {
  name: string;
  testID: string;
  onEdit?: () => void;
  onUp?: () => void;
  onDown?: () => void;
  onRemove?: () => void;
  /** Why a move isn't offered (a superset), read with the row's buttons. */
  moveHint?: string;
}) {
  return (
    <View style={styles.actions}>
      {onEdit ? <GymButton testID={`${testID}-edit`} label={copy['planEdit.edit']} accessibilityLabel={fmt('planEdit.a11y.edit', { name })} onPress={onEdit} /> : null}
      {onUp ? <GymButton testID={`${testID}-up`} label={copy['planEdit.up']} icon="arrow_upward" accessibilityLabel={fmt('planEdit.a11y.up', { name })} accessibilityHint={moveHint} onPress={onUp} /> : null}
      {onDown ? <GymButton testID={`${testID}-down`} label={copy['planEdit.down']} icon="arrow_downward" accessibilityLabel={fmt('planEdit.a11y.down', { name })} accessibilityHint={moveHint} onPress={onDown} /> : null}
      {onRemove ? <GymButton testID={`${testID}-remove`} label={copy['planEdit.remove']} icon="delete" accessibilityLabel={fmt('planEdit.a11y.remove', { name })} onPress={onRemove} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
});
