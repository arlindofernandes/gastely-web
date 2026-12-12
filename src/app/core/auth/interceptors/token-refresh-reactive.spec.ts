import {
  HttpClient,
  HttpContext,
  HttpErrorResponse,
  HttpEventType,
  HttpHeaders,
  HttpParams,
  HttpRequest,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Subject, throwError } from 'rxjs';

import { apiConfiguration } from '../../config/api.config';
import { RuntimeConfigService } from '../../config/runtime-config.service';
import { REQUIRES_AUTH } from '../http/auth-http-context';
import { AuthService } from '../services/auth.service';
import { SessionStore } from '../services/session.store';
import { accessTokenInterceptor } from './access-token.interceptor';
import { tokenRefreshInterceptor } from './token-refresh.interceptor';

describe('reactive authentication recovery', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let store: SessionStore;
  let auth: AuthService;
  const now = 1_700_000_000_000;
  const base = apiConfiguration.authServiceBaseUrl;
  const refreshUrl = `${base}/auth/refresh`;
  const card = `${apiConfiguration.cardServiceBaseUrl}/example`;
  const initial = {
    accessToken: 'old-token',
    refreshToken: 'old-refresh',
    tokenType: 'Bearer',
    expiresIn: 60,
  } as const;
  const rotated = { ...initial, accessToken: 'new-token', refreshToken: 'new-refresh' };
  const context = () => new HttpContext().set(REQUIRES_AUTH, true);
  const unauthorized = { status: 401, statusText: 'Unauthorized' };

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
    store.establish(initial, now);
  });
  afterEach(() => {
    try {
      backend.verify();
    } finally {
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it.each(['GET', 'HEAD'])(
    'recovers %s once, preserving the request and using the new token',
    (method) => {
      const request = new HttpRequest(method, card, {
        context: context(),
        headers: new HttpHeaders({ 'X-Test': 'value' }),
        params: new HttpParams().set('q', 'a b'),
      });
      const events: HttpEventType[] = [];
      http.request(request).subscribe((event) => events.push(event.type));
      const first = backend.expectOne(`${card}?q=a%20b`);
      expect(first.request.headers.get('Authorization')).toBe('Bearer old-token');
      first.event({ type: HttpEventType.DownloadProgress, loaded: 1 });
      first.flush(null, unauthorized);
      backend.expectOne(refreshUrl).flush(rotated);
      const replay = backend.expectOne(`${card}?q=a%20b`);
      expect(replay.request.method).toBe(method);
      expect(replay.request.headers.get('Authorization')).toBe('Bearer new-token');
      expect(replay.request.headers.get('X-Test')).toBe('value');
      expect(replay.request.context).toBe(request.context);
      expect(request.headers.has('Authorization')).toBe(false);
      replay.flush({ ok: true });
      expect(events).toContain(HttpEventType.DownloadProgress);
      expect(events).toContain(HttpEventType.Response);
      backend.expectNone(card);
      backend.expectNone(refreshUrl);
    },
  );

  it('captures the revision after preventive refresh and reacts to the first protected 401', () => {
    store.establish(initial, now - 60_000);
    http.get(card, { context: context() }).subscribe();
    backend.expectOne(refreshUrl).flush(rotated);
    const first = backend.expectOne(card);
    expect(first.request.headers.get('Authorization')).toBe('Bearer new-token');
    first.flush(null, unauthorized);
    backend
      .expectOne(refreshUrl)
      .flush({ ...rotated, accessToken: 'third-token', refreshToken: 'third-refresh' });
    const replay = backend.expectOne(card);
    expect(replay.request.headers.get('Authorization')).toBe('Bearer third-token');
    replay.flush(null);
    backend.expectNone(refreshUrl);
  });

  it.each([400, 401, 429, 500, 503])('propagates reactive refresh HTTP %i unchanged', (status) => {
    let error: HttpErrorResponse | undefined;
    let shared: unknown;
    http
      .get(card, { context: context() })
      .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    auth.refresh().subscribe({ error: (e: unknown) => (shared = e) });
    backend.expectOne(refreshUrl).flush({ code: 'synthetic' }, { status, statusText: 'Error' });
    expect(error).toBe(shared);
    expect(error?.status).toBe(status);
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('does not recover a 401 from preventive refresh', () => {
    store.establish(initial, now - 60_000);
    let error: HttpErrorResponse | undefined;
    http
      .get(card, { context: context() })
      .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
    backend.expectOne(refreshUrl).flush(null, unauthorized);
    expect(error?.status).toBe(401);
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('propagates replay 401 without another refresh or session clear', () => {
    let error: HttpErrorResponse | undefined;
    http
      .get(card, { context: context() })
      .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush(rotated);
    const revision = store.getRevision();
    backend.expectOne(card).flush({ code: 'replay' }, unauthorized);
    expect(error?.error).toEqual({ code: 'replay' });
    expect(store.getRevision()).toBe(revision);
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])('does not recover a %s 401', (method) => {
    let error: HttpErrorResponse | undefined;
    http
      .request(method, card, { context: context() })
      .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    expect(error?.status).toBe(401);
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
  });

  it('does not recover an unmarked 401', () => {
    let error: HttpErrorResponse | undefined;
    http.get(card).subscribe({ error: (e: HttpErrorResponse) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    expect(error?.status).toBe(401);
    backend.expectNone(refreshUrl);
  });

  it('shares one refresh for simultaneous 401 responses', () => {
    for (const suffix of ['one', 'two'])
      http.get(`${card}/${suffix}`, { context: context() }).subscribe();
    const one = backend.expectOne(`${card}/one`);
    const two = backend.expectOne(`${card}/two`);
    one.flush(null, unauthorized);
    const refresh = backend.expectOne(refreshUrl);
    two.flush(null, unauthorized);
    backend.expectNone(refreshUrl);
    refresh.flush(rotated);
    for (const suffix of ['one', 'two']) {
      const replay = backend.expectOne(`${card}/${suffix}`);
      expect(replay.request.headers.get('Authorization')).toBe('Bearer new-token');
      replay.flush(null);
    }
  });

  it('uses a newer revision for a delayed 401 without another refresh', () => {
    http.get(`${card}/one`, { context: context() }).subscribe();
    http.get(`${card}/two`, { context: context() }).subscribe();
    const one = backend.expectOne(`${card}/one`);
    const two = backend.expectOne(`${card}/two`);
    one.flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush(rotated);
    backend.expectOne(`${card}/one`).flush(null);
    two.flush(null, unauthorized);
    backend.expectNone(refreshUrl);
    const replay = backend.expectOne(`${card}/two`);
    expect(replay.request.headers.get('Authorization')).toBe('Bearer new-token');
    replay.flush(null);
  });

  it('refreshes a newer revision whose token is unusable', () => {
    http.get(card, { context: context() }).subscribe();
    const first = backend.expectOne(card);
    const identity = store.getIdentity();
    expect(store.renewIfCurrent(store.getRevision(), { ...rotated, expiresIn: 0 }, now)).toBe(true);
    expect(store.getIdentity()).toBe(identity);
    first.flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush(rotated);
    backend.expectOne(card).flush(null);
  });

  it('waits for a refresh started reentrantly before the reactive replay', () => {
    http.get(card, { context: context() }).subscribe();
    const firstRequest = backend.expectOne(card);
    auth.refresh().subscribe(() => auth.refresh().subscribe());
    const firstRefresh = backend.expectOne(refreshUrl);
    firstRequest.flush(null, unauthorized);
    firstRefresh.flush(rotated);
    const secondRefresh = backend.expectOne(refreshUrl);
    backend.expectNone(card);
    secondRefresh.flush({ ...rotated, accessToken: 'third-token', refreshToken: 'third-refresh' });
    const replay = backend.expectOne(card);
    expect(replay.request.headers.get('Authorization')).toBe('Bearer third-token');
    replay.flush(null);
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('bounds the reentrant wait before replay when another refresh starts', () => {
    let error: unknown;
    http
      .get(card, { context: context() })
      .subscribe({ error: (value: unknown) => (error = value) });
    const firstRequest = backend.expectOne(card);
    auth.refresh().subscribe(() => auth.refresh().subscribe(() => auth.refresh().subscribe()));
    const firstRefresh = backend.expectOne(refreshUrl);
    firstRequest.flush(null, unauthorized);
    firstRefresh.flush(rotated);
    backend.expectOne(refreshUrl).flush({ ...rotated, accessToken: 'third-token' });
    const thirdRefresh = backend.expectOne(refreshUrl);
    expect(error).toMatchObject({ code: 'refresh-in-progress' });
    backend.expectNone(card);
    thirdRefresh.flush({ ...rotated, accessToken: 'fourth-token' });
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
  });

  it('joins an explicit refresh already active when 401 arrives', () => {
    http.get(card, { context: context() }).subscribe();
    const first = backend.expectOne(card);
    auth.refresh().subscribe();
    const refresh = backend.expectOne(refreshUrl);
    first.flush(null, unauthorized);
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
    refresh.flush(rotated);
    backend.expectOne(card).flush(null);
  });

  it.each([false, true])(
    'does not replay cancelled consumers and keeps refresh alive (all=%s)',
    (all) => {
      const one = http.get(`${card}/one`, { context: context() }).subscribe();
      const two = http.get(`${card}/two`, { context: context() }).subscribe();
      backend.expectOne(`${card}/one`).flush(null, unauthorized);
      const refresh = backend.expectOne(refreshUrl);
      backend.expectOne(`${card}/two`).flush(null, unauthorized);
      one.unsubscribe();
      if (all) two.unsubscribe();
      expect(refresh.cancelled).toBe(false);
      refresh.flush(rotated);
      backend.expectNone(`${card}/one`);
      if (all) backend.expectNone(`${card}/two`);
      else backend.expectOne(`${card}/two`).flush(null);
      expect(store.accessToken()).toBe('new-token');
    },
  );

  it.each([false, true])(
    'preserves original 401 after logout and optional new login (login=%s)',
    (login) => {
      let error: HttpErrorResponse | undefined;
      http
        .get(card, { context: context() })
        .subscribe({ error: (e: HttpErrorResponse) => (error = e) });
      const first = backend.expectOne(card);
      auth.logout().subscribe();
      backend
        .expectOne(`${base}/auth/logout`)
        .flush(null, { status: 204, statusText: 'No Content' });
      if (login) {
        auth.login({ email: 'test@example.com', password: 'synthetic' }).subscribe();
        backend.expectOne(`${base}/auth/login`).flush(initial);
      }
      first.flush({ code: 'original' }, unauthorized);
      expect(error?.error).toEqual({ code: 'original' });
      backend.expectNone(refreshUrl);
      backend.expectNone(card);
    },
  );

  it('does not replay when logout starts during reactive refresh', () => {
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    const refresh = backend.expectOne(refreshUrl);
    auth.logout().subscribe();
    refresh.flush(rotated);
    expect(error).toMatchObject({ code: 'stale-refresh' });
    backend.expectNone(card);
    backend.expectOne(`${base}/auth/logout`).flush(null, { status: 204, statusText: 'No Content' });
  });

  it('rejects replay when identity changes during a successful recovery', () => {
    const refresh = new Subject<void>();
    vi.spyOn(auth, 'refresh').mockReturnValue(refresh);
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    store.establish(initial, now);
    refresh.next();
    refresh.complete();
    expect(error).toMatchObject({ code: 'stale-session' });
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('rejects untrusted destinations and authorization conflicts before refresh', () => {
    const errors: unknown[] = [];
    http
      .get('https://example.com/', { context: context() })
      .subscribe({ error: (e: unknown) => errors.push(e) });
    http
      .get(card, { context: context(), headers: { Authorization: 'custom' } })
      .subscribe({ error: (e: unknown) => errors.push(e) });
    expect(errors).toMatchObject([
      { code: 'untrusted-api-url' },
      { code: 'authorization-header-conflict' },
    ]);
    backend.expectNone(refreshUrl);
    backend.expectNone(card);
  });

  it('does not replay when a new session replaces the old one during recovery', () => {
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    const refresh = backend.expectOne(refreshUrl);
    store.establish(initial, now);
    const identity = store.getIdentity();
    refresh.flush(rotated);
    expect(error).toMatchObject({ code: 'stale-refresh' });
    expect(store.getIdentity()).toBe(identity);
    backend.expectNone(card);
  });

  it.each(['zero', 'elapsed'] as const)(
    'rejects unusable refreshed token (%s) without another refresh',
    (kind) => {
      let error: unknown;
      http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
      backend.expectOne(card).flush(null, unauthorized);
      if (kind === 'elapsed') vi.mocked(Date.now).mockReturnValue(now + 60_000);
      backend.expectOne(refreshUrl).flush({ ...rotated, expiresIn: kind === 'zero' ? 0 : 60 });
      expect(error).toMatchObject({ code: 'access-token-unusable' });
      backend.expectNone(card);
      backend.expectNone(refreshUrl);
    },
  );

  it('propagates a network failure and invalid response from reactive refresh', () => {
    let network: HttpErrorResponse | undefined;
    http
      .get(card, { context: context() })
      .subscribe({ error: (e: HttpErrorResponse) => (network = e) });
    backend.expectOne(card).flush(null, unauthorized);
    const event = new ProgressEvent('error');
    backend.expectOne(refreshUrl).error(event);
    expect(network?.error).toBe(event);
    store.establish(initial, now);
    let invalid: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (invalid = e) });
    backend.expectOne(card).flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush({ accessToken: '' });
    expect(invalid).toMatchObject({ message: 'Invalid authentication response' });
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('propagates the existing refresh timeout', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    let error: unknown;
    http.get(card, { context: context() }).subscribe({ error: (e: unknown) => (error = e) });
    backend.expectOne(card).flush(null, unauthorized);
    const refresh = backend.expectOne(refreshUrl);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(error).toMatchObject({ name: 'TimeoutError' });
    expect(refresh.cancelled).toBe(true);
    backend.expectNone(card);
    backend.expectNone(refreshUrl);
  });

  it('keeps separate requests using one context independent across a delayed 401', () => {
    const shared = context();
    http.get(`${card}/one`, { context: shared }).subscribe();
    http.get(`${card}/two`, { context: shared }).subscribe();
    const one = backend.expectOne(`${card}/one`);
    const two = backend.expectOne(`${card}/two`);
    one.flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush(rotated);
    backend.expectOne(`${card}/one`).flush(null);
    two.flush(null, unauthorized);
    backend.expectOne(`${card}/two`).flush(null);
    backend.expectNone(refreshUrl);
  });

  it('allows a reentrant request after a replay failure without inheriting its limit', () => {
    http.get(card, { context: context() }).subscribe({
      error: () => http.get(`${card}/next`, { context: context() }).subscribe(),
    });
    backend.expectOne(card).flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush(rotated);
    backend.expectOne(card).flush(null, unauthorized);
    backend.expectOne(`${card}/next`).flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush({ ...rotated, accessToken: 'third-token' });
    backend.expectOne(`${card}/next`).flush(null);
  });

  it('allows a reentrant request after successful replay to recover independently', () => {
    http.get(card, { context: context() }).subscribe(() => {
      http.get(`${card}/next`, { context: context() }).subscribe();
    });
    backend.expectOne(card).flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush(rotated);
    backend.expectOne(card).flush({ ok: true });
    backend.expectOne(`${card}/next`).flush(null, unauthorized);
    backend.expectOne(refreshUrl).flush({ ...rotated, accessToken: 'third-token' });
    const replay = backend.expectOne(`${card}/next`);
    expect(replay.request.headers.get('Authorization')).toBe('Bearer third-token');
    replay.flush(null);
    backend.expectNone(refreshUrl);
  });

  it('keeps replay limits independent for subscriptions sharing one observable and context', () => {
    const operation = http.get(card, { context: context() });
    let results = 0;
    operation.subscribe(() => results++);
    operation.subscribe(() => results++);
    const first = backend.match(card);
    expect(first).toHaveLength(2);
    first[0].flush(null, unauthorized);
    const refresh = backend.expectOne(refreshUrl);
    first[1].flush(null, unauthorized);
    refresh.flush(rotated);
    const replays = backend.match(card);
    expect(replays).toHaveLength(2);
    replays.forEach((request) => request.flush({ ok: true }));
    expect(results).toBe(2);
    backend.expectNone(refreshUrl);
  });
});

describe('non-HTTP errors during protected request', () => {
  it('does not recover an ordinary error that has a status property', () => {
    const fake = { status: 401 };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withInterceptors([
            tokenRefreshInterceptor,
            accessTokenInterceptor,
            () => throwError(() => fake),
          ]),
        ),
        provideHttpClientTesting(),
        { provide: RuntimeConfigService, useValue: { value: { tenantSlug: 'test' } } },
      ],
    });
    const store = TestBed.inject(SessionStore);
    store.establish(
      { accessToken: 'synthetic', refreshToken: 'synthetic', tokenType: 'Bearer', expiresIn: 60 },
      Date.now(),
    );
    let error: unknown;
    TestBed.inject(HttpClient)
      .get(apiConfiguration.cardServiceBaseUrl, {
        context: new HttpContext().set(REQUIRES_AUTH, true),
      })
      .subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toBe(fake);
    TestBed.inject(HttpTestingController).verify();
  });
});
