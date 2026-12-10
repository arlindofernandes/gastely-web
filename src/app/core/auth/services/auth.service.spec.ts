import { HttpErrorResponse, HttpHeaders, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiConfiguration } from '../../config/api.config';
import { RuntimeConfigService } from '../../config/runtime-config.service';
import { AuthResponse } from '../models/auth.models';
import { AuthApiService } from './auth-api.service';
import { AuthService, LoginError } from './auth.service';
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
