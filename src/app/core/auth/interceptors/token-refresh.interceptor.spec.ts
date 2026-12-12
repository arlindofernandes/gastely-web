import {
  HttpClient,
  HttpContext,
  HttpErrorResponse,
  HttpParams,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject } from 'rxjs';

import { apiConfiguration } from '../../config/api.config';
import { RuntimeConfigService } from '../../config/runtime-config.service';
import { REQUIRES_AUTH } from '../http/auth-http-context';
import { AuthApiService } from '../services/auth-api.service';
import { AuthService } from '../services/auth.service';
import { SessionStore } from '../services/session.store';
import { accessTokenInterceptor } from './access-token.interceptor';
import { tokenRefreshInterceptor } from './token-refresh.interceptor';

describe('preventive token refresh', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let store: SessionStore;
  let auth: AuthService;
  const now = 1_700_000_000_000;
  const card = `${apiConfiguration.cardServiceBaseUrl}/example`;
  const base = apiConfiguration.authServiceBaseUrl;
  const refreshUrl = `${base}/auth/refresh`;
  const tokens = {
    accessToken: 'old-access',
    refreshToken: 'old-refresh',
    tokenType: 'Bearer',
    expiresIn: 60,
  } as const;
  const rotated = { ...tokens, accessToken: 'new-access', refreshToken: 'new-refresh' };
  const context = () => new HttpContext().set(REQUIRES_AUTH, true);
  const expired = () => store.establish(tokens, now - 60_000);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([tokenRefreshInterceptor, accessTokenInterceptor])),
        provideHttpClientTesting(),
        { provide: RuntimeConfigService, useValue: { value: { tenantSlug: 'test' } } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    store = TestBed.inject(SessionStore);
    auth = TestBed.inject(AuthService);
    vi.spyOn(Date, 'now').mockReturnValue(now);
  });
  afterEach(() => {
    try {
      backend.verify();
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it.each([undefined, false])(
    'passes unmarked context %s without session access or refresh',
    (marked) => {
      const read = vi.spyOn(store, 'getIdentity');
      const refresh = vi.spyOn(auth, 'refresh');
      const ctx =
        marked === undefined ? new HttpContext() : new HttpContext().set(REQUIRES_AUTH, marked);
      http
        .get('https://example.com/', { context: ctx, headers: { Authorization: 'Custom' } })
        .subscribe();
      const req = backend.expectOne('https://example.com/');
      expect(req.request.headers.get('Authorization')).toBe('Custom');
      expect(read).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
      req.flush(null);
    },
  );

  it.each(['https://example.com/', `${base}/auth/login`, `${card}/../other`])(
    'rejects invalid destination %s without refresh',
    (url) => {
      expired();
      let error: unknown;
      http.get(url, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
      expect(error).toMatchObject({ code: 'untrusted-api-url' });
      backend.expectNone(refreshUrl);
      backend.expectNone(url);
    },
  );

  it('rejects an authorization conflict and missing session locally', () => {
    expired();
    let conflict: unknown;
    http
      .get(card, { context: context(), headers: { authorization: 'custom' } })
      .subscribe({ error: (e: unknown) => (conflict = e) });
    expect(conflict).toMatchObject({ code: 'authorization-header-conflict' });
    store.clear();
    let missing: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (missing = e) });
    expect(missing).toMatchObject({ code: 'no-session' });
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
  });

  it('forwards valid tokens with request details and no refresh', () => {
    store.establish(tokens, now);
    http
      .post(
        card,
        { a: 1 },
        {
          context: context(),
          headers: { 'X-Test': 'value' },
          params: new HttpParams().set('q', 'a b'),
        },
      )
      .subscribe();
    const req = backend.expectOne(`${card}?q=a%20b`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ a: 1 });
    expect(req.request.headers.get('Authorization')).toBe('Bearer old-access');
    expect(req.request.headers.get('X-Test')).toBe('value');
    backend.expectNone(refreshUrl);
    req.flush(null);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'refreshes before sending %s exactly once',
    (method) => {
      expired();
      const identity = store.getIdentity();
      const revision = store.getRevision();
      http.request(method, card, { context: context(), body: { value: 1 } }).subscribe();
      backend.expectNone(card);
      const refresh = backend.expectOne(refreshUrl);
      expect(refresh.request.headers.has('Authorization')).toBe(false);
      refresh.flush(rotated);
      expect(store.getIdentity()).toBe(identity);
      expect(store.getRevision()).not.toBe(revision);
      const req = backend.expectOne(card);
      expect(req.request.method).toBe(method);
      expect(req.request.headers.get('Authorization')).toBe('Bearer new-access');
      req.flush(null);
      backend.expectNone(card);
      backend.expectNone(refreshUrl);
    },
  );

  it.each([0, 60])('refreshes an unusable token with lifetime %i at expiry', (expiresIn) => {
    store.establish({ ...tokens, expiresIn }, now - expiresIn * 1000);
    http.get(card, { context: context() }).subscribe();
    backend.expectOne(refreshUrl).flush(rotated);
    backend.expectOne(card).flush(null);
  });

  it.each(['zero', 'elapsed'] as const)(
    'rejects a refreshed token that is unusable: %s',
    (kind) => {
      expired();
      let error: unknown;
      http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
      if (kind === 'elapsed') vi.mocked(Date.now).mockReturnValue(now + 60_000);
      backend.expectOne(refreshUrl).flush({ ...rotated, expiresIn: kind === 'zero' ? 0 : 60 });
      expect(error).toMatchObject({ code: 'access-token-unusable' });
      backend.expectNone(card);
      backend.expectNone(refreshUrl);
    },
  );

  it('shares refresh across simultaneous requests and forwards the new token', () => {
    expired();
    http.get(`${card}/one`, { context: context() }).subscribe();
    http.get(`${card}/two`, { context: context() }).subscribe();
    const refresh = backend.expectOne(refreshUrl);
    backend.expectNone(`${card}/one`);
    backend.expectNone(`${card}/two`);
    refresh.flush(rotated);
    for (const suffix of ['one', 'two']) {
      const req = backend.expectOne(`${card}/${suffix}`);
      expect(req.request.headers.get('Authorization')).toBe('Bearer new-access');
      req.flush(null);
    }
    backend.expectNone(refreshUrl);
  });

  it('waits for a refresh started reentrantly before the first protected send', () => {
    store.establish(tokens, now);
    auth.refresh().subscribe(() => auth.refresh().subscribe());
    const first = backend.expectOne(refreshUrl);
    http.get(card, { context: context() }).subscribe();
    first.flush(rotated);
    const second = backend.expectOne(refreshUrl);
    backend.expectNone(card);
    second.flush({ ...rotated, accessToken: 'third-access', refreshToken: 'third-refresh' });
    const request = backend.expectOne(card);
    expect(request.request.headers.get('Authorization')).toBe('Bearer third-access');
    request.flush(null);
    backend.expectNone(refreshUrl);
  });

  it('does not send a cancelled request while the reentrant refresh continues', () => {
    store.establish(tokens, now);
    auth.refresh().subscribe(() => auth.refresh().subscribe());
    const first = backend.expectOne(refreshUrl);
    const pending = http.get(card, { context: context() }).subscribe();
    first.flush(rotated);
    const second = backend.expectOne(refreshUrl);
    pending.unsubscribe();
    expect(second.cancelled).toBe(false);
    second.flush({ ...rotated, accessToken: 'third-access' });
    expect(store.accessToken()).toBe('third-access');
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('does not send an old request when its session changes during the reentrant refresh', () => {
    store.establish(tokens, now);
    auth.refresh().subscribe(() => auth.refresh().subscribe({ error: () => undefined }));
    const first = backend.expectOne(refreshUrl);
    let error: unknown;
    http
      .get(card, { context: context() })
      .subscribe({ error: (value: unknown) => (error = value) });
    first.flush(rotated);
    const second = backend.expectOne(refreshUrl);
    store.establish(tokens, now);
    const identity = store.getIdentity();
    second.flush({ ...rotated, accessToken: 'third-access' });
    expect(error).toMatchObject({ code: 'stale-refresh' });
    expect(store.getIdentity()).toBe(identity);
    expect(store.accessToken()).toBe(tokens.accessToken);
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('propagates the original failure of the reentrant refresh', () => {
    store.establish(tokens, now);
    let shared: unknown;
    auth
      .refresh()
      .subscribe(() => auth.refresh().subscribe({ error: (value: unknown) => (shared = value) }));
    const first = backend.expectOne(refreshUrl);
    let error: unknown;
    http
      .get(card, { context: context() })
      .subscribe({ error: (value: unknown) => (error = value) });
    first.flush(rotated);
    backend
      .expectOne(refreshUrl)
      .flush({ code: 'synthetic' }, { status: 503, statusText: 'Error' });
    expect(error).toBe(shared);
    expect(error).toMatchObject({ status: 503 });
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('fails locally when another refresh starts during the bounded reentrant wait', () => {
    store.establish(tokens, now);
    auth.refresh().subscribe(() => auth.refresh().subscribe(() => auth.refresh().subscribe()));
    const first = backend.expectOne(refreshUrl);
    let error: unknown;
    http
      .get(card, { context: context() })
      .subscribe({ error: (value: unknown) => (error = value) });
    first.flush(rotated);
    const second = backend.expectOne(refreshUrl);
    second.flush({ ...rotated, accessToken: 'third-access', refreshToken: 'third-refresh' });
    const third = backend.expectOne(refreshUrl);
    expect(error).toMatchObject({ code: 'refresh-in-progress' });
    backend.expectNone(card);
    third.flush({ ...rotated, accessToken: 'fourth-access', refreshToken: 'fourth-refresh' });
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
  });

  it('waits for an already active refresh even when the old token remains usable', () => {
    store.establish(tokens, now);
    auth.refresh().subscribe();
    const refresh = backend.expectOne(refreshUrl);
    http.get(card, { context: context() }).subscribe();
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
    refresh.flush(rotated);
    const req = backend.expectOne(card);
    expect(req.request.headers.get('Authorization')).toBe('Bearer new-access');
    req.flush(null);
  });

  it.each([false, true])('continues refresh after cancellation (all=%s)', (all) => {
    expired();
    const first = http.get(`${card}/one`, { context: context() }).subscribe();
    const second = http.get(`${card}/two`, { context: context() }).subscribe();
    const refresh = backend.expectOne(refreshUrl);
    first.unsubscribe();
    if (all) second.unsubscribe();
    expect(refresh.cancelled).toBe(false);
    refresh.flush(rotated);
    backend.expectNone(`${card}/one`);
    if (all) backend.expectNone(`${card}/two`);
    else backend.expectOne(`${card}/two`).flush(null);
    expect(store.accessToken()).toBe('new-access');
  });

  it('does not send an old request after direct replacement with identical tokens', () => {
    expired();
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    const refresh = backend.expectOne(refreshUrl);
    store.establish(tokens, now);
    const identity = store.getIdentity();
    refresh.flush(rotated);
    expect(error).toMatchObject({ code: 'stale-refresh' });
    expect(store.getIdentity()).toBe(identity);
    expect(store.accessToken()).toBe('old-access');
    backend.expectNone(card);
  });

  it('rejects a changed identity after an asynchronous successful refresh', () => {
    expired();
    const pending = new Subject<void>();
    vi.spyOn(auth, 'refresh').mockReturnValue(pending);
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    store.establish(tokens, now);
    pending.next();
    pending.complete();
    expect(error).toMatchObject({ code: 'stale-session' });
    backend.expectNone(card);
  });

  it('does not send an old request after a new login completes during refresh', () => {
    expired();
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    const old = backend.expectOne(refreshUrl);
    store.clear();
    auth.login({ email: 'test@example.com', password: 'synthetic' }).subscribe();
    backend.expectOne(`${base}/auth/login`).flush(tokens);
    const identity = store.getIdentity();
    old.flush(rotated);
    expect(error).toMatchObject({ code: 'stale-refresh' });
    expect(store.getIdentity()).toBe(identity);
    expect(store.accessToken()).toBe(tokens.accessToken);
    backend.expectNone(card);
  });

  it('propagates a protected request network failure without refresh', () => {
    store.establish(tokens, now);
    let error: HttpErrorResponse | undefined;
    http
      .get(card, { context: context() })
      .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
    const event = new ProgressEvent('error');
    backend.expectOne(card).error(event);
    expect(error?.error).toBe(event);
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
  });

  it('does not send a pending request after logout during refresh', () => {
    expired();
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    const refresh = backend.expectOne(refreshUrl);
    auth.logout().subscribe();
    expect(store.getIdentity()).toBeNull();
    refresh.flush(rotated);
    expect(error).toMatchObject({ code: 'stale-refresh' });
    backend.expectNone(card);
    backend.expectOne(`${base}/auth/logout`).flush(null, { status: 204, statusText: 'No Content' });
  });

  it.each([400, 401, 429, 500, 503])(
    'propagates refresh HTTP %i without protected request or retry',
    (status) => {
      expired();
      let error: HttpErrorResponse | undefined;
      let sharedError: unknown;
      http
        .get(card, { context: context() })
        .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
      auth.refresh().subscribe({ error: (e: unknown) => (sharedError = e) });
      const body = { code: 'synthetic' };
      backend.expectOne(refreshUrl).flush(body, { status, statusText: 'Error' });
      expect(error).toBe(sharedError);
      expect(error?.status).toBe(status);
      expect(error?.error).toEqual(body);
      backend.expectNone(card);
      backend.expectNone(refreshUrl);
    },
  );

  it('propagates a network error and an invalid response without retry', () => {
    expired();
    let first: HttpErrorResponse | undefined;
    http
      .get(card, { context: context() })
      .subscribe({ error: (e: HttpErrorResponse) => (first = e) });
    const event = new ProgressEvent('error');
    backend.expectOne(refreshUrl).error(event);
    expect(first?.error).toBe(event);
    expired();
    let second: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (second = e) });
    backend.expectOne(refreshUrl).flush({ accessToken: '' });
    expect(second).toMatchObject({ message: 'Invalid authentication response' });
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('uses the existing refresh timeout', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expired();
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    const refresh = backend.expectOne(refreshUrl);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(error).toMatchObject({ name: 'TimeoutError' });
    expect(refresh.cancelled).toBe(true);
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it.each([403, 429, 500, 503])(
    'propagates protected HTTP %i without reactive refresh',
    (status) => {
      store.establish(tokens, now);
      let error: HttpErrorResponse | undefined;
      http
        .get(card, { context: context() })
        .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
      backend.expectOne(card).flush(null, { status, statusText: 'Error' });
      expect(error?.status).toBe(status);
      backend.expectNone(refreshUrl);
      backend.expectNone(card);
    },
  );

  it('passes AuthApiService requests without recursion and preserves explicit logout authorization', () => {
    expired();
    const api = TestBed.inject(AuthApiService);
    api.login({ tenantSlug: 'test', email: 'test@example.com', password: 'synthetic' }).subscribe();
    api.refresh({ refreshToken: 'synthetic' }).subscribe();
    api.logout('explicit', { refreshToken: 'synthetic' }).subscribe();
    const login = backend.expectOne(`${base}/auth/login`);
    const refresh = backend.expectOne(refreshUrl);
    const logout = backend.expectOne(`${base}/auth/logout`);
    expect(login.request.headers.has('Authorization')).toBe(false);
    expect(refresh.request.headers.has('Authorization')).toBe(false);
    expect(logout.request.headers.get('Authorization')).toBe('Bearer explicit');
    login.flush(tokens);
    refresh.flush(tokens);
    logout.flush(null, { status: 204, statusText: 'No Content' });
  });
});
