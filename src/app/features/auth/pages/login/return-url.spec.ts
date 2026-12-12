import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { safeReturnUrl } from './return-url';

describe('safeReturnUrl', () => {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const router = TestBed.inject(Router);

  it.each(['/app', '/app?tab=overview', '/app/cards', '/app/cards?page=2', '/app?q=hello%20world'])(
    'accepts %s',
    (url) => expect(router.serializeUrl(safeReturnUrl(router, url))).toBe(url),
  );

  it.each([
    null,
    '',
    '/login',
    '/application',
    '/app-other',
    'https://example.com/app',
    '//example.com/app',
    'javascript:alert(1)',
    '/app/../login',
    '/app/%2e%2e/login',
    '/app/%2fadmin',
    '/app//cards',
    '/app\\cards',
    '/app(cards:other)',
    '/app;key=value',
    '/app#section',
    '/app?x=%zz',
    '/app?x=%0a',
    '/app?x=%5c',
    '/app?x=%ff',
    '/app\n',
  ])('falls back for %s', (url) => {
    expect(router.serializeUrl(safeReturnUrl(router, url))).toBe('/app');
  });
});
