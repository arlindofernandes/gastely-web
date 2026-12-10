import { Session } from '../models/session.models';

/** Builds a session using the time immediately before the authentication request. */
export function createSession(response: unknown, requestStartedAt: number): Session {
  if (response === null || typeof response !== 'object' || Array.isArray(response)) {
    throw new Error('Invalid authentication response');
  }

  const { accessToken, refreshToken, tokenType, expiresIn } = response as Record<string, unknown>;
  if (
    typeof accessToken !== 'string' ||
    accessToken.trim().length === 0 ||
    typeof refreshToken !== 'string' ||
    refreshToken.trim().length === 0 ||
    tokenType !== 'Bearer' ||
    typeof expiresIn !== 'number' ||
    !Number.isSafeInteger(expiresIn) ||
    expiresIn < 0 ||
    !Number.isSafeInteger(requestStartedAt) ||
    requestStartedAt < 0
  ) {
    throw new Error('Invalid authentication response');
  }

  const durationMilliseconds = expiresIn * 1000;
  const accessTokenExpiresAt = requestStartedAt + durationMilliseconds;
  if (!Number.isSafeInteger(durationMilliseconds) || !Number.isSafeInteger(accessTokenExpiresAt)) {
    throw new Error('Invalid authentication response');
  }

  return Object.freeze({ accessToken, refreshToken, accessTokenExpiresAt });
}
