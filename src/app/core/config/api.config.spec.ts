import { HttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { appConfig } from '../../app.config';
import { apiConfiguration } from './api.config';
import { RuntimeConfigService } from './runtime-config.service';

describe('application infrastructure', () => {
  it('provides HttpClient and exposes relative API prefixes', async () => {
    TestBed.configureTestingModule({
      providers: [...appConfig.providers, provideHttpClientTesting()],
    });

    expect(TestBed.inject(HttpClient)).toBeTruthy();
    expect(apiConfiguration.authServiceBaseUrl).toBe('/api/auth-service');
    expect(apiConfiguration.cardServiceBaseUrl).toBe('/api/card-service');
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('config.json').flush({ tenantSlug: 'gastely' });
    await TestBed.inject(RuntimeConfigService).load();
    http.verify();
  });
});
