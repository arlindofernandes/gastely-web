import {
  HttpClient,
  HttpContext,
  HttpErrorResponse,
  HttpHeaders,
  HttpParams,
  HttpRequest,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appConfig } from '../../../app.config';
import { apiConfiguration } from '../../config/api.config';
import { RuntimeConfigService } from '../../config/runtime-config.service';
import { REQUIRES_AUTH } from '../http/auth-http-context';
import { AuthApiService } from '../services/auth-api.service';
import { SessionStore } from '../services/session.store';
import { accessTokenInterceptor, HttpAuthenticationError } from './access-token.interceptor';

describe('accessTokenInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let store: SessionStore;
  const now = 1_700_000_000_000;
  const cardUrl = `${apiConfiguration.cardServiceBaseUrl}/example`;
  const authUrl = apiConfiguration.authServiceBaseUrl;
  const session = {
    accessToken: 'synthetic-access',
    refreshToken: 'synthetic-refresh',
    tokenType: 'Bearer',
    expiresIn: 60,
  } as const;
  const protectedContext = () => new HttpContext().set(REQUIRES_AUTH, true);

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([accessTokenInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    store = TestBed.inject(SessionStore);
    vi.spyOn(Date, 'now').mockReturnValue(now);
  });

  afterEach(() => {
    try {
      backend.verify();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it.each([
    ['default external', 'https://example.com/resource', undefined],
    ['default card', cardUrl, undefined],
    ['explicit false', cardUrl, new HttpContext().set(REQUIRES_AUTH, false)],
  ])('forwards %s unchanged without inspecting the session', (_label, url, context) => {
    const usable = vi.spyOn(store, 'isAccessTokenUsable');
    const read = vi.spyOn(store, 'accessToken');
    const original = new HttpRequest(
      'POST',
      url,
      { value: 1 },
      {
        context,
        headers: new HttpHeaders({ Authorization: 'Custom explicit', 'X-Test': 'preserved' }),
      },
    );
    http.request(original).subscribe();
    const forwarded = backend.expectOne(url);
    expect(forwarded.request).toBe(original);
    expect(forwarded.request.headers.get('Authorization')).toBe('Custom explicit');
    expect(forwarded.request.headers.get('X-Test')).toBe('preserved');
    expect(usable).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    forwarded.flush(null);
  });

  it('adds the current token to a cloned request and preserves the other request data', () => {
    store.establish(session, now);
    const params = new HttpParams().set('name', 'credit card').set('page', '1');
    const body = { synthetic: true };
    const original = new HttpRequest('POST', `${cardUrl}?sort=created`, body, {
      context: protectedContext(),
      params,
      headers: new HttpHeaders({ 'X-Test': 'preserved' }),
    });
    http.request(original).subscribe();
    const sent = backend.expectOne(`${cardUrl}?sort=created&name=credit%20card&page=1`);
    expect(sent.request).not.toBe(original);
    expect(original.headers.has('Authorization')).toBe(false);
    expect(sent.request.headers.get('Authorization')).toBe('Bearer synthetic-access');
    expect(sent.request.headers.get('X-Test')).toBe('preserved');
    expect(sent.request.method).toBe('POST');
    expect(sent.request.body).toBe(body);
    expect(sent.request.params.get('name')).toBe('credit card');
    sent.flush(null);
  });

  it('uses the token from the current session after replacement', () => {
    store.establish(session, now);
    store.establish({ ...session, accessToken: 'replacement' }, now);
    http.get(cardUrl, { context: protectedContext() }).subscribe();
    const request = backend.expectOne(cardUrl);
    expect(request.request.headers.get('Authorization')).toBe('Bearer replacement');
    request.flush(null);
  });

  it('does not add authorization to an unmarked Card Service request', () => {
    store.establish(session, now);
    http.get(cardUrl).subscribe();
    const request = backend.expectOne(cardUrl);
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush(null);
  });

  it('validates parameters appended by a custom HttpParams encoder', () => {
    store.establish(session, now);
    const codec = {
      encodeKey: (value: string) => value,
      encodeValue: (value: string) => value,
      decodeKey: (value: string) => value,
      decodeValue: (value: string) => value,
    };
    const params = new HttpParams({ encoder: codec }).set('next', 'invalid#fragment');
    let error: unknown;
    http.get(cardUrl, { context: protectedContext(), params }).subscribe({
      error: (value: unknown) => (error = value),
    });
    expect(error).toMatchObject({ code: 'untrusted-api-url' });
    backend.expectNone(() => true);
  });

  it.each([
    `https://example.com${cardUrl}`,
    `http://localhost:4200${cardUrl}`,
    `//example.com${cardUrl}`,
    `${apiConfiguration.cardServiceBaseUrl}-other/example`,
    `${apiConfiguration.cardServiceBaseUrl}/../auth-service/auth/login`,
    `${authUrl}/auth/login`,
    `${cardUrl}#fragment`,
  ])('rejects untrusted URL without touching the session: %s', (url) => {
    store.establish(session, now);
    const revision = store.getRevision();
    const read = vi.spyOn(store, 'accessToken');
    let error: unknown;
    http
      .get(url, { context: protectedContext() })
      .subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toBeInstanceOf(HttpAuthenticationError);
    expect(error).toMatchObject({ code: 'untrusted-api-url' });
    expect(read).not.toHaveBeenCalled();
    expect(store.isCurrentRevision(revision)).toBe(true);
    backend.expectNone(url);
  });

  it.each(['Authorization', 'authorization', 'AUTHORIZATION'])(
    'rejects an existing %s header without reading or clearing the session',
    (header) => {
      store.establish(session, now);
      const revision = store.getRevision();
      const read = vi.spyOn(store, 'accessToken');
      let error: unknown;
      http
        .get(cardUrl, { context: protectedContext(), headers: { [header]: 'Existing value' } })
        .subscribe({ error: (value: unknown) => (error = value) });
      expect(error).toMatchObject({ code: 'authorization-header-conflict' });
      expect(read).not.toHaveBeenCalled();
      expect(store.isCurrentRevision(revision)).toBe(true);
      backend.expectNone(cardUrl);
    },
  );

  it('rejects a missing session without making a request', () => {
    const revision = store.getRevision();
    let error: unknown;
    http
      .get(cardUrl, { context: protectedContext() })
      .subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toMatchObject({ code: 'no-session' });
    expect(store.isCurrentRevision(revision)).toBe(true);
    backend.expectNone(cardUrl);
  });

  it.each([
    ['expired', 60, now + 60_001],
    ['at expiry', 60, now + 60_000],
    ['zero lifetime', 0, now],
  ])('rejects an unusable token: %s', (_label, expiresIn, currentTime) => {
    store.establish({ ...session, expiresIn }, now);
    const revision = store.getRevision();
    vi.mocked(Date.now).mockReturnValue(currentTime);
    let error: unknown;
    http
      .get(cardUrl, { context: protectedContext() })
      .subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toMatchObject({ code: 'access-token-unusable' });
    expect(store.isCurrentRevision(revision)).toBe(true);
    expect(store.accessToken()).toBe(session.accessToken);
    backend.expectNone(cardUrl);
  });

  it('allows the last millisecond before expiry', () => {
    store.establish(session, now);
    vi.mocked(Date.now).mockReturnValue(now + 59_999);
    http.get(cardUrl, { context: protectedContext() }).subscribe();
    const request = backend.expectOne(cardUrl);
    expect(request.request.headers.get('Authorization')).toBe('Bearer synthetic-access');
    request.flush(null);
  });

  it.each([401, 403])('propagates HTTP %i without retry or refresh', (status) => {
    store.establish(session, now);
    const revision = store.getRevision();
    let error: HttpErrorResponse | undefined;
    http
      .get(cardUrl, { context: protectedContext() })
      .subscribe({ error: (value: HttpErrorResponse) => (error = value) });
    const body = { code: 'synthetic-error' };
    backend.expectOne(cardUrl).flush(body, { status, statusText: 'Error' });
    expect(error?.status).toBe(status);
    expect(error?.error).toEqual(body);
    expect(store.isCurrentRevision(revision)).toBe(true);
    backend.expectNone(cardUrl);
    backend.expectNone(`${authUrl}/auth/refresh`);
  });

  it('propagates network failure without retry or refresh', () => {
    store.establish(session, now);
    let error: HttpErrorResponse | undefined;
    http
      .get(cardUrl, { context: protectedContext() })
      .subscribe({ error: (value: HttpErrorResponse) => (error = value) });
    const network = new ProgressEvent('error');
    backend.expectOne(cardUrl).error(network);
    expect(error?.error).toBe(network);
    expect(error?.status).toBe(0);
    backend.expectNone(cardUrl);
    backend.expectNone(`${authUrl}/auth/refresh`);
  });

  it('leaves authentication API requests and the explicit logout header unchanged', () => {
    store.establish(session, now);
    const api = TestBed.inject(AuthApiService);
    api.login({ tenantSlug: 'test', email: 'test@example.com', password: 'synthetic' }).subscribe();
    api.refresh({ refreshToken: 'synthetic-refresh' }).subscribe();
    api.logout('explicit-token', { refreshToken: 'synthetic-refresh' }).subscribe();
    const login = backend.expectOne(`${authUrl}/auth/login`);
    const refresh = backend.expectOne(`${authUrl}/auth/refresh`);
    const logout = backend.expectOne(`${authUrl}/auth/logout`);
    expect(login.request.headers.has('Authorization')).toBe(false);
    expect(refresh.request.headers.has('Authorization')).toBe(false);
    expect(logout.request.headers.get('Authorization')).toBe('Bearer explicit-token');
    login.flush(session);
    refresh.flush(session);
    logout.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('loads runtime configuration through HttpBackend with the interceptor registered', async () => {
    const result = TestBed.inject(RuntimeConfigService).load();
    const request = backend.expectOne('config.json');
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({ tenantSlug: 'gastely' });
    await result;
    expect(TestBed.inject(RuntimeConfigService).value.tenantSlug).toBe('gastely');
  });
});

describe('application interceptor registration', () => {
  it('rejects a marked request without a session using the application providers', () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpClient);
    const backend = TestBed.inject(HttpTestingController);
    backend.expectOne('config.json').flush({ tenantSlug: 'gastely' });
    let error: unknown;
    http
      .get(apiConfiguration.cardServiceBaseUrl, {
        context: new HttpContext().set(REQUIRES_AUTH, true),
      })
      .subscribe({ error: (value: unknown) => (error = value) });
    expect(error).toMatchObject({ code: 'no-session' });
    backend.expectNone(apiConfiguration.cardServiceBaseUrl);
    backend.verify();
  });
});
