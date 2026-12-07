import { useState, type FormEvent } from 'react';
import { useData } from '../data/DataContext';
import { LocalAuthError } from '../data/localStrapi';
import { useTheme, type ThemePref } from '../theme';
import { Card, PageHead, Seg } from '../ui/parts';

export function Settings() {
  const { data, connectLocal, useSample } = useData();
  const { pref, setPref } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await connectLocal(email, password);
      setPassword('');
    } catch (err) {
      setError(err instanceof LocalAuthError ? err.message : 'Couldn’t reach the local server. Is Strapi running on port 1337?');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead title="Settings" />
      <div className="grid">
        <Card title="Appearance" className="span-6">
          <Seg<ThemePref>
            label="Theme"
            options={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
              { value: 'system', label: 'Match device' },
            ]}
            value={pref}
            onChange={setPref}
          />
        </Card>

        <Card title="Data" className="span-6">
          {data.origin.kind === 'sample' ? (
            <>
              <p style={{ marginTop: 0 }}>
                You’re looking at <strong>synthetic sample data</strong>: a made-up person, generated in this browser. Nothing is sent anywhere.
              </p>
              <form onSubmit={submit} style={{ display: 'grid', gap: 12 }} aria-describedby="local-hint">
                <p id="local-hint" className="t-caption muted" style={{ margin: 0 }}>
                  Or sign in to a <strong>local</strong> Nokaru server started on this computer, with an @example.test test account. Never a real account: this prototype refuses any other address.
                </p>
                <div className="field">
                  <label htmlFor="email">Email</label>
                  <input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="tester@example.test" />
                </div>
                <div className="field">
                  <label htmlFor="password">Password</label>
                  <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                </div>
                {error ? (
                  <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>
                    {error}
                  </p>
                ) : null}
                <div>
                  <button className="btn primary" type="submit" disabled={busy}>
                    {busy ? 'Signing in…' : 'Use my local server'}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>
                Signed in to your local server as <strong>{data.profile.email}</strong>. The session lives only in this tab’s memory.
              </p>
              <button type="button" className="btn" onClick={useSample}>
                Sign out and show sample data
              </button>
            </>
          )}
        </Card>

        <Card title="In the app only" className="span-12">
          <p style={{ marginTop: 0 }}>These stay on your phone, where they’re built and reviewed:</p>
          <ul style={{ margin: 0, paddingLeft: 20, display: 'grid', gap: 4 }}>
            <li>Logging meals, weigh-ins, water, steps and days off</li>
            <li>Live workouts: sets, the rest timer and swaps</li>
            <li>Photos, Health Connect and reminders</li>
            <li>Your password, email, two-step sign-in, Claude access and deleting your account</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
