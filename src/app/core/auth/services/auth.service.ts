import { computed, inject, Injectable, signal } from '@angular/core';
import {
  catchError,
  defer,
  finalize,
  map,
  Observable,
  of,
  ReplaySubject,
  share,
  Subject,
  switchMap,
  tap,
  throwError,
  throwIfEmpty,
  timeout,
} from 'rxjs';

import { RuntimeConfigService } from '../../config/runtime-config.service';
import { LoginCredentials } from '../models/login-credentials';
import { LogoutResult } from '../models/logout-result';
import { Session } from '../models/session.models';
import { AuthApiService } from './auth-api.service';
import { createSession } from './session.factory';
import { SessionRevision, SessionStore } from './session.store';

export type LoginErrorCode =
  'session-exists' | 'login-in-progress' | 'stale-login' | 'logout-in-progress';

export class LoginError extends Error {
  constructor(readonly code: LoginErrorCode) {
    super(`Login failed: ${code}`);
    this.name = 'LoginError';
  }
}

export class RefreshError extends Error {
  constructor(readonly code: 'no-session' | 'stale-refresh' | 'logout-in-progress') {
    super(`Refresh failed: ${code}`);
    this.name = 'RefreshError';
  }
}

export class LogoutError extends Error {
  constructor(readonly code: 'login-in-progress') {
    super(`Logout could not confirm server revocation: ${code}`);
    this.name = 'LogoutError';
  }
}

interface RefreshOperation {
  readonly revision: SessionRevision;
  readonly result: Observable<void>;
  logoutHandoff: Subject<Session> | null;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(AuthApiService);
  private readonly session = inject(SessionStore);
  private readonly config = inject(RuntimeConfigService);
  private readonly loggingIn = signal(false);
  private activeLogin: symbol | null = null;
  private readonly activeRefresh = signal<RefreshOperation | null>(null);
  private readonly activeLogout = signal<Observable<LogoutResult> | null>(null);

  readonly hasSession = this.session.hasSession;
  readonly isLoggingIn = this.loggingIn.asReadonly();
  readonly isLoggingOut = computed(() => this.activeLogout() !== null);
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
    if (this.activeLogout() !== null)
      return throwError(() => new RefreshError('logout-in-progress'));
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
        throwIfEmpty(() => new Error('Refresh completed without a response')),
        map((response) => {
          if (operation.logoutHandoff !== null) {
            const session = createSession(response, requestStartedAt);
            const handoff = operation.logoutHandoff;
            operation.logoutHandoff = null;
            handoff.next(session);
            handoff.complete();
            throw new RefreshError('stale-refresh');
          }
          if (!this.session.establishIfCurrent(revision, response, requestStartedAt)) {
            throw new RefreshError('stale-refresh');
          }
        }),
      );
    }).pipe(
      catchError((error: unknown) => {
        const handoff = operation.logoutHandoff;
        operation.logoutHandoff = null;
        handoff?.error(error);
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
    const operation: RefreshOperation = { revision, result, logoutHandoff: null };
    this.activeRefresh.set(operation);
    return result;
  }

  logout(): Observable<LogoutResult> {
    let boundOperation: Observable<LogoutResult> | undefined;
    return defer(() => (boundOperation ??= this.getLogoutOperation()));
  }

  private getLogoutOperation(): Observable<LogoutResult> {
    const current = this.activeLogout();
    if (current !== null) return current;

    const release = () => {
      if (this.activeLogout() === result) this.activeLogout.set(null);
    };
    const result = defer(() => {
      const revision = this.session.getRevision();
      const refresh = this.activeRefresh();
      const pendingRefresh = refresh?.revision === revision ? refresh : null;
      const loginPending = this.activeLogin !== null;
      let accessToken = this.session.accessToken();
      let refreshToken = this.session.getRefreshToken();
      const handoff = pendingRefresh ? new Subject<Session>() : null;
      if (pendingRefresh && handoff) pendingRefresh.logoutHandoff = handoff;
      this.session.clear();

      if (handoff) {
        accessToken = null;
        refreshToken = null;
        return handoff.pipe(
          switchMap((session) => this.revoke(session.accessToken, session.refreshToken)),
          catchError((cause: unknown) =>
            of<LogoutResult>({ serverRevocation: 'unconfirmed', cause }),
          ),
        );
      }
      if (accessToken !== null && refreshToken !== null) {
        const revocation = this.revoke(accessToken, refreshToken);
        accessToken = null;
        refreshToken = null;
        return revocation;
      }
      return of<LogoutResult>(
        loginPending
          ? { serverRevocation: 'unconfirmed', cause: new LogoutError('login-in-progress') }
          : { serverRevocation: 'not-attempted' },
      );
    }).pipe(
      tap({ next: release, error: release, complete: release }),
      finalize(release),
      share({
        connector: () => new ReplaySubject<LogoutResult>(1),
        resetOnError: false,
        resetOnComplete: false,
        resetOnRefCountZero: false,
      }),
    );
    this.activeLogout.set(result);
    return result;
  }

  private revoke(accessToken: string, refreshToken: string): Observable<LogoutResult> {
    return defer(() => this.api.logout(accessToken, { refreshToken })).pipe(
      timeout(15_000),
      throwIfEmpty(() => new Error('Logout completed without a response')),
      map((): LogoutResult => ({ serverRevocation: 'confirmed' })),
      catchError((cause: unknown) => of<LogoutResult>({ serverRevocation: 'unconfirmed', cause })),
    );
  }

  login(credentials: LoginCredentials): Observable<void> {
    return defer(() => {
      if (this.activeLogout() !== null) throw new LoginError('logout-in-progress');
      if (this.session.hasSession()) throw new LoginError('session-exists');
      if (this.activeLogin !== null) throw new LoginError('login-in-progress');

      const operation = Symbol();
      this.activeLogin = operation;
      this.loggingIn.set(true);
      const release = () => {
        if (this.activeLogin === operation) {
          this.activeLogin = null;
          this.loggingIn.set(false);
        }
      };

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
        tap({ error: release, complete: release }),
        finalize(release),
      );
    });
  }
}
