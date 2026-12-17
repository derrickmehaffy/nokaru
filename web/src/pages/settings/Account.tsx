import { useState } from 'react';
import { Button, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { useMe, useSession } from '../../data/store';
import { Fact, Section } from './common';

/**
 * Account: who's signed in, and sign out. Password, email, two-step sign-in and deleting the
 * account are done in the phone app (Settings › Account › Security), as they need its step-up checks.
 */
export function AccountPage() {
  const me = useMe().data;
  const { signOut } = useSession();
  const { fail } = useToast();
  const [busy, setBusy] = useState(false);
  const out = async () => {
    setBusy(true);
    try {
      await signOut();
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  return (
    <>
      <PageHead title="Account" />
      <div className="set-grid">
        <Section title="Signed in">
          <Fact label="Name" value={me?.user.name || 'No name'} />
          <Fact label="Email" value={<span className="set-break">{me?.user.email ?? '—'}</span>} />
          <div className="set-mt">
            <Button icon="logout" busy={busy} onClick={() => void out()}>
              Sign out
            </Button>
            <p className="muted t-caption set-mt">Signing out here ends this browser’s session only. Your data stays on your Nokaru server.</p>
          </div>
        </Section>
        <Section title="Done in the phone app" sub="These need the checks the phone app does, so they’re there: Settings › Account.">
          <ul className="set-phone-list">
            <li>
              <Icon name="phone" size={18} /> Change your password
            </li>
            <li>
              <Icon name="phone" size={18} /> Change your email
            </li>
            <li>
              <Icon name="phone" size={18} /> Two-step sign-in and signed-in devices
            </li>
            <li>
              <Icon name="phone" size={18} /> Delete your account and everything you logged
            </li>
          </ul>
        </Section>
      </div>
    </>
  );
}
