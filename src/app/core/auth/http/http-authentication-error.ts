export type HttpAuthenticationErrorCode =
  | 'untrusted-api-url'
  | 'authorization-header-conflict'
  | 'no-session'
  | 'access-token-unusable'
  | 'refresh-in-progress'
  | 'stale-session';

export class HttpAuthenticationError extends Error {
  constructor(readonly code: HttpAuthenticationErrorCode) {
    super(`HTTP authentication failed: ${code}`);
    this.name = 'HttpAuthenticationError';
  }
}
