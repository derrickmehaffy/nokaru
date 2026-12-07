/**
 * One label-photo read at a time (docs/contracts/photo.md): take or pick, resize, read, then hand
 * the numbers to the caller (the meal's label sheet, or a food's form). The read stores nothing;
 * the caller's own Save does. A new photo or stop() drops a read still in flight.
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

import { pickLabelPhoto, prepareLabelPhoto, readLabelPhoto, type LabelPhotoSource, type LabelRead, type LabelReadResult } from './labelPhoto';
import { errorKind } from '@/features/meal/logSafe';

export function useLabelPhotoRead() {
  const [state, setState] = useState<{ busy: boolean; note: string | null }>({ busy: false, note: null });
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  const say = (note: string) => {
    setState({ busy: false, note });
    // Shown in a new line, which TalkBack doesn't read by itself
    AccessibilityInfo.announceForAccessibility(note);
  };
  const stop = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    setState({ busy: false, note: null });
  };

  /** `onRead` gets the numbers; `check` says what to tell the user once they are in. */
  const take = async (source: LabelPhotoSource, onRead: (read: LabelRead) => void, check: (read: LabelRead) => string) => {
    stop();
    const picked = await pickLabelPhoto(source);
    if (!picked.ok) {
      if (picked.reason === 'denied') say('Camera access is off · choose a photo instead');
      else if (picked.reason === 'failed') say("Couldn't open that · type the numbers instead");
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setState({ busy: true, note: null });
    let result: LabelReadResult;
    try {
      result = await readLabelPhoto(await prepareLabelPhoto(picked), controller.signal);
    } catch (e) {
      console.warn('label photo: could not prepare the photo', errorKind(e));
      result = { ok: false, message: "Couldn't use that photo · try another" };
    }
    // Stopped (the form closed, or another photo taken) meanwhile: this read is dropped
    if (controller.signal.aborted || inFlight.current !== controller) return;
    inFlight.current = null;
    if (!result.ok) {
      say(result.message);
      return;
    }
    onRead(result.read);
    say(check(result.read));
  };

  return { busy: state.busy, note: state.note, take, stop };
}
