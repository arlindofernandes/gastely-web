import { inject, Injectable, signal } from '@angular/core';
import { defer, finalize, map, Observable, timeout } from 'rxjs';

import { RuntimeConfigService } from '../../config/runtime-config.service';
import { LoginCredentials } from '../models/login-credentials';
import { AuthApiService } from './auth-api.service';
import { SessionStore } from './session.store';

export type LoginErrorCode = 'session-exists' | 'login-in-progress' | 'stale-login';

export class LoginError extends Error {
  constructor(readonly code: LoginErrorCode) {
    super(`Login failed: ${code}`);
    this.name = 'LoginError';
  }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(AuthApiService);
  private readonly session = inject(SessionStore);
  private readonly config = inject(RuntimeConfigService);
  private readonly loggingIn = signal(false);
  private activeLogin: symbol | null = null;

  readonly hasSession = this.session.hasSession;
  readonly isLoggingIn = this.loggingIn.asReadonly();

  login(credentials: LoginCredentials): Observable<void> {
    return defer(() => {
      if (this.session.hasSession()) throw new LoginError('session-exists');
      if (this.activeLogin !== null) throw new LoginError('login-in-progress');

      const operation = Symbol();
      this.activeLogin = operation;
      this.loggingIn.set(true);

      return defer(() => {
        const revision = this.session.getRevision();
        const request = {
          tenantSlug: this.config.value.tenantSlug,
          email: credentials.email,
          password: credentials.password,
        };
        const requestStartedAt = Date.now();
        return this.api.login(request).pipe(
          timeout(15_000),
          map((response) => {
            if (!this.session.establishIfCurrent(revision, response, requestStartedAt)) {
              throw new LoginError('stale-login');
            }
          }),
        );
      }).pipe(
        finalize(() => {
          if (this.activeLogin === operation) {
            this.activeLogin = null;
            this.loggingIn.set(false);
          }
        }),
      );
    });
  }
}
