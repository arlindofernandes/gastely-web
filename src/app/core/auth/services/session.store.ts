import { computed, Injectable, signal } from '@angular/core';

import { Session } from '../models/session.models';
import { createSession } from './session.factory';

/** Opaque identity for coordinating authentication operations, not for UI state. */
export type SessionRevision = symbol;

@Injectable({ providedIn: 'root' })
export class SessionStore {
  private readonly state = signal<{
    readonly session: Session | null;
    readonly revision: SessionRevision;
  }>({
    session: null,
    revision: Symbol(),
  });

  /** Indicates local session presence, not server-side token validity. */
  readonly hasSession = computed(() => this.state().session !== null);
  readonly accessToken = computed(() => this.state().session?.accessToken ?? null);

  /** For authentication orchestration only. */
  getRevision(): SessionRevision {
    return this.state().revision;
  }

  isCurrentRevision(revision: SessionRevision): boolean {
    return this.state().revision === revision;
  }

  /** requestStartedAt is captured immediately before the authentication request. */
  establish(response: unknown, requestStartedAt: number): void {
    const session = createSession(response, requestStartedAt);
    this.state.set({ session, revision: Symbol() });
  }

  establishIfCurrent(
    revision: SessionRevision,
    response: unknown,
    requestStartedAt: number,
  ): boolean {
    if (!this.isCurrentRevision(revision)) return false;
    const session = createSession(response, requestStartedAt);
    if (!this.isCurrentRevision(revision)) return false;
    this.state.set({ session, revision: Symbol() });
    return true;
  }

  /** For authentication orchestration only; do not expose to UI components. */
  getRefreshToken(): string | null {
    return this.state().session?.refreshToken ?? null;
  }

  isAccessTokenUsable(now: number): boolean {
    const session = this.state().session;
    return (
      session !== null &&
      Number.isSafeInteger(now) &&
      now >= 0 &&
      now < session.accessTokenExpiresAt
    );
  }

  clear(): void {
    this.state.set({ session: null, revision: Symbol() });
  }

  clearIfCurrent(revision: SessionRevision): boolean {
    if (!this.isCurrentRevision(revision)) return false;
    this.clear();
    return true;
  }
}
