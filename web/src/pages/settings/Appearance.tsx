import { useState } from 'react';
import { Button, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { useTheme, type ThemePref } from '../../theme';
import { Section, useProfile, useProfilePatch } from './common';

const THEMES: { value: ThemePref; label: string; sub: string; icon: 'moon' | 'sun' | 'phone' }[] = [
  { value: 'dark', label: 'Dark', sub: 'Calm and dim. The default.', icon: 'moon' },
  { value: 'light', label: 'Light', sub: 'For bright rooms.', icon: 'sun' },
  { value: 'system', label: 'System', sub: 'Follows this device’s setting.', icon: 'phone' },
];

/**
 * Appearance: dark, light or system, as on the phone (SettingsHome AppearancePicker). The choice
 * applies here at once and is saved on the profile (`theme`), so it follows you between devices.
 */
export function AppearancePage() {
  const { pref, setPref } = useTheme();
  const profile = useProfile();
  const patch = useProfilePatch();
  const { toast, fail } = useToast();
  const [busy, setBusy] = useState(false);

  const choose = async (v: ThemePref) => {
    if (v === pref && profile?.theme === v) return;
    setPref(v);
    if (!profile || profile.theme === v) return;
    setBusy(true);
    try {
      await patch({ theme: v });
      toast(`Appearance: ${THEMES.find((t) => t.value === v)!.label.toLowerCase()}`);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title="Appearance" sub="Colour only where there’s data, in either theme." />
      <Section title="Theme">
        <fieldset className="set-themes" disabled={busy}>
          <legend className="sr-only">Theme</legend>
          {THEMES.map((t) => (
            <label key={t.value} className={`set-theme${pref === t.value ? ' on' : ''}`}>
              <input type="radio" name="theme" value={t.value} checked={pref === t.value} onChange={() => void choose(t.value)} />
              <span className={`set-theme-swatch ${t.value}`} aria-hidden="true">
                <Icon name={t.icon} size={22} />
              </span>
              <span className="set-radio-text">
                <span>{t.label}</span>
                <span className="set-radio-sub">{t.sub}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {profile && profile.theme !== pref ? (
          <div className="set-inline set-mt">
            <p className="muted">Your profile’s theme is {profile.theme === 'system' ? 'System' : profile.theme === 'light' ? 'Light' : 'Dark'}. This browser starts in dark.</p>
            <Button onClick={() => setPref(profile.theme)}>Use it here</Button>
          </div>
        ) : null}
      </Section>
    </>
  );
}
