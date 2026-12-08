import { provideHttpClient, HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { apiConfiguration } from '../../config/api.config';
import { AuthResponse } from '../models/auth.models';
import { AuthApiService } from './auth-api.service';

describe('AuthApiService', () => {
  let service: AuthApiService;
  let http: HttpTestingController;
  const baseUrl = apiConfiguration.authServiceBaseUrl;
  const loginRequest = {
    tenantSlug: 'test-tenant',
    email: 'test@example.com',
    password: 'test-password',
  };
  const refreshRequest = { refreshToken: 'test-refresh-token' };
  const response: AuthResponse = {
    accessToken: 'test-access-token',
    refreshToken: 'new-test-refresh-token',
    tokenType: 'Bearer',
    expiresIn: 123,
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AuthApiService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('posts login credentials and returns the response without an authorization header', () => {
    let result: AuthResponse | undefined;
    service.login(loginRequest).subscribe((value) => (result = value));
    const request = http.expectOne(`${baseUrl}/auth/login`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(loginRequest);
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush(response);
    expect(result).toEqual(response);
  });

  it('posts the refresh token and returns the rotated response without an authorization header', () => {
    let result: AuthResponse | undefined;
    service.refresh(refreshRequest).subscribe((value) => (result = value));
    const request = http.expectOne(`${baseUrl}/auth/refresh`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(refreshRequest);
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush(response);
    expect(result).toEqual(response);
  });

  it('posts logout with a bearer token and accepts an empty response', () => {
    let completed = false;
    service
      .logout('test-access-token', refreshRequest)
      .subscribe({ complete: () => (completed = true) });
    const request = http.expectOne(`${baseUrl}/auth/logout`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual(refreshRequest);
    expect(request.request.headers.get('Authorization')).toBe('Bearer test-access-token');
    request.flush(null, { status: 200, statusText: 'OK' });
    expect(completed).toBe(true);
  });

  it.each([400, 401, 429, 500])(
    'propagates HTTP %i without retrying or replacing the error',
    (status) => {
      let error: HttpErrorResponse | undefined;
      service
        .login(loginRequest)
        .subscribe({ error: (value: HttpErrorResponse) => (error = value) });
      const request = http.expectOne(`${baseUrl}/auth/login`);
      const body = { message: 'synthetic error' };
      request.flush(body, { status, statusText: 'Error' });
      expect(error).toBeInstanceOf(HttpErrorResponse);
      expect(error?.status).toBe(status);
      expect(error?.error).toEqual(body);
    },
  );

  it.each(['refresh', 'logout'] as const)('propagates errors from %s', (operation) => {
    let error: HttpErrorResponse | undefined;
    const observer = { error: (value: HttpErrorResponse) => (error = value) };
    if (operation === 'refresh') {
      service.refresh(refreshRequest).subscribe(observer);
    } else {
      service.logout('test-access-token', refreshRequest).subscribe(observer);
    }
    http
      .expectOne(`${baseUrl}/auth/${operation}`)
      .flush(null, { status: 401, statusText: 'Unauthorized' });
    expect(error?.status).toBe(401);
  });
});
