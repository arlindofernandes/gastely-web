import { computed, inject, Injectable, signal } from '@angular/core';
import {
  catchError,
  defer,
  finalize,
  map,
  Observable,
  ReplaySubject,
  share,
  tap,
  throwError,
  timeout,
} from 'rxjs';

import { RuntimeConfigService } from '../../config/runtime-config.service';
import { LoginCredentials } from '../models/login-credentials';
import { AuthApiService } from './auth-api.service';
import { SessionRevision, SessionStore } from './session.store';

export type LoginErrorCode = 'session-exists' | 'login-in-progress' | 'stale-login';

export class LoginError extends Error {
  constructor(readonly code: LoginErrorCode) {
    super(`Login failed: ${code}`);
    this.name = 'LoginError';
  }
}

export class RefreshError extends Error {
  constructor(readonly code: 'no-session' | 'stale-refresh') {
    super(`Refresh failed: ${code}`);
    this.name = 'RefreshError';
  }
}

interface RefreshOperation {
  readonly revision: SessionRevision;
  readonly result: Observable<void>;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(AuthApiService);
  private readonly session = inject(SessionStore);
  private readonly config = inject(RuntimeConfigService);
  private readonly loggingIn = signal(false);
  private activeLogin: symbol | null = null;
  private readonly activeRefresh = signal<RefreshOperation | null>(null);

  readonly hasSession = this.session.hasSession;
  readonly isLoggingIn = this.loggingIn.asReadonly();
  /** True only while a refresh is active for the current session revision. */
  readonly isRefreshing = computed(() => {
    const operation = this.activeRefresh();
    return operation !== null && this.session.isCurrentRevision(operation.revision);
  });

  refresh(): Observable<void> {
    let boundOperation: Observable<void> | undefined;
    return defer(() => (boundOperation ??= this.getRefreshOperation()));
  }

  private getRefreshOperation(): Observable<void> {
    if (!this.session.hasSession() || this.session.getRefreshToken() === null) {
      return throwError(() => new RefreshError('no-session'));
    }

    const revision = this.session.getRevision();
    const current = this.activeRefresh();
    if (current?.revision === revision) return current.result;

    const release = () => {
      if (this.activeRefresh() === operation) this.activeRefresh.set(null);
    };
    const result = defer(() => {
      if (!this.session.isCurrentRevision(revision)) throw new RefreshError('stale-refresh');
      const refreshToken = this.session.getRefreshToken();
      if (refreshToken === null) throw new RefreshError('stale-refresh');
      const requestStartedAt = Date.now();
      return this.api.refresh({ refreshToken }).pipe(
        timeout(15_000),
        map((response) => {
          if (!this.session.establishIfCurrent(revision, response, requestStartedAt)) {
            throw new RefreshError('stale-refresh');
          }
        }),
      );
    }).pipe(
      catchError((error: unknown) => {
        this.session.clearIfCurrent(revision);
        return throwError(() => error);
      }),
      tap({ next: release, error: release, complete: release }),
      finalize(release),
      share({
        connector: () => new ReplaySubject<void>(1),
        resetOnError: false,
        resetOnComplete: false,
        resetOnRefCountZero: false,
      }),
    );
    const operation: RefreshOperation = { revision, result };
    this.activeRefresh.set(operation);
    return result;
  }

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
