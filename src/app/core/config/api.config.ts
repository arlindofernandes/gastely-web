export interface ApiConfiguration {
  readonly authServiceBaseUrl: string;
  readonly cardServiceBaseUrl: string;
}

/**
 * Browser-facing API prefixes. During local development, `proxy.conf.json`
 * forwards them to the corresponding backend services.
 */
export const apiConfiguration = {
  authServiceBaseUrl: '/api/auth-service',
  cardServiceBaseUrl: '/api/card-service',
} as const satisfies ApiConfiguration;
