import { securityCopy } from '../../features/security/copy';
import type { AuthErrorKind } from '../client';

/** Calm, sentence-case copy for auth failures. Never says whether an account exists. */
export const AUTH_MESSAGES: Record<AuthErrorKind, string> = {
  offline: "Can't reach the server",
  noServer: 'No server is set up yet.',
  // Names neither field (no hint which one was wrong).
  invalidCredentials: "Couldn't sign you in. Check your details and try again.",
  locked: 'Too many attempts. Try again in 15 minutes or reset your password.',
  notVerified: 'Verify your address first. Open the link we sent, or get a new one.',
  rateLimited: 'Too many tries for now. Wait a minute, then try again.',
  invalidCode: "That code didn't work. Check it and try again.",
  codeExpired: 'That code has expired. Send a new one.',
  tooManyAttempts: 'Too many tries with this code. Send a new one.',
  invalidToken: 'This link has expired or was already used. Ask for a new one.',
  weakPassword: 'Choose a stronger password.',
  passwordTooLong: 'Use 128 characters or fewer.',
  invalidInput: 'Check the email address.',
  // Settings › Security deck (copy-deck-security.md): `signin.emailCode.blocked`
  passwordSignInRequired: securityCopy['signin.emailCode.blocked'],
  twoFactorRequired: securityCopy['signin.twoStepRequired'],
  // The deck's `limit.later`: an hourly limit, so never "wait a minute"
  tryLater: securityCopy['limit.later'],
  // The contract's wording for an email-send limit (codes, links, reset, change of email)
  tooManyEmails: securityCopy['limit.emails'],
  wrongPassword: securityCopy['password.err.current'],
  wrongTwoStepCode: securityCopy['signin.code.wrong'],
  twoStepLocked: securityCopy['signin.code.locked'],
  challengeExpired: securityCopy['signin.code.restart'],
  localCheck: "Couldn't check local data, try again",
  server: 'Something went wrong on the server. Try again in a moment.',
};

export const OFFLINE_DETAIL = 'Check your connection, then try again.';
