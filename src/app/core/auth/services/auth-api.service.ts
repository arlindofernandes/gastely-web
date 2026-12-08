import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';

import { apiConfiguration } from '../../config/api.config';
import { AuthResponse, LoginRequest, RefreshRequest } from '../models/auth.models';

@Injectable({ providedIn: 'root' })
export class AuthApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = apiConfiguration.authServiceBaseUrl;

  login(request: LoginRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.baseUrl}/auth/login`, request);
  }

  refresh(request: RefreshRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.baseUrl}/auth/refresh`, request);
  }

  logout(accessToken: string, request: RefreshRequest): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/auth/logout`, request, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  }
}
