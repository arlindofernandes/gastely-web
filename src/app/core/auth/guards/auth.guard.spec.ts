import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../services/auth.service';
import { SessionStore } from '../services/session.store';
import { authGuard } from './auth.guard';

@Component({ template: '', changeDetection: ChangeDetectionStrategy.OnPush })
class TestPage {}

describe('authGuard', () => {
  let harness: RouterTestingHarness;
  let store: SessionStore;
  let router: Router;
  let auth: AuthService;
  const response = {
    accessToken: 'test-access-token',
    refreshToken: 'test-refresh-token',
    tokenType: 'Bearer',
    expiresIn: 60,
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'app', component: TestPage, canActivate: [authGuard] },
          { path: 'login', component: TestPage },
        ]),
      ],
    });
    store = TestBed.inject(SessionStore);
    router = TestBed.inject(Router);
    auth = TestBed.inject(AuthService);
    vi.spyOn(auth, 'login');
    vi.spyOn(auth, 'logout');
    vi.spyOn(auth, 'refresh');
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    expect(auth.login).not.toHaveBeenCalled();
    expect(auth.logout).not.toHaveBeenCalled();
    expect(auth.refresh).not.toHaveBeenCalled();
    TestBed.inject(HttpTestingController).verify();
  });

  it('allows navigation with a local session', async () => {
    store.establish(response, Date.now());
    await harness.navigateByUrl('/app', TestPage);
    expect(router.url).toBe('/app');
  });

  it('redirects to login and preserves the requested URL including query parameters', async () => {
    await harness.navigateByUrl('/app?tab=cards&sort=recent', TestPage);
    const url = router.parseUrl(router.url);
    expect(url.root.children['primary'].segments.map((segment) => segment.path)).toEqual(['login']);
    expect(url.queryParams['returnUrl']).toBe('/app?tab=cards&sort=recent');
  });

  it('allows a session with an expired access token', async () => {
    store.establish({ ...response, expiresIn: 0 }, Date.now());
    expect(store.isAccessTokenUsable(Date.now())).toBe(false);
    await harness.navigateByUrl('/app', TestPage);
    expect(router.url).toBe('/app');
  });

  it('reflects session removal on a subsequent navigation', async () => {
    store.establish(response, Date.now());
    await harness.navigateByUrl('/app', TestPage);
    store.clear();
    await harness.navigateByUrl('/login', TestPage);
    await harness.navigateByUrl('/app?tab=after', TestPage);
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe('/app?tab=after');
  });
});
