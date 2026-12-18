import { useState, type FormEvent } from 'react';
import { errorText, TOKEN_AUTH, TwoStepRestart } from '../data/api';
import { useSession } from '../data/store';
import { Mark } from './Icon';
import { Button, Field, Input } from './kit';

/**
 * Sign in. With two-step sign-in on, a second step asks for the code from the authenticator app, or
 * a backup code (web-session.md §3). Local builds sign in only to @example.test accounts.
 */
export function SignIn() {
  const { signIn, verifyTwoStep } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [kind, setKind] = useState<'totp' | 'backup'>('totp');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setNote(null);
    try {
      if ((await signIn(email, password)) === 'code') {
        setPassword('');
        setCode('');
        setKind('totp');
        setStep('code');
      }
    } catch (x) {
      setErr(errorText(x));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await verifyTwoStep(code, kind);
    } catch (x) {
      if (x instanceof TwoStepRestart) {
        setStep('password');
        setNote(errorText(x));
      } else {
        setErr(errorText(x));
      }
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setStep('password');
    setErr(null);
    setNote(null);
    setCode('');
  };

  return (
    <main id="main" className="main gate">
      {step === 'password' ? (
        <form className="gate-box signin" onSubmit={submitPassword} noValidate>
          <div className="signin-brand">
            <Mark size={40} />
            <span className="wordmark">Nokaru</span>
          </div>
          <h1>Sign in</h1>
          <p className="muted">
            {TOKEN_AUTH ? 'This web version talks to a local Nokaru server, with a test account ending in @example.test.' : 'Use the email and password you use in the Nokaru app.'}
          </p>
          {note ? (
            <p className="note" role="status">
              {note}
            </p>
          ) : null}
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
      ) : (
        <form className="gate-box signin" onSubmit={submitCode} noValidate>
          <div className="signin-brand">
            <Mark size={40} />
            <span className="wordmark">Nokaru</span>
          </div>
          <h1>Two-step sign-in</h1>
          <p className="muted">
            {kind === 'totp' ? 'Enter the 6-digit code from your authenticator app.' : 'Enter one of the backup codes you saved when you turned on two-step sign-in. Each works once.'}
          </p>
          <Field label={kind === 'totp' ? 'Code' : 'Backup code'} error={err}>
            {(p) => (
              <Input
                {...p}
                key={kind}
                autoFocus
                type="text"
                inputMode={kind === 'totp' ? 'numeric' : 'text'}
                autoComplete="one-time-code"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={kind === 'totp' ? 8 : 32}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
              />
            )}
          </Field>
          <Button tone="primary" type="submit" busy={busy} disabled={code.trim() === ''}>
            Verify
          </Button>
          <div className="toolbar">
            <Button
              tone="ghost"
              onClick={() => {
                setKind(kind === 'totp' ? 'backup' : 'totp');
                setCode('');
                setErr(null);
              }}
            >
              {kind === 'totp' ? 'Use a backup code' : 'Use the authenticator app'}
            </Button>
            <Button tone="ghost" onClick={back}>
              Back
            </Button>
          </div>
        </form>
      )}
    </main>
  );
}
