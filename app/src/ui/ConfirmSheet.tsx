/**
 * A yes-or-no question in the app's own sheet, in place of the stock Android dialog (UX review 1.7:
 * "use the app's own sheets everywhere"). It follows the app's theme, large text and the cover
 * screen; Android Back, the scrim and the sheet's own close all mean "no".
 *
 * Mount it at screen level, never inside a card (COMMON §3), and keep `open` in the screen's state:
 *
 *   const [asking, setAsking] = useState(false);
 *   <ConfirmSheet open={asking} title="Discard this recipe?" confirm="Discard" cancel="Keep editing"
 *     onConfirm={() => { setAsking(false); leave(); }} onCancel={() => setAsking(false)} />
 */
import type { ComponentRef, RefObject } from 'react';
import { Text, View } from 'react-native';

import { Button } from '@/auth/ui/kit';
import { useTheme } from '@/theme/ThemeProvider';
import { body } from '@/theme/type';

import { AdaptiveSheet } from './AdaptiveSheet';

export interface ConfirmSheetProps {
  open: boolean;
  /** The question, as the sheet's title ("Discard this recipe?"). */
  title: string;
  /** One or two plain sentences on what happens, or nothing. */
  message?: string;
  /** The yes button's words ("Discard"). */
  confirm: string;
  /** The no button's words ("Keep editing"). Back and the scrim do the same. */
  cancel: string;
  onConfirm(): void;
  onCancel(): void;
  /** An icon on the yes button (`delete` for a delete). */
  confirmIcon?: string;
  /** The yes button shows a spinner and both buttons wait (while the action runs). */
  busy?: boolean;
  testID?: string;
  /** The control that asked: the screen reader's focus goes back there when it closes. */
  returnFocusRef?: RefObject<ComponentRef<typeof View> | null>;
}

export function ConfirmSheet({ open, title, message, confirm, cancel, onConfirm, onCancel, confirmIcon, busy = false, testID = 'confirm-sheet', returnFocusRef }: ConfirmSheetProps) {
  const { t } = useTheme();
  return (
    <AdaptiveSheet open={open} onClose={busy ? () => undefined : onCancel} cover="bottom" inner="side" title={title} testID={testID} returnFocusRef={returnFocusRef}>
      <View style={{ gap: 8 }}>
        {message ? <Text style={[body, { color: t.text }]}>{message}</Text> : null}
        <Button title={confirm} icon={confirmIcon} busy={busy} onPress={onConfirm} />
        <Button variant="plain" title={cancel} disabled={busy} onPress={onCancel} />
      </View>
    </AdaptiveSheet>
  );
}
