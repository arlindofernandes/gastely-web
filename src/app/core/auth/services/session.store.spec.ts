import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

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

  it('creates a distinct revision for each successful establishment and clear, including repeated clears', () => {
    const initial = store.getRevision();
    expect(store.isCurrentRevision(initial)).toBe(true);
    store.establish(response, startedAt);
    const first = store.getRevision();
    expect(first).not.toBe(initial);
    expect(store.isCurrentRevision(initial)).toBe(false);
    store.establish(response, startedAt);
    const second = store.getRevision();
    expect(second).not.toBe(first);
    store.clear();
    const cleared = store.getRevision();
    expect(cleared).not.toBe(second);
    store.clear();
    expect(store.getRevision()).not.toBe(cleared);
    expect(store.hasSession()).toBe(false);
    expect(store.accessToken()).toBeNull();
  });

  it('does not change tokens or revision when unconditional or conditional validation fails', () => {
    store.establish(response, startedAt);
    const revision = store.getRevision();
    expect(() => store.establish(null, startedAt)).toThrow('Invalid authentication response');
    expect(() => store.establishIfCurrent(revision, null, startedAt)).toThrow(
      'Invalid authentication response',
    );
    expect(store.isCurrentRevision(revision)).toBe(true);
    expect(store.hasSession()).toBe(true);
    expect(store.accessToken()).toBe(response.accessToken);
    expect(store.getRefreshToken()).toBe(response.refreshToken);
  });

  it('conditionally establishes from an empty revision and clears only with the current revision', () => {
    const empty = store.getRevision();
    expect(store.establishIfCurrent(empty, response, startedAt)).toBe(true);
    const established = store.getRevision();
    expect(established).not.toBe(empty);
    expect(store.hasSession()).toBe(true);
    expect(store.accessToken()).toBe(response.accessToken);
    expect(store.clearIfCurrent(empty)).toBe(false);
    expect(store.getRevision()).toBe(established);
    expect(store.getRefreshToken()).toBe(response.refreshToken);
    expect(store.clearIfCurrent(established)).toBe(true);
    expect(store.isCurrentRevision(established)).toBe(false);
    expect(store.hasSession()).toBe(false);
    expect(store.accessToken()).toBeNull();
    expect(store.getRefreshToken()).toBeNull();
  });

  it('ignores an old response after logout without inspecting it', () => {
    store.establish(response, startedAt);
    const revision = store.getRevision();
    store.clear();
    const cleared = store.getRevision();
    const staleResponse = {
      get accessToken(): never {
        throw new Error('Response was inspected');
      },
    };
    expect(store.establishIfCurrent(revision, staleResponse, startedAt)).toBe(false);
    expect(store.getRevision()).toBe(cleared);
    expect(store.hasSession()).toBe(false);
  });

  it('ignores old responses and failures after session replacement', () => {
    store.establish(response, startedAt);
    const old = store.getRevision();
    store.establish(
      { ...response, accessToken: 'new-access', refreshToken: 'new-refresh' },
      startedAt,
    );
    const current = store.getRevision();
    expect(store.establishIfCurrent(old, null, startedAt)).toBe(false);
    expect(store.clearIfCurrent(old)).toBe(false);
    expect(store.getRevision()).toBe(current);
    expect(store.hasSession()).toBe(true);
    expect(store.accessToken()).toBe('new-access');
    expect(store.getRefreshToken()).toBe('new-refresh');
  });

  it('does not overwrite state changed while a conditional response is validated', () => {
    const revision = store.getRevision();
    const reentrantResponse = {
      ...response,
      get accessToken(): string {
        store.clear();
        return 'old-access';
      },
    };
    expect(store.establishIfCurrent(revision, reentrantResponse, startedAt)).toBe(false);
    expect(store.hasSession()).toBe(false);
    expect(store.isCurrentRevision(revision)).toBe(false);
  });

  it.each([NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1])(
    'does not report a token usable at invalid time %s',
    (now) => {
      store.establish(response, startedAt);
      expect(store.isAccessTokenUsable(now)).toBe(false);
    },
  );

  it('tracks a local identity across renewal, replacement and repeated clears', () => {
    expect(store.getIdentity()).toBeNull();
    const emptyRevision = store.getRevision();
    expect(store.renewIfCurrent(emptyRevision, response, startedAt)).toBe(false);
    store.establish(response, startedAt);
    const first = store.getIdentity();
    if (first === null) throw new Error('Expected identity');
    const revision = store.getRevision();
    expect(store.isCurrentIdentity(first)).toBe(true);
    expect(store.renewIfCurrent(revision, response, startedAt)).toBe(true);
    expect(store.getIdentity()).toBe(first);
    expect(store.getRevision()).not.toBe(revision);
    expect(store.renewIfCurrent(revision, null, startedAt)).toBe(false);
    expect(store.getIdentity()).toBe(first);
    store.establish(response, startedAt);
    const second = store.getIdentity();
    expect(second).not.toBe(first);
    expect(store.isCurrentIdentity(first)).toBe(false);
    store.clear();
    expect(store.getIdentity()).toBeNull();
    const clearedRevision = store.getRevision();
    store.clear();
    expect(store.getRevision()).not.toBe(clearedRevision);
    store.establish(response, startedAt);
    expect(store.getIdentity()).not.toBe(first);
    expect(store.getIdentity()).not.toBe(second);
    expect(store.isCurrentIdentity(first)).toBe(false);
  });

  it('preserves identity, revision and tokens when renewal validation fails', () => {
    store.establish(response, startedAt);
    const identity = store.getIdentity();
    const revision = store.getRevision();
    expect(() => store.renewIfCurrent(revision, null, startedAt)).toThrow(
      'Invalid authentication response',
    );
    expect(store.getIdentity()).toBe(identity);
    expect(store.getRevision()).toBe(revision);
    expect(store.accessToken()).toBe(response.accessToken);
    expect(store.getRefreshToken()).toBe(response.refreshToken);
  });

  it.each(['establish', 'conditional', 'renew'] as const)(
    'does not overwrite a new lifecycle created during %s validation',
    (method) => {
      store.establish(response, startedAt);
      const revision = store.getRevision();
      let newIdentity: symbol | null = null;
      const reentrant = {
        ...response,
        get accessToken(): string {
          store.establish({ ...response, accessToken: 'new-access' }, startedAt);
          newIdentity = store.getIdentity();
          return 'old-access';
        },
      };
      if (method === 'establish') store.establish(reentrant, startedAt);
      else if (method === 'conditional') {
        expect(store.establishIfCurrent(revision, reentrant, startedAt)).toBe(false);
      } else expect(store.renewIfCurrent(revision, reentrant, startedAt)).toBe(false);
      expect(store.getIdentity()).toBe(newIdentity);
      expect(store.getIdentity()).not.toBeNull();
      expect(store.getRevision()).not.toBe(revision);
      expect(store.accessToken()).toBe('new-access');
    },
  );
});
