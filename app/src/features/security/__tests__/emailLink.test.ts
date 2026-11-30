/**
 * Telling `verify-email` links apart by the token's payload `requestType` (display only, no
 * signature check). Anything unreadable is a sign-up link, which keeps today's path.
 */
import { decodeEmailLinkPayload, emailLinkInfo } from '../emailLink';
import { fakeJwt } from './fakeAuthServer';

describe('emailLinkInfo', () => {
  it('change-email-confirmation → approve (step 2), with the new address for display', () => {
    const token = fakeJwt({ email: 'sam@example.com', updateTo: 'sam.new@example.com', requestType: 'change-email-confirmation' });
    expect(emailLinkInfo(token)).toEqual({ kind: 'changeApprove', newEmail: 'sam.new@example.com' });
  });

  it('change-email-verification → confirm (step 3)', () => {
    const token = fakeJwt({ email: 'sam@example.com', updateTo: 'sam.new@example.com', requestType: 'change-email-verification' });
    expect(emailLinkInfo(token)).toEqual({ kind: 'changeConfirm', newEmail: 'sam.new@example.com' });
  });

  it('no requestType → sign-up', () => {
    expect(emailLinkInfo(fakeJwt({ email: 'sam@example.com' })).kind).toBe('signUp');
    expect(emailLinkInfo(fakeJwt({ email: 'sam@example.com', requestType: 'something-else' })).kind).toBe('signUp');
  });

  it('decodes base64url with UTF-8 and without padding', () => {
    const token = fakeJwt({ email: 'zoë@example.com', updateTo: 'zoë+new@example.com', requestType: 'change-email-verification' });
    expect(emailLinkInfo(token).newEmail).toBe('zoë+new@example.com');
  });

  it('junk tokens are sign-up links, and never throw', () => {
    for (const junk of [
      undefined,
      null,
      '',
      'not-a-jwt',
      'a.b',
      'a..c',
      'a.!!!.c',
      'a.bm90IGpzb24.c', // "not json"
      `a.${Buffer.from('[1,2]').toString('base64url')}.c`,
      `a.${Buffer.from('null').toString('base64url')}.c`,
      `a.${Buffer.from([0xff, 0xfe]).toString('base64url')}.c`,
      'x'.repeat(5000),
    ]) {
      expect(emailLinkInfo(junk as string)).toEqual({ kind: 'signUp', newEmail: null });
    }
    expect(decodeEmailLinkPayload('a.!!!.c')).toBeNull();
  });

  it('an updateTo that is not a plausible string is not shown', () => {
    const token = fakeJwt({ requestType: 'change-email-confirmation', updateTo: 42 });
    expect(emailLinkInfo(token)).toEqual({ kind: 'changeApprove', newEmail: null });
  });
});
