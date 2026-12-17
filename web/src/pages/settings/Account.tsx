import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Button, Panel, useToast } from '../../ui/kit';
import { hasOpenGymDraft } from '../../data/localData';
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
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const out = async (keepGymDraft = false) => {
    setBusy(true);
    try {
      await signOut({ keepGymDraft });
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  // A gym session in progress: ask first (PM, 2026-12-17). The default is to clear it.
  const startSignOut = () => (hasOpenGymDraft(me?.user.documentId) ? setAsking(true) : void out());
  return (
    <>
      <PageHead title="Account" />
      <div className="set-grid">
        <Section title="Signed in">
          <Fact label="Name" value={me?.user.name || 'No name'} />
          <Fact label="Email" value={<span className="set-break">{me?.user.email ?? '—'}</span>} />
          <div className="set-mt">
            <Button icon="logout" busy={busy} onClick={startSignOut}>
              Sign out
            </Button>
            <p className="muted t-caption set-mt">
              Signing out ends this browser’s session and clears what the web app kept in this browser. Your data stays on your Nokaru server.
            </p>
          </div>
        </Section>
        <Section title="Done in the phone app" sub="These need the checks the phone app does, so they’re there: Settings › Account.">
          <ul className="set-phone-list">
            <li>
              <Icon name="phone" size={18} /> Change your name
            </li>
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
      <Panel
        open={asking}
        onClose={() => setAsking(false)}
        title="A workout is in progress"
        footer={
          <>
            <Button
              tone="ghost"
              onClick={() => {
                setAsking(false);
                void navigate({ to: '/move/workout' });
              }}
            >
              End workout
            </Button>
            <Button onClick={() => void out(true)} busy={busy}>
              Keep it in this browser
            </Button>
            <Button tone="primary" onClick={() => void out(false)} busy={busy} data-autofocus>
              Discard and sign out
            </Button>
          </>
        }
      >
        <p>This browser has a gym session you haven’t ended. What should happen to it?</p>
        <ul className="set-phone-list">
          <li>
            <strong>End workout:</strong> go to it and save it, then sign out.
          </li>
          <li>
            <strong>Keep it in this browser:</strong> it stays here after you sign out, until you end or discard it. Don’t choose this on a shared computer.
          </li>
          <li>
            <strong>Discard and sign out:</strong> the session isn’t saved, and nothing is left in this browser.
          </li>
        </ul>
      </Panel>
    </>
  );
}
