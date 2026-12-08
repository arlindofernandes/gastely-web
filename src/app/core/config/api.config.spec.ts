import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { appConfig } from '../../app.config';
import { apiConfiguration } from './api.config';

describe('application infrastructure', () => {
  it('provides HttpClient and exposes relative API prefixes', () => {
    TestBed.configureTestingModule({ providers: appConfig.providers });

    expect(TestBed.inject(HttpClient)).toBeTruthy();
    expect(apiConfiguration.authServiceBaseUrl).toBe('/api/auth-service');
    expect(apiConfiguration.cardServiceBaseUrl).toBe('/api/card-service');
  });
});
