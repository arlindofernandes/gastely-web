import {
  HttpBackend,
  HttpErrorResponse,
  HttpInterceptorFn,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { throwError } from 'rxjs';

import { appConfig } from '../../app.config';
import { validateRuntimeConfig } from './runtime-config';
import { RuntimeConfigService } from './runtime-config.service';

describe('runtime configuration validation', () => {
  it('preserves the configured slug, ignores extra properties and freezes the result', () => {
    const result = validateRuntimeConfig({ tenantSlug: ' gastely ', extra: 'ignored' });
    expect(result).toEqual({ tenantSlug: ' gastely ' });
    expect(Object.isFrozen(result)).toBe(true);
    expect(() => Reflect.set(result, 'tenantSlug', 'other')).not.toThrow();
    expect(result.tenantSlug).toBe(' gastely ');
  });

  it.each([
    null,
    undefined,
    [],
    'text',
    1,
    false,
    {},
    { tenantSlug: null },
    { tenantSlug: 1 },
    { tenantSlug: '' },
    { tenantSlug: '  \t' },
  ])('rejects invalid configuration %#', (value) =>
    expect(() => validateRuntimeConfig(value)).toThrow('Invalid runtime configuration'),
  );
});

describe('RuntimeConfigService', () => {
  let service: RuntimeConfigService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(RuntimeConfigService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('loads once, bypasses interceptors and exposes immutable configuration only after initialization', async () => {
    expect(() => service.value).toThrow('Runtime configuration has not been initialized');
    const first = service.load();
    expect(service.load()).toBe(first);
    const request = http.expectOne('config.json');
    expect(request.request.method).toBe('GET');
    expect(request.request.headers.get('Cache-Control')).toBe('no-cache');
    request.flush({ tenantSlug: 'gastely' });
    await first;
    expect(service.value).toEqual({ tenantSlug: 'gastely' });
    expect(Object.isFrozen(service.value)).toBe(true);
    await service.load();
  });

  it.each([404, 500])('rejects HTTP %i without fallback or retry', async (status) => {
    const result = service.load();
    const rejected = expect(result).rejects.toBeInstanceOf(HttpErrorResponse);
    http.expectOne('config.json').flush(null, { status, statusText: 'Error' });
    await rejected;
    expect(() => service.value).toThrow();
    expect(service.load()).toBe(result);
  });

  it('rejects a network failure', async () => {
    const result = service.load();
    const rejected = expect(result).rejects.toBeInstanceOf(HttpErrorResponse);
    http.expectOne('config.json').error(new ProgressEvent('error'));
    await rejected;
    expect(() => service.value).toThrow();
  });

  it.each([null, '<html>unexpected</html>', {}, { tenantSlug: ' ' }])(
    'rejects invalid HTTP response %#',
    async (body) => {
      const result = service.load();
      const rejected = expect(result).rejects.toThrow('Invalid runtime configuration');
      http.expectOne('config.json').flush(body);
      await rejected;
      expect(() => service.value).toThrow();
    },
  );

  it('times out without waiting in real time', async () => {
    vi.useFakeTimers();
    const result = service.load();
    const rejected = expect(result).rejects.toMatchObject({ name: 'TimeoutError' });
    const request = http.expectOne('config.json');
    await vi.advanceTimersByTimeAsync(5000);
    await rejected;
    expect(request.cancelled).toBe(true);
    expect(() => service.value).toThrow();
  });
});

describe('JSON parsing failure', () => {
  it('propagates an HTTP backend parse error without initializing', async () => {
    const parseError = new HttpErrorResponse({
      status: 200,
      error: { error: new SyntaxError('Invalid JSON') },
    });
    TestBed.configureTestingModule({
      providers: [
        { provide: HttpBackend, useValue: { handle: () => throwError(() => parseError) } },
      ],
    });
    const service = TestBed.inject(RuntimeConfigService);
    await expect(service.load()).rejects.toBe(parseError);
    expect(() => service.value).toThrow();
  });
});

describe('interceptor isolation', () => {
  it('loads configuration without running application interceptors', async () => {
    const interceptor = vi.fn<HttpInterceptorFn>((request, next) => next(request));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([interceptor])), provideHttpClientTesting()],
    });
    const result = TestBed.inject(RuntimeConfigService).load();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('config.json').flush({ tenantSlug: 'gastely' });
    await result;
    expect(interceptor).not.toHaveBeenCalled();
    http.verify();
  });
});

describe('application initializer', () => {
  it('waits for a valid configuration before completing initialization', async () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    const status = TestBed.inject(ApplicationInitStatus);
    const http = TestBed.inject(HttpTestingController);
    expect(status.done).toBe(false);
    http.expectOne('config.json').flush({ tenantSlug: 'gastely' });
    await status.donePromise;
    expect(status.done).toBe(true);
    expect(TestBed.inject(RuntimeConfigService).value.tenantSlug).toBe('gastely');
    http.verify();
  });

  it('rejects application initialization if configuration cannot be loaded', async () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });
    const status = TestBed.inject(ApplicationInitStatus);
    const rejected = expect(status.donePromise).rejects.toBeInstanceOf(HttpErrorResponse);
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('config.json').flush(null, { status: 404, statusText: 'Not Found' });
    await rejected;
    expect(status.done).toBe(false);
    expect(() => TestBed.inject(RuntimeConfigService).value).toThrow();
    http.verify();
  });
});
