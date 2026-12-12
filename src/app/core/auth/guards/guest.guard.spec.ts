import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../services/auth.service';
import { SessionStore } from '../services/session.store';
import { guestGuard } from './guest.guard';

@Component({ template: '', changeDetection: ChangeDetectionStrategy.OnPush })
class TestPage {}

describe('guestGuard', () => {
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
          { path: 'login', component: TestPage, canActivate: [guestGuard] },
          { path: 'app', component: TestPage },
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

  it('allows navigation without a session', async () => {
    await harness.navigateByUrl('/login', TestPage);
    expect(router.url).toBe('/login');
  });

  it('redirects an existing session to the application', async () => {
    store.establish(response, Date.now());
    await harness.navigateByUrl('/login?returnUrl=%2Fother', TestPage);
    expect(router.url).toBe('/app');
  });

  it('redirects even when the access token has expired', async () => {
    store.establish({ ...response, expiresIn: 0 }, Date.now());
    expect(store.isAccessTokenUsable(Date.now())).toBe(false);
    await harness.navigateByUrl('/login', TestPage);
    expect(router.url).toBe('/app');
  });

  it('allows navigation after the session is removed', async () => {
    store.establish(response, Date.now());
    await harness.navigateByUrl('/login', TestPage);
    expect(router.url).toBe('/app');
    store.clear();
    await harness.navigateByUrl('/login', TestPage);
    expect(router.url).toBe('/login');
  });
});
