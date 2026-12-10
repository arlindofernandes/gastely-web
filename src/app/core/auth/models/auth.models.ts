export interface LoginRequest {
  readonly tenantSlug: string;
  readonly email: string;
  readonly password: string;
}

export interface RefreshRequest {
  readonly refreshToken: string;
}

export interface AuthResponse {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly tokenType: 'Bearer';
  /** Configured access token lifetime in seconds. */
  readonly expiresIn: number;
}
