// Data scope for one profile (PLAN.md §11.2). Every data query carries its
// profile scope; a query without a scope is refused, never answered from a
// default. The BFF enforces the same rule server-side — this is the
// client-side mirror so the UI fails fast instead of sending a bad request.

import type { UiProfile } from "./ProfileStore";

export interface ProfileScope {
  /** UI profile id (owns the data). */
  profileId: string;
  /** Hermes profile name the gateway answers for (the `/p/<profile>/` segment). */
  hermesProfile: string;
}

export function scopeFor(profile: UiProfile): ProfileScope {
  return { profileId: profile.id, hermesProfile: profile.hermesProfile };
}

/** The mandatory `/p/<profile>/` prefix for a gateway REST path. */
export function scopedRestPath(scope: ProfileScope, gatewayPath: string): string {
  const clean = gatewayPath.startsWith("/") ? gatewayPath : `/${gatewayPath}`;
  return `/p/${encodeURIComponent(scope.hermesProfile)}${clean}`;
}

/** Validate a raw path segment that claims to be a profile scope. */
export function isValidScopeSegment(value: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
}

/**
 * Resolve the scope a WS call must carry. Returns null when the profile is
 * missing — callers must treat null as "refuse", never as "use default".
 */
export function resolveScope(profile: UiProfile | null | undefined): ProfileScope | null {
  if (!profile) return null;
  return scopeFor(profile);
}
