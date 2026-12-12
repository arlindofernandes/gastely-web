import { describe, expect, it } from 'vitest';

import { createSession } from './session.factory';

const response = {
  accessToken: ' access-one ',
  refreshToken: ' refresh-one ',
  tokenType: 'Bearer',
  expiresIn: 60,
};
const startedAt = 1_700_000_000_000;

describe('session construction', () => {
  it('creates a frozen independent session with an absolute expiration', () => {
    const input = { ...response };
    const session = createSession(input, startedAt);
    expect(session).toEqual({
      accessToken: input.accessToken,
      refreshToken: input.refreshToken,
      accessTokenExpiresAt: startedAt + 60_000,
    });
    expect(Object.isFrozen(session)).toBe(true);
    input.accessToken = 'changed';
    expect(session.accessToken).toBe(response.accessToken);
    expect(Reflect.set(session, 'refreshToken', 'changed')).toBe(false);
  });

  it.each([
    null,
    undefined,
    [],
    'text',
    1,
    {},
    { ...response, accessToken: undefined },
    { ...response, refreshToken: undefined },
    { ...response, tokenType: undefined },
    { ...response, expiresIn: undefined },
    { ...response, accessToken: 1 },
    { ...response, accessToken: '' },
    { ...response, accessToken: ' \t' },
    { ...response, refreshToken: null },
    { ...response, refreshToken: '' },
    { ...response, refreshToken: ' ' },
    { ...response, tokenType: 'bearer' },
    { ...response, tokenType: null },
    { ...response, expiresIn: '60' },
    { ...response, expiresIn: -1 },
    { ...response, expiresIn: 0.5 },
    { ...response, expiresIn: NaN },
    { ...response, expiresIn: Infinity },
    { ...response, expiresIn: -Infinity },
    { ...response, expiresIn: Number.MAX_SAFE_INTEGER + 1 },
    { ...response, expiresIn: Number.MAX_SAFE_INTEGER },
  ])('rejects invalid response %#', (value) => {
    expect(() => createSession(value, startedAt)).toThrow('Invalid authentication response');
  });

  it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid request start time %s',
    (time) => {
      expect(() => createSession(response, time)).toThrow('Invalid authentication response');
    },
  );

  it('rejects addition overflow and accepts the safe integer boundary', () => {
    expect(() =>
      createSession({ ...response, expiresIn: 1 }, Number.MAX_SAFE_INTEGER - 999),
    ).toThrow();
    expect(
      createSession({ ...response, expiresIn: 1 }, Number.MAX_SAFE_INTEGER - 1000)
        .accessTokenExpiresAt,
    ).toBe(Number.MAX_SAFE_INTEGER);
  });
});
