export interface Session {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Estimated expiration time in milliseconds since the Unix epoch. */
  readonly accessTokenExpiresAt: number;
}
