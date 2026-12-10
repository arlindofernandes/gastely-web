export type LogoutResult =
  | { readonly serverRevocation: 'confirmed' }
  | { readonly serverRevocation: 'not-attempted' }
  | { readonly serverRevocation: 'unconfirmed'; readonly cause: unknown };
