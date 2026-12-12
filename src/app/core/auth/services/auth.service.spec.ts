import { HttpErrorResponse, HttpHeaders, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { EMPTY, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiConfiguration } from '../../config/api.config';
import { RuntimeConfigService } from '../../config/runtime-config.service';
import { AuthResponse } from '../models/auth.models';
import { LogoutResult } from '../models/logout-result';
import { AuthApiService } from './auth-api.service';
import { AuthService, LoginError, RefreshError } from './auth.service';
import { SessionStore } from './session.store';

describe('AuthService login', () => {
  let service: AuthService;
  let store: SessionStore;
  let http: HttpTestingController;
  const credentials = { email: 'test@example.com', password: ' test password ' };
  const response: AuthResponse = {
    accessToken: 'synthetic-access',
    refreshToken: 'synthetic-refresh',
    tokenType: 'Bearer',
    expiresIn: 60,
  };
  const loginUrl = `${apiConfiguration.authServiceBaseUrl}/auth/login`;
  const startedAt = 1_700_000_000_000;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RuntimeConfigService, useValue: { value: { tenantSlug: 'configured-tenant' } } },
      ],
    });
    service = TestBed.inject(AuthService);
    store = TestBed.inject(SessionStore);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('starts without a session or active login and reflects the store', () => {
    expect(service.hasSession()).toBe(false);
    expect(service.isLoggingIn()).toBe(false);
    store.establish(response, startedAt);
    expect(service.hasSession()).toBe(true);
    store.clear();
    expect(service.hasSession()).toBe(false);
  });

  it('does nothing until subscribed, then sends configured credentials and returns no tokens', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    const operation = service.login(credentials);
    http.expectNone(loginUrl);
    expect(clock).not.toHaveBeenCalled();
    expect(service.isLoggingIn()).toBe(false);
    let result: unknown = 'not emitted';
    operation.subscribe((value) => (result = value));
    expect(clock).toHaveBeenCalled();
    expect(service.isLoggingIn()).toBe(true);
    const request = http.expectOne(loginUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ tenantSlug: 'configured-tenant', ...credentials });
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush(response);
    expect(result).toBeUndefined();
    expect(service.hasSession()).toBe(true);
    expect(store.accessToken()).toBe(response.accessToken);
    expect(store.isAccessTokenUsable(startedAt + 59_999)).toBe(true);
    expect(store.isAccessTokenUsable(startedAt + 60_000)).toBe(false);
    expect(service.isLoggingIn()).toBe(false);
  });

  it('rejects an existing session without HTTP', () => {
    store.establish(response, startedAt);
    let error: unknown;
    service.login(credentials).subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toMatchObject({ name: 'LoginError', code: 'session-exists' });
    expect(service.isLoggingIn()).toBe(false);
    http.expectNone(loginUrl);
  });

  it('rejects a concurrent subscription without affecting the first attempt', () => {
    const operation = service.login(credentials);
    const first = operation.subscribe();
    const request = http.expectOne(loginUrl);
    let error: unknown;
    operation.subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toMatchObject({ code: 'login-in-progress' });
    expect(service.isLoggingIn()).toBe(true);
    http.expectNone(loginUrl);
    request.flush(response);
    expect(first.closed).toBe(true);
    expect(service.hasSession()).toBe(true);
    expect(service.isLoggingIn()).toBe(false);
    let laterError: unknown;
    operation.subscribe({ error: (value: unknown) => (laterError = value) });
    expect(laterError).toMatchObject({ code: 'session-exists' });
  });

  it.each(['clear', 'replace'] as const)('rejects stale success after store %s', (action) => {
    let error: unknown;
    let emitted = false;
    service
      .login(credentials)
      .subscribe({ next: () => (emitted = true), error: (value: unknown) => (error = value) });
    const request = http.expectOne(loginUrl);
    if (action === 'clear') store.clear();
    else store.establish({ ...response, accessToken: 'new-access' }, startedAt);
    request.flush(response);
    expect(error).toBeInstanceOf(LoginError);
    expect(error).toMatchObject({ code: 'stale-login' });
    expect(emitted).toBe(false);
    expect(store.accessToken()).toBe(action === 'clear' ? null : 'new-access');
    expect(service.isLoggingIn()).toBe(false);
  });

  it.each([400, 401, 429, 500, 503])('propagates HTTP %i and headers unchanged', (status) => {
    let error: HttpErrorResponse | undefined;
    service.login(credentials).subscribe({ error: (value: HttpErrorResponse) => (error = value) });
    const body = { type: '/problems/test', status, code: 'test-error', detail: 'Synthetic' };
    const headers = new HttpHeaders({
      'Retry-After': '60',
      'X-Request-Id': 'test-id',
      'WWW-Authenticate': 'Bearer',
    });
    http.expectOne(loginUrl).flush(body, { status, statusText: 'Error', headers });
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(error?.status).toBe(status);
    expect(error?.error).toEqual(body);
    expect(error?.headers.get('Retry-After')).toBe('60');
    expect(error?.headers.get('X-Request-Id')).toBe('test-id');
    expect(error?.headers.get('WWW-Authenticate')).toBe('Bearer');
    expect(service.isLoggingIn()).toBe(false);
  });

  it('allows a new login in an error callback without the old finalizer releasing it', () => {
    let retryError: unknown;
    service.login(credentials).subscribe({
      error: () => {
        expect(service.isLoggingIn()).toBe(false);
        service.login(credentials).subscribe({ error: (error: unknown) => (retryError = error) });
      },
    });
    http.expectOne(loginUrl).flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(retryError).toBeUndefined();
    expect(service.isLoggingIn()).toBe(true);
    const retry = http.expectOne(loginUrl);
    let concurrentError: unknown;
    service.login(credentials).subscribe({ error: (error: unknown) => (concurrentError = error) });
    expect(concurrentError).toMatchObject({ code: 'login-in-progress' });
    retry.flush(response);
    expect(service.isLoggingIn()).toBe(false);
    expect(service.hasSession()).toBe(true);
  });

  it('propagates a network error and permits a later attempt', () => {
    let error: HttpErrorResponse | undefined;
    service.login(credentials).subscribe({ error: (value: HttpErrorResponse) => (error = value) });
    http.expectOne(loginUrl).error(new ProgressEvent('error'));
    expect(error?.status).toBe(0);
    expect(service.isLoggingIn()).toBe(false);
    service.login(credentials).subscribe();
    http.expectOne(loginUrl).flush(response);
    expect(service.hasSession()).toBe(true);
  });

  it('times out after 15 seconds and permits a new attempt', async () => {
    vi.useFakeTimers();
    let error: unknown;
    service.login(credentials).subscribe({ error: (value: unknown) => (error = value) });
    const request = http.expectOne(loginUrl);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(error).toMatchObject({ name: 'TimeoutError' });
    expect(request.cancelled).toBe(true);
    expect(service.isLoggingIn()).toBe(false);
    service.login(credentials).subscribe();
    http.expectOne(loginUrl).flush(response);
    expect(service.hasSession()).toBe(true);
  });

  it('propagates invalid successful responses without establishing a session', () => {
    let error: unknown;
    service.login(credentials).subscribe({ error: (value: unknown) => (error = value) });
    http.expectOne(loginUrl).flush({ accessToken: '' });
    expect(error).toMatchObject({ message: 'Invalid authentication response' });
    expect(service.hasSession()).toBe(false);
    expect(service.isLoggingIn()).toBe(false);
  });

  it('cancels the HTTP request and permits a fresh subscription with a new timestamp', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    const operation = service.login(credentials);
    const subscription = operation.subscribe();
    const request = http.expectOne(loginUrl);
    subscription.unsubscribe();
    expect(request.cancelled).toBe(true);
    expect(service.isLoggingIn()).toBe(false);
    clock.mockReturnValue(startedAt + 10_000);
    operation.subscribe();
    http.expectOne(loginUrl).flush(response);
    expect(store.isAccessTokenUsable(startedAt + 65_000)).toBe(true);
  });

  it('does not clear a later session when an old request fails', () => {
    let error: unknown;
    service.login(credentials).subscribe({ error: (value: unknown) => (error = value) });
    const request = http.expectOne(loginUrl);
    store.establish({ ...response, accessToken: 'new-access' }, startedAt);
    request.flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(store.accessToken()).toBe('new-access');
    expect(service.isLoggingIn()).toBe(false);
  });

  it('ignores a late value from a cancelled observable', () => {
    const source = new Subject<AuthResponse>();
    vi.spyOn(TestBed.inject(AuthApiService), 'login').mockReturnValue(source);
    const subscription = service.login(credentials).subscribe();
    subscription.unsubscribe();
    source.next(response);
    expect(service.hasSession()).toBe(false);
    expect(service.isLoggingIn()).toBe(false);
  });

  it('releases the operation if runtime configuration is unavailable', () => {
    vi.spyOn(TestBed.inject(RuntimeConfigService), 'value', 'get').mockImplementation(() => {
      throw new Error('Configuration unavailable');
    });
    let error: unknown;
    service.login(credentials).subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toMatchObject({ message: 'Configuration unavailable' });
    expect(service.isLoggingIn()).toBe(false);
    http.expectNone(loginUrl);
  });
});

describe('AuthService coordinated logout', () => {
  let service: AuthService;
  let store: SessionStore;
  let http: HttpTestingController;
  const time = 1_700_000_000_000;
  const credentials = { email: 'test@example.com', password: 'test-password' };
  const initial: AuthResponse = {
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    tokenType: 'Bearer',
    expiresIn: 0,
  };
  const rotated: AuthResponse = {
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    tokenType: 'Bearer',
    expiresIn: 60,
  };
  const logoutUrl = `${apiConfiguration.authServiceBaseUrl}/auth/logout`;
  const refreshUrl = `${apiConfiguration.authServiceBaseUrl}/auth/refresh`;
  const loginUrl = `${apiConfiguration.authServiceBaseUrl}/auth/login`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RuntimeConfigService, useValue: { value: { tenantSlug: 'test' } } },
      ],
    });
    service = TestBed.inject(AuthService);
    store = TestBed.inject(SessionStore);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('is lazy, closes locally immediately and revokes even an expired access token', () => {
    store.establish(initial, time);
    const revision = store.getRevision();
    const operation = service.logout();
    expect(store.isCurrentRevision(revision)).toBe(true);
    expect(service.hasSession()).toBe(true);
    expect(service.isLoggingOut()).toBe(false);
    http.expectNone(logoutUrl);
    let result: LogoutResult | undefined;
    operation.subscribe((value) => (result = value));
    expect(service.hasSession()).toBe(false);
    expect(store.isCurrentRevision(revision)).toBe(false);
    expect(service.isLoggingOut()).toBe(true);
    const request = http.expectOne(logoutUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Authorization')).toBe('Bearer old-access');
    expect(request.request.body).toEqual({ refreshToken: 'old-refresh' });
    http.expectNone(refreshUrl);
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(result).toEqual({ serverRevocation: 'confirmed' });
    expect(service.isLoggingOut()).toBe(false);
  });

  it('returns not-attempted without a session and replays without repeating cleanup', () => {
    const operation = service.logout();
    const results: LogoutResult[] = [];
    operation.subscribe((value) => results.push(value));
    const revision = store.getRevision();
    operation.subscribe((value) => results.push(value));
    expect(results).toEqual([
      { serverRevocation: 'not-attempted' },
      { serverRevocation: 'not-attempted' },
    ]);
    expect(store.getRevision()).toBe(revision);
    http.expectNone(logoutUrl);
  });

  it('shares logout, continues after all subscribers cancel and replays its terminal result', () => {
    store.establish(initial, time);
    const operation = service.logout();
    const first = operation.subscribe();
    const second = service.logout().subscribe();
    const request = http.expectOne(logoutUrl);
    first.unsubscribe();
    expect(request.cancelled).toBe(false);
    second.unsubscribe();
    expect(request.cancelled).toBe(false);
    expect(service.isLoggingOut()).toBe(true);
    request.flush(null, { status: 204, statusText: 'No Content' });
    let replay: LogoutResult | undefined;
    operation.subscribe((value) => (replay = value));
    expect(replay).toEqual({ serverRevocation: 'confirmed' });
    expect(service.isLoggingOut()).toBe(false);
    http.expectNone(logoutUrl);
    let next: LogoutResult | undefined;
    service.logout().subscribe((value) => (next = value));
    expect(next).toEqual({ serverRevocation: 'not-attempted' });
  });

  it.each([400, 401, 403, 429, 500, 503])(
    'returns unconfirmed with original HTTP %i cause',
    (status) => {
      store.establish(initial, time);
      let result: LogoutResult | undefined;
      service.logout().subscribe((value) => (result = value));
      const request = http.expectOne(logoutUrl);
      request.flush(
        { code: 'synthetic-error' },
        { status, statusText: 'Error', headers: new HttpHeaders({ 'X-Request-Id': 'test-id' }) },
      );
      expect(result?.serverRevocation).toBe('unconfirmed');
      if (result?.serverRevocation !== 'unconfirmed') throw new Error('Expected unconfirmed');
      expect(result.cause).toBeInstanceOf(HttpErrorResponse);
      expect((result.cause as HttpErrorResponse).status).toBe(status);
      expect((result.cause as HttpErrorResponse).error).toEqual({ code: 'synthetic-error' });
      expect((result.cause as HttpErrorResponse).headers.get('X-Request-Id')).toBe('test-id');
      expect(service.hasSession()).toBe(false);
      expect(service.isLoggingOut()).toBe(false);
      http.expectNone(logoutUrl);
    },
  );

  it('returns unconfirmed on network failure without restoring the session', () => {
    store.establish(initial, time);
    let result: LogoutResult | undefined;
    service.logout().subscribe((value) => (result = value));
    http.expectOne(logoutUrl).error(new ProgressEvent('error'));
    expect(result?.serverRevocation).toBe('unconfirmed');
    if (result?.serverRevocation !== 'unconfirmed') throw new Error('Expected unconfirmed');
    expect(result.cause).toBeInstanceOf(HttpErrorResponse);
    expect(service.hasSession()).toBe(false);
  });

  it('times out remote revocation without retries', async () => {
    vi.useFakeTimers();
    store.establish(initial, time);
    let result: LogoutResult | undefined;
    service.logout().subscribe((value) => (result = value));
    const request = http.expectOne(logoutUrl);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(request.cancelled).toBe(true);
    expect(result).toMatchObject({
      serverRevocation: 'unconfirmed',
      cause: { name: 'TimeoutError' },
    });
    expect(service.isLoggingOut()).toBe(false);
    http.expectNone(logoutUrl);
  });

  it.each([60, 0])(
    'waits for refresh and revokes only the rotated pair with expiresIn %i',
    (expiresIn) => {
      store.establish(initial, time);
      let refreshError: unknown;
      let refreshSuccess = false;
      service.refresh().subscribe({
        next: () => (refreshSuccess = true),
        error: (error: unknown) => (refreshError = error),
      });
      const refresh = http.expectOne(refreshUrl);
      let result: LogoutResult | undefined;
      service.logout().subscribe((value) => (result = value));
      expect(service.hasSession()).toBe(false);
      expect(service.isRefreshing()).toBe(false);
      expect(service.isLoggingOut()).toBe(true);
      expect(refresh.cancelled).toBe(false);
      http.expectNone(logoutUrl);
      refresh.flush({ ...rotated, expiresIn });
      expect(refreshSuccess).toBe(false);
      expect(refreshError).toMatchObject({ code: 'stale-refresh' });
      expect(service.hasSession()).toBe(false);
      const logout = http.expectOne(logoutUrl);
      expect(logout.request.headers.get('Authorization')).toBe('Bearer new-access');
      expect(logout.request.body).toEqual({ refreshToken: 'new-refresh' });
      logout.flush(null, { status: 204, statusText: 'No Content' });
      expect(result).toEqual({ serverRevocation: 'confirmed' });
    },
  );

  it('replays only public terminal results after coordinating a rotated token pair', () => {
    store.establish(initial, time);
    const refreshOperation = service.refresh();
    const logoutOperation = service.logout();
    let refreshFailure: unknown;
    refreshOperation.subscribe({ error: (error: unknown) => (refreshFailure = error) });
    const refresh = http.expectOne(refreshUrl);
    let logoutResult: LogoutResult | undefined;
    logoutOperation.subscribe((value) => (logoutResult = value));
    refresh.flush(rotated);
    http.expectOne(logoutUrl).flush(null, { status: 204, statusText: 'No Content' });
    let replayRefresh: unknown;
    let replayLogout: LogoutResult | undefined;
    refreshOperation.subscribe({ error: (error: unknown) => (replayRefresh = error) });
    logoutOperation.subscribe((value) => (replayLogout = value));
    expect(replayRefresh).toBe(refreshFailure);
    expect(replayRefresh).toMatchObject({ code: 'stale-refresh' });
    expect(replayLogout).toEqual({ serverRevocation: 'confirmed' });
    expect(replayLogout).toEqual(logoutResult);
    expect(JSON.stringify(replayLogout)).not.toContain('access');
    expect(JSON.stringify(replayLogout)).not.toContain('refresh');
    http.expectNone(refreshUrl);
    http.expectNone(logoutUrl);
  });

  it.each(['invalid', 'http', 'network'] as const)(
    'returns original refresh failure when logout is waiting: %s',
    (kind) => {
      store.establish(initial, time);
      let refreshError: unknown;
      service.refresh().subscribe({ error: (error: unknown) => (refreshError = error) });
      const request = http.expectOne(refreshUrl);
      let result: LogoutResult | undefined;
      service.logout().subscribe((value) => (result = value));
      if (kind === 'invalid') request.flush({ accessToken: '' });
      else if (kind === 'network') request.error(new ProgressEvent('error'));
      else request.flush(null, { status: 500, statusText: 'Error' });
      expect(result?.serverRevocation).toBe('unconfirmed');
      if (result?.serverRevocation !== 'unconfirmed') throw new Error('Expected unconfirmed');
      expect(result.cause).toBe(refreshError);
      expect(service.hasSession()).toBe(false);
      expect(service.isLoggingOut()).toBe(false);
      http.expectNone(logoutUrl);
    },
  );

  it('keeps coordinating after all logout subscribers cancel while refresh is pending', () => {
    store.establish(initial, time);
    service.refresh().subscribe({ error: () => undefined });
    const refresh = http.expectOne(refreshUrl);
    const logout = service.logout().subscribe();
    logout.unsubscribe();
    expect(service.isLoggingOut()).toBe(true);
    refresh.flush(rotated);
    const revocation = http.expectOne(logoutUrl);
    expect(revocation.request.body).toEqual({ refreshToken: 'new-refresh' });
    revocation.flush(null, { status: 204, statusText: 'No Content' });
    expect(service.isLoggingOut()).toBe(false);
  });

  it('returns the original timeout when the refresh pending during logout times out', async () => {
    vi.useFakeTimers();
    store.establish(initial, time);
    let refreshError: unknown;
    service.refresh().subscribe({ error: (error: unknown) => (refreshError = error) });
    const refresh = http.expectOne(refreshUrl);
    let result: LogoutResult | undefined;
    service.logout().subscribe((value) => (result = value));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(refresh.cancelled).toBe(true);
    expect(result).toMatchObject({
      serverRevocation: 'unconfirmed',
      cause: { name: 'TimeoutError' },
    });
    if (result?.serverRevocation !== 'unconfirmed') throw new Error('Expected unconfirmed');
    expect(result.cause).toBe(refreshError);
    expect(service.isLoggingOut()).toBe(false);
    http.expectNone(logoutUrl);
  });

  it('invalidates a pending login and reports that remote revocation is unconfirmed', () => {
    let loginError: unknown;
    service.login(credentials).subscribe({ error: (error: unknown) => (loginError = error) });
    const login = http.expectOne(loginUrl);
    const revision = store.getRevision();
    let result: LogoutResult | undefined;
    service.logout().subscribe((value) => (result = value));
    expect(store.isCurrentRevision(revision)).toBe(false);
    expect(result).toMatchObject({
      serverRevocation: 'unconfirmed',
      cause: { name: 'LogoutError', code: 'login-in-progress' },
    });
    expect(service.isLoggingIn()).toBe(true);
    login.flush(initial);
    expect(loginError).toMatchObject({ code: 'stale-login' });
    expect(service.hasSession()).toBe(false);
    expect(service.isLoggingIn()).toBe(false);
    http.expectNone(logoutUrl);
  });

  it('reports a synchronous revocation exception with its original cause', () => {
    store.establish(initial, time);
    const cause = new Error('Synthetic transport failure');
    const logout = vi.spyOn(TestBed.inject(AuthApiService), 'logout').mockImplementation(() => {
      throw cause;
    });
    let result: LogoutResult | undefined;
    service.logout().subscribe((value) => (result = value));
    expect(result).toEqual({ serverRevocation: 'unconfirmed', cause });
    expect(result?.serverRevocation === 'unconfirmed' && result.cause).toBe(cause);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(service.hasSession()).toBe(false);
    expect(service.isLoggingOut()).toBe(false);
    http.expectNone(logoutUrl);
  });

  it('reports an empty revocation as unconfirmed and releases logout', () => {
    store.establish(initial, time);
    const logout = vi.spyOn(TestBed.inject(AuthApiService), 'logout').mockReturnValue(EMPTY);
    let result: LogoutResult | undefined;
    service.logout().subscribe((value) => (result = value));
    expect(result).toMatchObject({
      serverRevocation: 'unconfirmed',
      cause: { message: 'Logout completed without a response' },
    });
    expect(logout).toHaveBeenCalledTimes(1);
    expect(service.hasSession()).toBe(false);
    expect(service.isLoggingOut()).toBe(false);
    http.expectNone(logoutUrl);
  });

  it('blocks new login and refresh while revocation is in progress', () => {
    store.establish(initial, time);
    service.logout().subscribe();
    const request = http.expectOne(logoutUrl);
    let loginError: unknown;
    let refreshError: unknown;
    service.login(credentials).subscribe({ error: (error: unknown) => (loginError = error) });
    service.refresh().subscribe({ error: (error: unknown) => (refreshError = error) });
    expect(loginError).toMatchObject({ code: 'logout-in-progress' });
    expect(refreshError).toMatchObject({ code: 'logout-in-progress' });
    expect(service.isLoggingOut()).toBe(true);
    http.expectNone(loginUrl);
    http.expectNone(refreshUrl);
    request.flush(null, { status: 204, statusText: 'No Content' });
    service.login(credentials).subscribe();
    http.expectOne(loginUrl).flush(initial);
    expect(service.hasSession()).toBe(true);
  });

  it('does not clear a new session on an old logout failure and allows reentrant operations', () => {
    store.establish(initial, time);
    let result: LogoutResult | undefined;
    service.logout().subscribe((value) => {
      result = value;
      expect(service.isLoggingOut()).toBe(false);
      service.logout().subscribe();
    });
    const old = http.expectOne(logoutUrl);
    store.establish(rotated, time);
    old.flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(result?.serverRevocation).toBe('unconfirmed');
    const next = http.expectOne(logoutUrl);
    expect(next.request.body).toEqual({ refreshToken: 'new-refresh' });
    expect(service.isLoggingOut()).toBe(true);
    next.flush(null, { status: 204, statusText: 'No Content' });
    expect(service.isLoggingOut()).toBe(false);
  });
});

describe('AuthService refresh', () => {
  let service: AuthService;
  let store: SessionStore;
  let http: HttpTestingController;
  const startedAt = 1_700_000_000_000;
  const response: AuthResponse = {
    accessToken: 'access-one',
    refreshToken: 'refresh-one',
    tokenType: 'Bearer',
    expiresIn: 60,
  };
  const rotated: AuthResponse = {
    accessToken: 'access-two',
    refreshToken: 'refresh-two',
    tokenType: 'Bearer',
    expiresIn: 120,
  };
  const refreshUrl = `${apiConfiguration.authServiceBaseUrl}/auth/refresh`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RuntimeConfigService, useValue: { value: { tenantSlug: 'test' } } },
      ],
    });
    service = TestBed.inject(AuthService);
    store = TestBed.inject(SessionStore);
    http = TestBed.inject(HttpTestingController);
    store.establish(response, startedAt);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it('is lazy and reads the current token and clock only on subscription', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt + 1000);
    const readToken = vi.spyOn(store, 'getRefreshToken');
    const readRevision = vi.spyOn(store, 'getRevision');
    const pending = service.refresh();
    expect(readToken).not.toHaveBeenCalled();
    expect(readRevision).not.toHaveBeenCalled();
    expect(clock).not.toHaveBeenCalled();
    expect(service.isRefreshing()).toBe(false);
    http.expectNone(refreshUrl);
    store.establish(rotated, startedAt);
    const revision = store.getRevision();
    let value: unknown = 'not emitted';
    pending.subscribe((result) => (value = result));
    expect(service.isRefreshing()).toBe(true);
    const request = http.expectOne(refreshUrl);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ refreshToken: 'refresh-two' });
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush(response);
    expect(value).toBeUndefined();
    expect(store.getRevision()).not.toBe(revision);
    expect(store.accessToken()).toBe('access-one');
    expect(store.getRefreshToken()).toBe('refresh-one');
    expect(store.isAccessTokenUsable(startedAt + 60_999)).toBe(true);
    expect(store.isAccessTokenUsable(startedAt + 61_000)).toBe(false);
    expect(service.isRefreshing()).toBe(false);
  });

  it('rejects no session without changing its revision or making a request', () => {
    store.clear();
    const revision = store.getRevision();
    let error: unknown;
    service.refresh().subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toBeInstanceOf(RefreshError);
    expect(error).toMatchObject({ code: 'no-session' });
    expect(store.getRevision()).toBe(revision);
    expect(service.isRefreshing()).toBe(false);
    http.expectNone(refreshUrl);
  });

  it('shares one operation for multiple calls and late subscribers and replays terminal success', () => {
    const apply = vi.spyOn(store, 'renewIfCurrent');
    const first = service.refresh();
    const values: unknown[] = [];
    first.subscribe((value) => values.push(value));
    first.subscribe((value) => values.push(value));
    service.refresh().subscribe((value) => values.push(value));
    const request = http.expectOne(refreshUrl);
    service.refresh().subscribe((value) => values.push(value));
    http.expectNone(refreshUrl);
    request.flush(rotated);
    first.subscribe((value) => values.push(value));
    expect(values).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(store.getRefreshToken()).toBe('refresh-two');
    expect(service.isRefreshing()).toBe(false);
    http.expectNone(refreshUrl);
    service.refresh().subscribe();
    const next = http.expectOne(refreshUrl);
    expect(next.request.body).toEqual({ refreshToken: 'refresh-two' });
    next.flush(response);
  });

  it('continues after all subscribers cancel and allows another subscriber to join', () => {
    const first = service.refresh().subscribe();
    const second = service.refresh().subscribe();
    const request = http.expectOne(refreshUrl);
    first.unsubscribe();
    expect(request.cancelled).toBe(false);
    second.unsubscribe();
    expect(request.cancelled).toBe(false);
    expect(service.isRefreshing()).toBe(true);
    let completed = false;
    service.refresh().subscribe({ complete: () => (completed = true) });
    http.expectNone(refreshUrl);
    request.flush(rotated);
    expect(completed).toBe(true);
    expect(store.getRefreshToken()).toBe('refresh-two');
    expect(service.isRefreshing()).toBe(false);
  });

  it('commits even when every consumer has cancelled', () => {
    const subscription = service.refresh().subscribe();
    const request = http.expectOne(refreshUrl);
    subscription.unsubscribe();
    expect(request.cancelled).toBe(false);
    request.flush(rotated);
    expect(store.getRefreshToken()).toBe('refresh-two');
    expect(service.isRefreshing()).toBe(false);
  });

  it.each([400, 401, 429, 500, 503])(
    'clears the originating session and replays HTTP %i unchanged',
    (status) => {
      const operation = service.refresh();
      let error: HttpErrorResponse | undefined;
      operation.subscribe({ error: (value: HttpErrorResponse) => (error = value) });
      const body = {
        code: status === 503 ? 'authentication-service-unavailable' : 'synthetic-error',
        status,
      };
      const headers = new HttpHeaders({ 'Retry-After': '60', 'X-Request-Id': 'test-id' });
      http.expectOne(refreshUrl).flush(body, { status, statusText: 'Error', headers });
      expect(error?.status).toBe(status);
      expect(error?.error).toEqual(body);
      expect(error?.headers.get('Retry-After')).toBe('60');
      expect(error?.headers.get('X-Request-Id')).toBe('test-id');
      expect(store.hasSession()).toBe(false);
      expect(service.isRefreshing()).toBe(false);
      let replay: unknown;
      operation.subscribe({ error: (value: unknown) => (replay = value) });
      expect(replay).toBe(error);
      http.expectNone(refreshUrl);
      service.login({ email: 'test@example.com', password: 'test' }).subscribe();
      http.expectOne(`${apiConfiguration.authServiceBaseUrl}/auth/login`).flush(response);
      expect(store.hasSession()).toBe(true);
    },
  );

  it('clears on network failure and does not retry', () => {
    let error: HttpErrorResponse | undefined;
    service.refresh().subscribe({ error: (value: HttpErrorResponse) => (error = value) });
    http.expectOne(refreshUrl).error(new ProgressEvent('error'));
    expect(error?.status).toBe(0);
    expect(store.hasSession()).toBe(false);
    expect(service.isRefreshing()).toBe(false);
    http.expectNone(refreshUrl);
  });

  it('times out once and replays the error without restarting', async () => {
    vi.useFakeTimers();
    const operation = service.refresh();
    let error: unknown;
    operation.subscribe({ error: (value: unknown) => (error = value) });
    const request = http.expectOne(refreshUrl);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(error).toMatchObject({ name: 'TimeoutError' });
    expect(request.cancelled).toBe(true);
    expect(store.hasSession()).toBe(false);
    expect(service.isRefreshing()).toBe(false);
    let replay: unknown;
    operation.subscribe({ error: (value: unknown) => (replay = value) });
    expect(replay).toBe(error);
    http.expectNone(refreshUrl);
  });

  it('clears an invalid response and accepts zero expiry without refreshing again', () => {
    let error: unknown;
    service.refresh().subscribe({ error: (value: unknown) => (error = value) });
    http.expectOne(refreshUrl).flush({ accessToken: '' });
    expect(error).toMatchObject({ message: 'Invalid authentication response' });
    expect(store.hasSession()).toBe(false);
    store.establish(response, startedAt);
    vi.spyOn(Date, 'now').mockReturnValue(startedAt);
    service.refresh().subscribe();
    http.expectOne(refreshUrl).flush({ ...rotated, expiresIn: 0 });
    expect(store.hasSession()).toBe(true);
    expect(store.isAccessTokenUsable(startedAt)).toBe(false);
    expect(store.getRefreshToken()).toBe('refresh-two');
    http.expectNone(refreshUrl);
  });

  it.each(['clear', 'replace'] as const)(
    'rejects a stale response after %s without restoring state',
    (action) => {
      let error: unknown;
      service.refresh().subscribe({ error: (value: unknown) => (error = value) });
      const request = http.expectOne(refreshUrl);
      if (action === 'clear') store.clear();
      else
        store.establish(
          { ...response, accessToken: 'new-access', refreshToken: 'new-refresh' },
          startedAt,
        );
      const revision = store.getRevision();
      expect(service.isRefreshing()).toBe(false);
      request.flush(rotated);
      expect(error).toMatchObject({ code: 'stale-refresh' });
      expect(store.getRevision()).toBe(revision);
      expect(store.accessToken()).toBe(action === 'clear' ? null : 'new-access');
    },
  );

  it('does not share an old operation or let its failure or finalization affect a new session operation', () => {
    let oldError: unknown;
    service.refresh().subscribe({ error: (value: unknown) => (oldError = value) });
    const old = http.expectOne(refreshUrl);
    store.establish(
      { ...response, accessToken: 'new-access', refreshToken: 'new-refresh' },
      startedAt,
    );
    expect(service.isRefreshing()).toBe(false);
    service.refresh().subscribe();
    const current = http.expectOne(refreshUrl);
    expect(current.request.body).toEqual({ refreshToken: 'new-refresh' });
    old.flush(null, { status: 500, statusText: 'Error' });
    expect(oldError).toBeInstanceOf(HttpErrorResponse);
    expect(store.accessToken()).toBe('new-access');
    expect(service.isRefreshing()).toBe(true);
    current.flush(rotated);
    expect(service.isRefreshing()).toBe(false);
    expect(store.getRefreshToken()).toBe('refresh-two');
  });

  it('supports reentrant refresh after success without sharing the terminal operation', () => {
    service.refresh().subscribe(() => {
      expect(service.isRefreshing()).toBe(false);
      service.refresh().subscribe();
    });
    http.expectOne(refreshUrl).flush(rotated);
    const next = http.expectOne(refreshUrl);
    expect(next.request.body).toEqual({ refreshToken: 'refresh-two' });
    expect(service.isRefreshing()).toBe(true);
    next.flush(response);
    expect(service.isRefreshing()).toBe(false);
  });

  it('does not release a new operation when an old successful response arrives', () => {
    let oldError: unknown;
    service.refresh().subscribe({ error: (error: unknown) => (oldError = error) });
    const oldRequest = http.expectOne(refreshUrl);
    store.establish({ ...response, refreshToken: 'new-refresh' }, startedAt);
    service.refresh().subscribe();
    const newRequest = http.expectOne(refreshUrl);
    oldRequest.flush(rotated);
    expect(oldError).toMatchObject({ code: 'stale-refresh' });
    expect(service.isRefreshing()).toBe(true);
    newRequest.flush(rotated);
    expect(service.isRefreshing()).toBe(false);
  });

  it('allows reentrant refresh for a new session in an old error callback', () => {
    service.refresh().subscribe({
      error: () => {
        store.establish({ ...response, refreshToken: 'new-refresh' }, startedAt);
        service.refresh().subscribe();
      },
    });
    http.expectOne(refreshUrl).flush(null, { status: 401, statusText: 'Unauthorized' });
    const next = http.expectOne(refreshUrl);
    expect(next.request.body).toEqual({ refreshToken: 'new-refresh' });
    expect(service.isRefreshing()).toBe(true);
    next.flush(rotated);
    expect(service.isRefreshing()).toBe(false);
  });

  it('allows reentrant login after refresh failure without old cleanup affecting it', () => {
    service.refresh().subscribe({
      error: () => {
        expect(service.isRefreshing()).toBe(false);
        service.login({ email: 'test@example.com', password: 'test' }).subscribe();
      },
    });
    http.expectOne(refreshUrl).flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(service.isLoggingIn()).toBe(true);
    http.expectOne(`${apiConfiguration.authServiceBaseUrl}/auth/login`).flush(response);
    expect(service.hasSession()).toBe(true);
  });
});

describe('AuthService session identity', () => {
  let service: AuthService;
  let store: SessionStore;
  let http: HttpTestingController;
  const time = 1_700_000_000_000;
  const credentials = { email: 'test@example.com', password: 'synthetic' };
  const tokens: AuthResponse = {
    accessToken: 'synthetic-access',
    refreshToken: 'synthetic-refresh',
    tokenType: 'Bearer',
    expiresIn: 60,
  };
  const loginUrl = `${apiConfiguration.authServiceBaseUrl}/auth/login`;
  const refreshUrl = `${apiConfiguration.authServiceBaseUrl}/auth/refresh`;
  const logoutUrl = `${apiConfiguration.authServiceBaseUrl}/auth/logout`;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: RuntimeConfigService, useValue: { value: { tenantSlug: 'test' } } },
      ],
    });
    service = TestBed.inject(AuthService);
    store = TestBed.inject(SessionStore);
    http = TestBed.inject(HttpTestingController);
    vi.spyOn(Date, 'now').mockReturnValue(time);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('creates a new lifecycle for login after logout even with identical tokens', () => {
    expect(store.getIdentity()).toBeNull();
    service.login(credentials).subscribe();
    http.expectOne(loginUrl).flush(tokens);
    const first = store.getIdentity();
    expect(first).not.toBeNull();
    service.logout().subscribe();
    expect(store.getIdentity()).toBeNull();
    http.expectOne(logoutUrl).flush(null, { status: 204, statusText: 'No Content' });
    service.login(credentials).subscribe();
    http.expectOne(loginUrl).flush(tokens);
    expect(store.getIdentity()).not.toBeNull();
    expect(store.getIdentity()).not.toBe(first);
    if (first === null) throw new Error('Expected identity');
    expect(store.isCurrentIdentity(first)).toBe(false);
  });

  it('preserves identity and changes revision when concurrent refresh calls share an operation', () => {
    store.establish(tokens, time);
    const identity = store.getIdentity();
    const revision = store.getRevision();
    let completions = 0;
    service.refresh().subscribe(() => completions++);
    service.refresh().subscribe(() => completions++);
    http.expectOne(refreshUrl).flush({ ...tokens, accessToken: 'rotated' });
    expect(completions).toBe(2);
    expect(store.getIdentity()).toBe(identity);
    expect(store.getRevision()).not.toBe(revision);
    expect(store.accessToken()).toBe('rotated');
    http.expectNone(refreshUrl);
  });

  it('removes the identity after refresh failure', () => {
    store.establish(tokens, time);
    const identity = store.getIdentity();
    service.refresh().subscribe({ error: () => undefined });
    http.expectOne(refreshUrl).flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(store.getIdentity()).toBeNull();
    if (identity === null) throw new Error('Expected identity');
    expect(store.isCurrentIdentity(identity)).toBe(false);
  });

  it('does not restore identity after logout during refresh', () => {
    store.establish(tokens, time);
    service.refresh().subscribe({ error: () => undefined });
    const refresh = http.expectOne(refreshUrl);
    service.logout().subscribe();
    expect(store.getIdentity()).toBeNull();
    refresh.flush({ ...tokens, refreshToken: 'rotated-refresh' });
    expect(store.getIdentity()).toBeNull();
    http.expectOne(logoutUrl).flush(null, { status: 204, statusText: 'No Content' });
    expect(store.getIdentity()).toBeNull();
  });

  it('does not create an identity from a login response after logout', () => {
    service.login(credentials).subscribe({ error: () => undefined });
    const login = http.expectOne(loginUrl);
    service.logout().subscribe();
    expect(store.getIdentity()).toBeNull();
    login.flush(tokens);
    expect(store.getIdentity()).toBeNull();
    http.expectNone(logoutUrl);
  });

  it('does not let an old refresh response replace a later identity', () => {
    store.establish(tokens, time);
    service.refresh().subscribe({ error: () => undefined });
    const old = http.expectOne(refreshUrl);
    store.clear();
    store.establish(tokens, time);
    const identity = store.getIdentity();
    const revision = store.getRevision();
    old.flush({ ...tokens, accessToken: 'old-response' });
    expect(store.getIdentity()).toBe(identity);
    expect(store.getRevision()).toBe(revision);
    expect(store.accessToken()).toBe(tokens.accessToken);
  });
});
