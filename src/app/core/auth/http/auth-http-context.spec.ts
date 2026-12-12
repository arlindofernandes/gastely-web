import { HttpContext, HttpRequest } from '@angular/common/http';
import { describe, expect, it } from 'vitest';

import { REQUIRES_AUTH } from './auth-http-context';

describe('REQUIRES_AUTH', () => {
  it('defaults to false and supports explicit true and false', () => {
    const context = new HttpContext();
    expect(context.get(REQUIRES_AUTH)).toBe(false);
    context.set(REQUIRES_AUTH, true);
    expect(context.get(REQUIRES_AUTH)).toBe(true);
    context.set(REQUIRES_AUTH, false);
    expect(context.get(REQUIRES_AUTH)).toBe(false);
  });

  it('keeps distinct contexts independent', () => {
    const marked = new HttpContext().set(REQUIRES_AUTH, true);
    const other = new HttpContext();
    expect(marked.get(REQUIRES_AUTH)).toBe(true);
    expect(other.get(REQUIRES_AUTH)).toBe(false);
  });

  it('is available through an HTTP request context', () => {
    const context = new HttpContext().set(REQUIRES_AUTH, true);
    const request = new HttpRequest('GET', '/api/card-service', { context });
    expect(request.context.get(REQUIRES_AUTH)).toBe(true);
  });
});
