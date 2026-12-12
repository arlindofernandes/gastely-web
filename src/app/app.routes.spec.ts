import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { defer, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from './app.routes';
import { AuthService } from './core/auth/services/auth.service';
import { Login } from './features/auth/pages/login/login';
import { Home } from './features/home/pages/home/home';

describe('authentication navigation', () => {
  let harness: RouterTestingHarness;
  let router: Router;
  const hasSession = signal(false);
  const auth = {
    hasSession: hasSession.asReadonly(),
    isLoggingIn: signal(false).asReadonly(),
    login: vi.fn(() =>
      defer(() => {
        hasSession.set(true);
        return of(undefined);
      }),
    ),
  };

  beforeEach(async () => {
    hasSession.set(false);
    auth.login.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  it.each(['/', '/app'])('redirects %s without a session to login', async (url) => {
    await harness.navigateByUrl(url, Login);
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe('/app');
  });

  it('preserves the requested app query on the login redirect', async () => {
    await harness.navigateByUrl('/app?tab=overview', Login);
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe('/app?tab=overview');
  });

  it('redirects guests from unknown paths without a loop', async () => {
    await harness.navigateByUrl('/unknown', Login);
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe('/app');
  });

  it('redirects an existing session from login to the protected home', async () => {
    hasSession.set(true);
    await harness.navigateByUrl('/login', Home);
    expect(router.url).toBe('/app');
  });

  it('allows an existing session to visit the protected home', async () => {
    hasSession.set(true);
    await harness.navigateByUrl('/app', Home);
    expect(router.url).toBe('/app');
  });

  it.each([
    ['/app?tab=overview', '/app?tab=overview'],
    ['https://example.com', '/app'],
    ['/app/cards?page=2', '/app?page=2'],
  ])('navigates safely after login with returnUrl %s', async (returnUrl, expected) => {
    await harness.navigateByUrl(`/login?returnUrl=${encodeURIComponent(returnUrl)}`, Login);
    const page = harness.routeNativeElement as HTMLElement;
    const email = page.querySelector<HTMLInputElement>('input[formControlName="email"]')!;
    const password = page.querySelector<HTMLInputElement>('input[formControlName="password"]')!;
    email.value = 'person@example.com';
    email.dispatchEvent(new Event('input'));
    password.value = 'test';
    password.dispatchEvent(new Event('input'));
    page
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await harness.fixture.whenStable();
    expect(router.url).toBe(expected);
    expect(harness.routeNativeElement?.textContent).toContain('área autenticada');
  });
});
