import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { throwError } from 'rxjs';

import { REQUIRES_AUTH } from '../http/auth-http-context';
import { HttpAuthenticationError } from '../http/http-authentication-error';
import { isTrustedApiUrl } from '../http/trusted-api-policy';
import { SessionStore } from '../services/session.store';

export { HttpAuthenticationError } from '../http/http-authentication-error';
export type { HttpAuthenticationErrorCode } from '../http/http-authentication-error';

export const accessTokenInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.context.get(REQUIRES_AUTH)) return next(request);

  if (!isTrustedApiUrl(request.urlWithParams)) {
    return throwError(() => new HttpAuthenticationError('untrusted-api-url'));
  }
  if (request.headers.has('Authorization')) {
    return throwError(() => new HttpAuthenticationError('authorization-header-conflict'));
  }

  const session = inject(SessionStore);
  const accessToken = session.accessToken();
  if (accessToken === null) return throwError(() => new HttpAuthenticationError('no-session'));
  if (!session.isAccessTokenUsable(Date.now())) {
    return throwError(() => new HttpAuthenticationError('access-token-unusable'));
  }

  return next(request.clone({ setHeaders: { Authorization: `Bearer ${accessToken}` } }));
};
