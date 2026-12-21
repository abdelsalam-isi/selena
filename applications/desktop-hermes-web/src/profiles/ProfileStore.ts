// Profile identity — created and managed INSIDE this UI, never in Hermes
// (PLAN.md §11.1). A UI profile maps 1:1 to one Hermes profile on the
// gateway (`hermesProfile`); that mapping is what makes isolation real in
// the execution layer too, not only in the UI.

import { bffFetch } from "../api/http";

export interface UiProfile {
  id: string;
  name: string;
  color: string;
  hermesProfile: string;
  soulMd: string | null;
  createdAt: string;
}

export interface CreateProfileInput {
  name: string;
  color?: string;
  /** Hermes profile name to map to. Defaults to a slug of `name`. */
  hermesProfile?: string;
  soulMd?: string;
}

const HERMES_PROFILE_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Slugify a display name into a valid Hermes profile name. */
export function toHermesProfileName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "profile";
}

export function isValidHermesProfileName(value: string): boolean {
  return HERMES_PROFILE_RE.test(value);
}

/** Profile store: all calls go to the BFF, which owns the SQLite store. */
export function createProfileStore() {
  return {
    list(): Promise<UiProfile[]> {
      return bffFetch<UiProfile[]>("/bff/profiles");
    },
    create(input: CreateProfileInput): Promise<UiProfile> {
      const hermesProfile = input.hermesProfile ?? toHermesProfileName(input.name);
      if (!isValidHermesProfileName(hermesProfile)) {
        return Promise.reject(new Error("Invalid Hermes profile name"));
      }
      return bffFetch<UiProfile>("/bff/profiles", {
        method: "POST",
        body: { ...input, hermesProfile },
      });
    },
    update(
      id: string,
      patch: Partial<Pick<UiProfile, "name" | "color" | "soulMd">>,
    ): Promise<UiProfile> {
      return bffFetch<UiProfile>(`/bff/profiles/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: patch,
      });
    },
    remove(id: string): Promise<unknown> {
      return bffFetch<unknown>(`/bff/profiles/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
  };
}

export type ProfileStore = ReturnType<typeof createProfileStore>;
