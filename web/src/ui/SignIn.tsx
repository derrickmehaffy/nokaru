import { useState, type FormEvent } from 'react';
import { errorText } from '../data/api';
import { useSession } from '../data/store';
import { Mark } from './Icon';
import { Button, Field, Input } from './kit';

/** Sign in to a local Nokaru server with a throwaway @example.test account. */
export function SignIn() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await signIn(email, password);
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main id="main" className="main gate">
      <form className="gate-box signin" onSubmit={submit} noValidate>
        <div className="signin-brand">
          <Mark size={40} />
          <span className="wordmark">Nokaru</span>
        </div>
        <h1>Sign in</h1>
        <p className="muted">This web version talks to a local Nokaru server, with a test account ending in @example.test.</p>
        <Field label="Email">
          {(p) => <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />}
        </Field>
        <Field label="Password" error={err}>
          {(p) => <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}
        </Field>
        <Button tone="primary" type="submit" busy={busy}>
          Sign in
        </Button>
      </form>
    </main>
  );
}
