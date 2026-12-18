/**
 * Settings › Check-in & progress (settings audit 2026-12-17, A, B and I): the progress photos
 * switch, the bedtime you aim for, and the two check-in cards that never notify (waist, photos).
 * Each writes the same value its own screen does; nothing here is new data.
 */
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useFocusEffect, useRouter, type Href } from 'expo-router';

import { useAppConfig } from '@/features/appConfig/appConfig';
import { CHECKIN_UI_ENABLED } from '@/features/checkin/flags';
import { BEDTIME_CHOICES, readBedtime, saveBedtime } from '@/features/checkin/sleepBedtime';
import { SwitchRow } from '@/features/gyms/ui';
import { PhotosSetupSheet } from '@/features/progress/body/BodyCard';
import { photosOn, photosSupported } from '@/features/progress/body/photos/data';
import { reminderCopy } from '@/features/reminders/copy';
import { setReminderPref, timeLabel, useReminderPrefs } from '@/features/reminders/prefs';
import { TimeSheet } from '@/features/reminders/RemindersRows';
import { settingsCopy } from './copy';
import { useTheme } from '@/theme/ThemeProvider';
import { label } from '@/theme/type';
import { Row, Section } from './ui';

export function CheckInProgressRows() {
  const { t } = useTheme();
  const router = useRouter();
  const prefs = useReminderPrefs((s) => s.prefs);
  const bodyOn = useAppConfig((s) => s.bodyMeasurements);
  const [photos, setPhotos] = useState(photosOn);
  const [setup, setSetup] = useState(false);
  const [bedtime, setBedtime] = useState(readBedtime);
  const [picking, setPicking] = useState(false);
  // Turned on or off on the photos screen, or set on the check-in's sleep card: read again on return
  useFocusEffect(
    useCallback(() => {
      setPhotos(photosOn());
      setBedtime(readBedtime());
    }, []),
  );
  const pickBedtime = (time: string | null) => {
    saveBedtime(time);
    setBedtime(readBedtime());
    setPicking(false);
  };
  const showPhotos = photosSupported();
  const cards = CHECKIN_UI_ENABLED;
  return (
    <>
      <Section>
        {showPhotos ? (
          <Row
            testID="settings-photos"
            icon="photo_library"
            title={settingsCopy['checkin.photos']}
            sub={settingsCopy['checkin.photos.sub']}
            value={photos ? settingsCopy['checkin.on'] : settingsCopy['checkin.off']}
            // On: the photos screen (where they're turned off); off: the sheet that says where they're kept
            onPress={() => (photos ? router.push('/body-photos' as Href) : setSetup(true))}
          />
        ) : null}
        <Row
          testID="settings-bedtime"
          icon="bedtime"
          title={settingsCopy['checkin.bedtime']}
          sub={settingsCopy['checkin.bedtime.sub']}
          value={bedtime ? timeLabel(bedtime) : settingsCopy['checkin.bedtime.none']}
          onPress={() => setPicking(true)}
          last={!bedtime}
        />
        {bedtime ? <Row testID="settings-bedtime-clear" icon="close" title={settingsCopy['checkin.bedtime.clear']} onPress={() => pickBedtime(null)} last /> : null}
      </Section>
      {cards && (bodyOn || showPhotos) ? (
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="header" style={[label, { color: t.muted, paddingHorizontal: 4, paddingTop: 8 }]}>
            {settingsCopy['checkin.cards']}
          </Text>
          {bodyOn ? <SwitchRow testID="reminder-waist" title={reminderCopy['waist.title']} sub={reminderCopy['waist.row']} on={prefs.waist.on} onChange={(on) => setReminderPref('waist', { on })} /> : null}
          {showPhotos ? <SwitchRow testID="reminder-photos" title={reminderCopy['photos.title']} sub={reminderCopy['photos.row']} on={prefs.photos.on} onChange={(on) => setReminderPref('photos', { on })} /> : null}
        </View>
      ) : null}
      <TimeSheet visible={picking} value={bedtime ?? '23:00'} title={settingsCopy['checkin.bedtime']} choices={BEDTIME_CHOICES} onPick={pickBedtime} onClose={() => setPicking(false)} />
      {setup ? (
        <PhotosSetupSheet
          onClose={() => {
            setSetup(false);
            setPhotos(photosOn());
          }}
        />
      ) : null}
    </>
  );
}
