import { computed, Injectable, signal } from '@angular/core';

import { Session } from '../models/session.models';
import { createSession } from './session.factory';

@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly session = signal<Session | null>(null);

  /** Indicates local session presence, not server-side token validity. */
  readonly hasSession = computed(() => this.session() !== null);
  readonly accessToken = computed(() => this.session()?.accessToken ?? null);

  /** requestStartedAt is captured immediately before the authentication request. */
  establish(response: unknown, requestStartedAt: number): void {
    this.session.set(createSession(response, requestStartedAt));
  }

  /** For authentication orchestration only; do not expose to UI components. */
  getRefreshToken(): string | null {
    return this.session()?.refreshToken ?? null;
  }

  isAccessTokenUsable(now: number): boolean {
    const session = this.session();
    return (
      session !== null &&
      Number.isSafeInteger(now) &&
      now >= 0 &&
      now < session.accessTokenExpiresAt
    );
  }

  clear(): void {
    this.session.set(null);
  }
}
