/**
 * The widget's links: the action whitelist, and the trust check that tells a real widget tap
 * (token extra from the receiver) from any app firing the same nokaru:// link.
 */
import Storage from 'expo-sqlite/kv-store';

import type { WidgetLaunch } from '../../../../modules/nokaru-widget-link';
import {
  constantTimeEqual,
  markWidgetLaunchHandled,
  parseWidgetAction,
  WIDGET_DEBOUNCE_MS,
  WIDGET_LAUNCH_MAX_AGE_MS,
  WIDGET_LINKS,
  widgetActionTrusted,
  widgetDebounceOk,
} from '../links';
import { ensureWidgetToken, readWidgetToken, rotateWidgetToken, WIDGET_TOKEN_KEY } from '../token';

jest.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => new Uint8Array(jest.requireActual<typeof import('crypto')>('crypto').randomBytes(n)),
}));

let mockLaunch: WidgetLaunch | null = null;
const mockPeek = jest.fn(() => mockLaunch);
const mockClearLaunch = jest.fn(() => {
  mockLaunch = null;
});
jest.mock('../../../../modules/nokaru-widget-link', () => ({
  __esModule: true,
  default: { peekLaunch: () => mockPeek(), clearLaunch: () => mockClearLaunch() },
}));

beforeEach(() => {
  Storage.removeItemSync(WIDGET_TOKEN_KEY);
  mockLaunch = null;
  mockPeek.mockClear();
  mockClearLaunch.mockClear();
});

describe('parseWidgetAction: a whitelist', () => {
  it('reads the four actions', () => {
    for (const a of ['meal', 'water', 'weight', 'start'] as const) expect(parseWidgetAction({ action: a })).toBe(a);
  });

  it('anything else is null', () => {
    for (const params of [
      {},
      { action: '' },
      { action: 'Water' },
      { action: 'water ' },
      { action: 'delete' },
      { action: ['water', 'water'] },
      { Action: 'water' },
      { action: 'water&amount=999' },
    ]) {
      expect(parseWidgetAction(params)).toBeNull();
    }
    expect(parseWidgetAction(null)).toBeNull();
    expect(parseWidgetAction(undefined)).toBeNull();
  });

  it('ignores every other param', () => {
    expect(parseWidgetAction({ action: 'water', amount: '9999', text: 'pizza', send: '1' })).toBe('water');
  });
});

describe('the links', () => {
  it('Today owns meal, water and weight; Move owns start; no token in any URI', () => {
    expect(WIDGET_LINKS).toEqual({
      meal: 'nokaru://today?action=meal',
      water: 'nokaru://today?action=water',
      weight: 'nokaru://today?action=weight',
      start: 'nokaru://move?action=start',
    });
  });

  it('the receiver (Kotlin) holds the same table', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    const kt = fs.readFileSync(
      path.join(__dirname, '../../../../modules/nokaru-widget-link/android/src/main/java/app/nokaru/widgetlink/WidgetLinks.kt'),
      'utf8',
    );
    for (const [action, uri] of Object.entries(WIDGET_LINKS)) expect(kt).toContain(`"${action}" to "${uri}"`);
  });
});

describe('constantTimeEqual', () => {
  it('equal strings only', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'ab')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
  });

  it('looks at every character, wherever the first difference is (no early exit)', () => {
    const a = 'a'.repeat(64);
    const reads = (b: string) => {
      let n = 0;
      const spy = { length: b.length, charCodeAt: (i: number) => (n++, b.charCodeAt(i)) } as unknown as string;
      constantTimeEqual(a, spy);
      return n;
    };
    expect(reads('b' + 'a'.repeat(63))).toBe(64);
    expect(reads('a'.repeat(63) + 'b')).toBe(64);
    expect(reads(a)).toBe(64);
  });
});

describe('widgetActionTrusted', () => {
  const tap = (action: keyof typeof WIDGET_LINKS, token: string | null, extra: Partial<WidgetLaunch> = {}) => {
    mockLaunch = { uri: WIDGET_LINKS[action], token: token ?? '', ageMs: 1200, ...extra };
  };

  it('trusts a widget tap whose token matches the stored one', () => {
    const token = ensureWidgetToken()!;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    tap('water', token);
    expect(widgetActionTrusted({ action: 'water' })).toBe(true);
    // Read only: the same answer again, and nothing cleared
    expect(widgetActionTrusted({ action: 'water' })).toBe(true);
    expect(mockClearLaunch).not.toHaveBeenCalled();
    expect(readWidgetToken()).toBe(token);
  });

  it('a wrong token is not trusted', () => {
    const token = ensureWidgetToken()!;
    const wrong = (token[0] === 'a' ? 'b' : 'a') + token.slice(1);
    tap('water', wrong);
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });

  it('a missing token, or one of the wrong length or shape, is not trusted', () => {
    const token = ensureWidgetToken()!;
    for (const t of [null, '', token.slice(0, 63), token + '0', token.toUpperCase(), token.slice(0, 62) + 'zz']) {
      tap('water', t);
      expect(widgetActionTrusted({ action: 'water' })).toBe(false);
    }
    // No mockLaunch extras at all (a link from any other app)
    mockLaunch = null;
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });

  it('no stored token: nothing is trusted, even a tap carrying a well-formed one', () => {
    tap('water', 'a'.repeat(64));
    expect(readWidgetToken()).toBeNull();
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
    Storage.setItemSync(WIDGET_TOKEN_KEY, 'not-a-token');
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });

  it('the tap must be for the same action as the params', () => {
    const token = ensureWidgetToken()!;
    tap('meal', token);
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
    expect(widgetActionTrusted({ action: 'meal' })).toBe(true);
    mockLaunch = { uri: 'nokaru://today?action=water&amount=9', token, ageMs: 10 };
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });

  it('a stale mockLaunch is not trusted', () => {
    const token = ensureWidgetToken()!;
    tap('water', token, { ageMs: WIDGET_LAUNCH_MAX_AGE_MS + 1 });
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
    tap('water', token, { ageMs: -1 });
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });

  it('a rotated token (sign-out) stops an old tap being trusted', () => {
    const token = ensureWidgetToken()!;
    tap('water', token);
    rotateWidgetToken();
    expect(readWidgetToken()).not.toBe(token);
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });

  it('bad params are never trusted, whatever the mockLaunch', () => {
    const token = ensureWidgetToken()!;
    tap('water', token);
    expect(widgetActionTrusted({})).toBe(false);
    expect(widgetActionTrusted({ action: 'WATER' })).toBe(false);
    expect(widgetActionTrusted(null)).toBe(false);
  });

  it('markWidgetLaunchHandled clears the launch: the same tap is trusted once', () => {
    const token = ensureWidgetToken()!;
    tap('water', token);
    expect(widgetActionTrusted({ action: 'water' })).toBe(true);
    markWidgetLaunchHandled();
    expect(mockClearLaunch).toHaveBeenCalledTimes(1);
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });

  it('a throwing native module is untrusted, never a crash', () => {
    ensureWidgetToken();
    mockPeek.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    expect(widgetActionTrusted({ action: 'water' })).toBe(false);
  });
});

describe('widgetDebounceOk: at most once per ~5 s', () => {
  it('the first is accepted, a second inside the window is not, after it is', () => {
    expect(WIDGET_DEBOUNCE_MS).toBe(5_000);
    expect(widgetDebounceOk(null, 1_000)).toBe(true);
    expect(widgetDebounceOk(1_000, 1_000)).toBe(false);
    expect(widgetDebounceOk(1_000, 5_999)).toBe(false);
    expect(widgetDebounceOk(1_000, 6_000)).toBe(true);
  });

  it('a custom window, and a clock that went back, are handled', () => {
    expect(widgetDebounceOk(0, 100, 50)).toBe(true);
    expect(widgetDebounceOk(10_000, 2_000)).toBe(true);
    expect(widgetDebounceOk(Number.NaN, 0)).toBe(true);
  });
});
