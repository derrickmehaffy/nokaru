import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useRouter, type Href } from 'expo-router';

import { readToken, refreshAuth } from '@/auth/state';
import { AuthScreen, Banner, BrandMark, Button, Title } from '@/auth/ui/kit';
import { openEmailLink, securityErrorMessage, type EmailLinkOutcome } from './api';
import { securityCopy, sfmt } from './copy';
import type { EmailLinkInfo } from './emailLink';
import { SECURITY_PATH } from './SecurityScreen';

type State = { step: 'checking' } | { step: 'ready' } | { step: 'working' } | EmailLinkOutcome;

/**
 * A change-of-email App Link (`/api/auth/verify-email?token=…` whose token says
 * `change-email-confirmation` or `change-email-verification`): steps 2 and 3 of a change of email.
 *
 * Like every email link, nothing is called until the button is tapped (SEC-019). Then
 * `GET verify-email` **with Bearer**:
 *  - step 2 (approve) → "Now check your new inbox";
 *  - step 3 (confirm) → "Your email is now …", and every other session has ended: said so, and
 *    /api/me is read again.
 * Signed out, nothing is called (the server would start a session for whoever opened the link):
 * the screen asks to sign in first. Another account's link, an expired link and errors all get a
 * calm line; nothing here throws.
 */
export function EmailChangeLink({ token, info }: { token: string; info: EmailLinkInfo }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ step: 'checking' });
  const approve = info.kind === 'changeApprove';

  useEffect(() => {
    let live = true;
    void readToken().then((t) => live && setState(t ? { step: 'ready' } : { result: 'signedOut' }));
    return () => {
      live = false;
    };
  }, []);

  const go = async () => {
    setState({ step: 'working' });
    const outcome = await openEmailLink(token);
    setState(outcome);
    // The address changed: read /api/me again (Settings shows the new one)
    if (outcome.result === 'changed') void refreshAuth();
  };

  const leave = (signedIn: boolean) => router.replace((signedIn ? SECURITY_PATH : '/login') as Href);

  let title: string;
  let sub: string | undefined;
  let content: ReactNode = null;
  if ('result' in state) {
    switch (state.result) {
      case 'approved':
        title = securityCopy['email.step2.title'];
        sub = info.newEmail ? sfmt('email.step2.body', { new: info.newEmail }) : undefined;
        content = <Button title={securityCopy['email.link.done']} onPress={() => leave(true)} />;
        break;
      case 'changed': {
        const email = state.email ?? info.newEmail;
        title = securityCopy['email.done.title'];
        sub = email ? sfmt('email.done', { new: email }) : undefined;
        content = (
          <>
            <Banner tone="info" icon="devices">
              {securityCopy['email.done.othersSignedOut']}
            </Banner>
            <Button title={securityCopy['email.link.done']} onPress={() => leave(true)} />
          </>
        );
        break;
      }
      case 'signedOut':
        title = securityCopy['email.link.signedOut.title'];
        sub = securityCopy['email.link.signedOut.body'];
        content = <Button title="Back to sign in" onPress={() => leave(false)} />;
        break;
      case 'otherAccount':
        title = securityCopy['email.link.otherAccount.title'];
        sub = securityCopy['email.link.otherAccount.body'];
        content = <Button variant="secondary" title={securityCopy['email.link.done']} onPress={() => leave(true)} />;
        break;
      case 'expired':
        title = approve ? securityCopy['email.link.approve.title'] : securityCopy['email.link.confirm.title'];
        content = (
          <>
            <Banner icon="link_off">{securityCopy['email.err.expired']}</Banner>
            <Button variant="secondary" title={securityCopy['email.link.done']} onPress={() => leave(true)} />
          </>
        );
        break;
      default:
        title = approve ? securityCopy['email.link.approve.title'] : securityCopy['email.link.confirm.title'];
        content = (
          <>
            <Banner>{securityErrorMessage(state.error)}</Banner>
            <Button
              variant="secondary"
              icon="refresh"
              title={approve ? securityCopy['email.link.approve.button'] : securityCopy['email.link.confirm.button']}
              onPress={() => void go()}
            />
          </>
        );
    }
  } else {
    title = approve ? securityCopy['email.link.approve.title'] : securityCopy['email.link.confirm.title'];
    sub =
      state.step === 'working'
        ? securityCopy['email.link.working']
        : approve
          ? securityCopy['email.link.approve.body']
          : securityCopy['email.link.confirm.body'];
    content =
      state.step === 'checking' ? null : (
        <Button
          title={approve ? securityCopy['email.link.approve.button'] : securityCopy['email.link.confirm.button']}
          icon="mark_email_read"
          busy={state.step === 'working'}
          onPress={() => void go()}
        />
      );
  }

  return (
    <AuthScreen>
      <View testID="email-change-link" style={{ gap: 18 }}>
        <BrandMark size={48} />
        <Title sub={sub}>{title}</Title>
      </View>
      {content}
    </AuthScreen>
  );
}
