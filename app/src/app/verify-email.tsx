import VerifyEmail from '@/auth/ui/VerifyEmail';

/**
 * nokaru://verify-email?token=<jwt> fallback. A custom-scheme link only navigates
 * (SEC-019): the screen asks for a tap before calling verify. The App Link
 * (/api/auth/verify-email) verifies at once.
 */
export default function NativeVerifyEmail() {
  return <VerifyEmail confirmFirst />;
}
