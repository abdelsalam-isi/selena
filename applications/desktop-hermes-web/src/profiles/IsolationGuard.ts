// Isolation guard — refuses any data query without a scope, or outside the
// current profile (PLAN.md §11.4/§11.5). Client-side only: the BFF enforces
// the same rule server-side with 403 fail-closed, so a bypassed guard still
// cannot read another profile's data. The guard exists to fail fast and to
// make scope violations visible in the UI instead of silent.

import type { ProfileScope } from "./ProfileScope";

export class IsolationError extends Error {
  readonly code = "isolation_violation";

  constructor(message: string) {
    super(message);
    this.name = "IsolationError";
  }
}

/** A data request that must carry a profile scope. */
export interface ScopedRequest {
  /** Scope the caller claims the data belongs to. */
  requestedScope: ProfileScope | null | undefined;
  /** Profile the current session is allowed to see. */
  currentProfileId: string | null | undefined;
  /** Human-readable label for the error (never includes secrets). */
  label: string;
}

/**
 * Require a scope and require it to equal the current profile.
 * Throws IsolationError on: missing scope, missing current profile, or mismatch.
 */
export function requireOwnScope(request: ScopedRequest): ProfileScope {
  if (!request.currentProfileId) {
    throw new IsolationError(`No active profile for ${request.label}`);
  }
  if (!request.requestedScope || !request.requestedScope.profileId) {
    throw new IsolationError(`Missing profile scope for ${request.label}`);
  }
  if (request.requestedScope.profileId !== request.currentProfileId) {
    throw new IsolationError(`Profile scope mismatch for ${request.label}`);
  }
  return request.requestedScope;
}

/**
 * Require a scope object (used by WS calls, which carry the Hermes profile
 * name as the scope segment). The Hermes name alone is NOT proof of
 * ownership — the BFF re-checks ownership server-side.
 */
export function requireScope(scope: ProfileScope | null | undefined, label: string): ProfileScope {
  if (!scope || !scope.profileId || !scope.hermesProfile) {
    throw new IsolationError(`Missing profile scope for ${label}`);
  }
  return scope;
}

/** True when the requested profile is exactly the current one. */
export function isOwnProfile(
  requestedProfileId: string | null | undefined,
  currentProfileId: string | null | undefined,
): boolean {
  return !!requestedProfileId && !!currentProfileId && requestedProfileId === currentProfileId;
}
