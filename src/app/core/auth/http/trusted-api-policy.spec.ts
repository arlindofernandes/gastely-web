import { describe, expect, it } from 'vitest';

import { apiConfiguration } from '../../config/api.config';
import { isTrustedApiUrl } from './trusted-api-policy';

const card = apiConfiguration.cardServiceBaseUrl;
const auth = apiConfiguration.authServiceBaseUrl;

describe('isTrustedApiUrl', () => {
  it.each([
    card,
    `${card}/`,
    `${card}/cards`,
    `${card}/api/cards/123`,
    `${card}/api/cards?name=credit%20card&page=1`,
    `${card}?q=${card}`,
  ])('accepts an unambiguous Card Service URL: %s', (url) => {
    expect(isTrustedApiUrl(url)).toBe(true);
  });

  it.each([
    `${card}-other/cards`,
    `${card}2`,
    '/api/card',
    `${auth}/auth/login`,
    `${auth}/auth/refresh`,
    `${auth}/auth/logout`,
    `${auth}/.well-known/jwks.json`,
    'config.json',
    '/config.json',
    `https://example.com${card}/cards`,
    `http://localhost:4200${card}/cards`,
    `//example.com${card}/cards`,
    `/other?next=${card}/cards`,
    `/other#${card}/cards`,
    `${card}#fragment`,
    `${card}/../auth-service/auth/login`,
    `${card}/./cards`,
    `${card}/%2e%2e/auth-service`,
    `${card}/%252e%252e/auth-service`,
    `${card}%2fcards`,
    `${card}/cards%5c..%5cauth-service`,
    `${card}\\cards`,
    `${card}/cards?next=\\evil`,
    `${card}//cards`,
    `${card}/cards\n`,
    `${card}/cards?x=\tvalue`,
    ` ${card}/cards`,
    `${card}/cards?name=credit card`,
    `${card}/cards?invalid=%2`,
    `${card}/café`,
    '',
    '?next=/api/card-service',
    'not a URL',
  ])('rejects an untrusted or ambiguous URL: %s', (url) => {
    expect(isTrustedApiUrl(url)).toBe(false);
  });
});
