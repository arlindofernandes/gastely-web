import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { createSession } from './session.factory';
import { SessionStore } from './session.store';

describe('SessionStore', () => {
  let store: SessionStore;
  const response = {
    accessToken: ' access-one ',
    refreshToken: ' refresh-one ',
    tokenType: 'Bearer',
    expiresIn: 60,
  };
  const startedAt = 1_700_000_000_000;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    store = TestBed.inject(SessionStore);
  });

  it('starts empty and exposes local presence separately from token usability', () => {
    expect(store.hasSession()).toBe(false);
    expect(store.accessToken()).toBeNull();
    expect(store.getRefreshToken()).toBeNull();
    expect(store.isAccessTokenUsable(startedAt)).toBe(false);
  });

  it('establishes a session, preserves token contents and checks expiration explicitly', () => {
    store.establish(response, startedAt);
    expect(store.hasSession()).toBe(true);
    expect(store.accessToken()).toBe(response.accessToken);
    expect(store.getRefreshToken()).toBe(response.refreshToken);
    expect(store.isAccessTokenUsable(startedAt + 59_999)).toBe(true);
    expect(store.isAccessTokenUsable(startedAt + 60_000)).toBe(false);
    expect(store.isAccessTokenUsable(startedAt + 60_001)).toBe(false);
    expect(store.hasSession()).toBe(true);
  });

  it('accepts zero seconds without claiming that the refresh token is invalid', () => {
    store.establish({ ...response, expiresIn: 0 }, startedAt);
    expect(store.hasSession()).toBe(true);
    expect(store.isAccessTokenUsable(startedAt)).toBe(false);
    expect(store.getRefreshToken()).toBe(response.refreshToken);
  });

  it('reactively replaces the entire pair and clears repeatedly', () => {
    expect(store.accessToken()).toBeNull();
    store.establish(response, startedAt);
    expect(store.accessToken()).toBe(response.accessToken);
    store.establish(
      { ...response, accessToken: 'access-two', refreshToken: 'refresh-two' },
      startedAt,
    );
    expect(store.hasSession()).toBe(true);
    expect(store.accessToken()).toBe('access-two');
    expect(store.getRefreshToken()).toBe('refresh-two');
    store.clear();
    store.clear();
    expect(store.hasSession()).toBe(false);
    expect(store.accessToken()).toBeNull();
    expect(store.getRefreshToken()).toBeNull();
  });

  it('rejects invalid replacement without changing the previous session', () => {
    store.establish(response, startedAt);
    expect(() => store.establish({ ...response, refreshToken: '' }, startedAt)).toThrow(
      'Invalid authentication response',
    );
    expect(store.accessToken()).toBe(response.accessToken);
    expect(store.getRefreshToken()).toBe(response.refreshToken);
    expect(store.isAccessTokenUsable(startedAt + 59_999)).toBe(true);
  });

  it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    'does not report a token usable at invalid time %s',
    (now) => {
      store.establish(response, startedAt);
      expect(store.isAccessTokenUsable(now)).toBe(false);
    },
  );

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
});
