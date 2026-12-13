import { verifiedEmailOf } from '../ui/VerifyEmail';

const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const token = (payload: object) => `${b64url({ alg: 'HS256' })}.${b64url(payload)}.sig`;

describe('verifiedEmailOf: the address to prefill on sign-in', () => {
  it("reads a sign-up link's address", () => {
    expect(verifiedEmailOf(token({ email: 'river@example.test' }))).toBe('river@example.test');
    expect(verifiedEmailOf(token({ email: '  river@example.test ' }))).toBe('river@example.test');
  });

  it('gives nothing without a readable address', () => {
    expect(verifiedEmailOf(undefined)).toBeNull();
    expect(verifiedEmailOf(null)).toBeNull();
    expect(verifiedEmailOf('abc')).toBeNull();
    expect(verifiedEmailOf(token({ sub: 'u1' }))).toBeNull();
    expect(verifiedEmailOf(token({ email: 42 }))).toBeNull();
    expect(verifiedEmailOf(token({ email: 'not an email' }))).toBeNull();
  });
});
