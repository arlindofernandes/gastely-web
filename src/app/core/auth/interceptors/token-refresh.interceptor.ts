import { HttpErrorResponse, HttpEvent, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, defer, Observable, switchMap, throwError } from 'rxjs';

import { REQUIRES_AUTH } from '../http/auth-http-context';
import { HttpAuthenticationError } from '../http/http-authentication-error';
import { isTrustedApiUrl } from '../http/trusted-api-policy';
import { AuthService } from '../services/auth.service';
import { SessionStore } from '../services/session.store';

export const tokenRefreshInterceptor: HttpInterceptorFn = (request, next) => {
  if (!request.context.get(REQUIRES_AUTH)) return next(request);
  if (!isTrustedApiUrl(request.urlWithParams)) {
    return throwError(() => new HttpAuthenticationError('untrusted-api-url'));
  }
  if (request.headers.has('Authorization')) {
    return throwError(() => new HttpAuthenticationError('authorization-header-conflict'));
  }

  const session = inject(SessionStore);
  const auth = inject(AuthService);
  return defer(() => {
    const identity = session.getIdentity();
    if (identity === null) return throwError(() => new HttpAuthenticationError('no-session'));
    if (!session.accessToken()) return throwError(() => new HttpAuthenticationError('no-session'));

    const validate = (): HttpAuthenticationError | null => {
      if (!session.isCurrentIdentity(identity)) {
        return new HttpAuthenticationError('stale-session');
      }
      if (session.accessToken() === null) {
        return new HttpAuthenticationError('no-session');
      }
      if (!session.isAccessTokenUsable(Date.now())) {
        return new HttpAuthenticationError('access-token-unusable');
      }
      return null;
    };

    const waitForActiveRefresh = (
      send: () => Observable<HttpEvent<unknown>>,
    ): Observable<HttpEvent<unknown>> => {
      if (!session.isCurrentIdentity(identity)) {
        return throwError(() => new HttpAuthenticationError('stale-session'));
      }
      if (!auth.isRefreshing()) return send();
      return auth.refresh().pipe(
        switchMap(() => {
          if (!session.isCurrentIdentity(identity)) {
            return throwError(() => new HttpAuthenticationError('stale-session'));
          }
          if (auth.isRefreshing()) {
            return throwError(() => new HttpAuthenticationError('refresh-in-progress'));
          }
          return send();
        }),
      );
    };

    const replay = (): Observable<HttpEvent<unknown>> => {
      const error = validate();
      return error ? throwError(() => error) : next(request);
    };

    const forward = (): Observable<HttpEvent<unknown>> => {
      const validationError = validate();
      if (validationError) return throwError(() => validationError);
      const revision = session.getRevision();
      return next(request).pipe(
        catchError((error: unknown) => {
          if (
            !(error instanceof HttpErrorResponse) ||
            error.status !== 401 ||
            (request.method !== 'GET' && request.method !== 'HEAD') ||
            !session.isCurrentIdentity(identity)
          ) {
            return throwError(() => error);
          }

          if (
            !auth.isRefreshing() &&
            !session.isCurrentRevision(revision) &&
            session.isAccessTokenUsable(Date.now())
          ) {
            return waitForActiveRefresh(replay);
          }
          return auth.refresh().pipe(switchMap(() => waitForActiveRefresh(replay)));
        }),
      );
    };

    if (!auth.isRefreshing() && session.isAccessTokenUsable(Date.now())) {
      return waitForActiveRefresh(forward);
    }
    if (!session.isCurrentIdentity(identity)) {
      return throwError(() => new HttpAuthenticationError('stale-session'));
    }
    return auth.refresh().pipe(switchMap(() => waitForActiveRefresh(forward)));
  });
};
