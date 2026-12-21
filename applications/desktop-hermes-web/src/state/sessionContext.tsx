// Auth + profile React context (wired in App.tsx only — the Shell, stubs and
// tokens are untouched). The browser holds NO gateway key and NO token in
// localStorage: the BFF session lives in an HttpOnly cookie; the context only
// keeps the account email and the active profile id in memory.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";

import { bffFetch, setActiveProfileId } from "../api/http";
import { createGatewayClient } from "../api/gateway";
import type { GatewayClient } from "../api/gateway";
import { createSessionsApi } from "../api/sessions";
import type { SessionsApi } from "../api/sessions";
import { createBotsApi } from "../api/bots";
import type { BotsApi } from "../api/bots";
import { createCronApi } from "../api/cron";
import type { CronApi } from "../api/cron";
import { createCapabilitiesApi } from "../api/capabilities";
import type { CapabilitiesApi } from "../api/capabilities";
import { createArtifactsApi } from "../api/artifacts";
import type { ArtifactsApi } from "../api/artifacts";
import { createMessagingApi } from "../api/messaging";
import type { MessagingApi } from "../api/messaging";
import { createFilesApi } from "../api/files";
import type { FilesApi } from "../api/files";
import { createSettingsApi } from "../api/settings";
import type { SettingsApi } from "../api/settings";
import { createProfileStore } from "../profiles/ProfileStore";
import type { UiProfile } from "../profiles/ProfileStore";

export interface AccountInfo {
  email: string;
}

export interface SessionContextValue {
  account: AccountInfo | null;
  profiles: UiProfile[];
  activeProfile: UiProfile | null;
  gateway: GatewayClient;
  sessions: SessionsApi;
  bots: BotsApi;
  cron: CronApi;
  capabilities: CapabilitiesApi;
  artifacts: ArtifactsApi;
  messaging: MessagingApi;
  files: FilesApi;
  settings: SettingsApi;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfiles: () => Promise<UiProfile[]>;
  setActiveProfile: (profile: UiProfile | null) => void;
}

export const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [profiles, setProfiles] = useState<UiProfile[]>([]);
  const [activeProfile, setActiveProfileState] = useState<UiProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const gatewayRef = useRef<GatewayClient | null>(null);
  if (!gatewayRef.current) {
    gatewayRef.current = createGatewayClient({ bffBaseUrl: "" });
  }
  const gateway = gatewayRef.current;

  const apis = useMemo(
    () => ({
      sessions: createSessionsApi(gateway),
      bots: createBotsApi(gateway),
      cron: createCronApi(gateway),
      capabilities: createCapabilitiesApi(gateway),
      artifacts: createArtifactsApi(gateway),
      messaging: createMessagingApi(),
      files: createFilesApi(gateway),
      settings: createSettingsApi(gateway),
    }),
    [gateway],
  );

  const profileStore = useMemo(() => createProfileStore(), []);

  const refreshProfiles = useCallback(async () => {
    const list = await profileStore.list();
    setProfiles(list);
    return list;
  }, [profileStore]);

  const loadMe = useCallback(async () => {
    try {
      const me = await bffFetch<{ account: AccountInfo | null }>("/bff/auth/me");
      setAccount(me.account);
      if (me.account) {
        const list = await refreshProfiles();
        setActiveProfileState((current) => current ?? list[0] ?? null);
      }
    } catch {
      setAccount(null);
      setProfiles([]);
      setActiveProfileState(null);
    } finally {
      setLoading(false);
    }
  }, [refreshProfiles]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  // The gateway socket is bound to exactly one profile: reconnect on switch.
  // The REST proxy reads the same active profile from the X-Bff-Profile header.
  useEffect(() => {
    setActiveProfileId(activeProfile?.id ?? null);
    if (!account || !activeProfile) {
      gateway.disconnect();
      return;
    }
    void gateway.connect(activeProfile.id).catch(() => {
      // Connection errors surface through gateway status, not here.
    });
    return () => {
      gateway.disconnect();
    };
  }, [account, activeProfile, gateway]);

  const login = useCallback(
    async (email: string, password: string) => {
      await bffFetch("/bff/auth/login", { method: "POST", body: { email, password } });
      await loadMe();
    },
    [loadMe],
  );

  const register = useCallback(
    async (email: string, password: string) => {
      await bffFetch("/bff/auth/register", { method: "POST", body: { email, password } });
      await loadMe();
    },
    [loadMe],
  );

  const logout = useCallback(async () => {
    try {
      await bffFetch("/bff/auth/logout", { method: "POST", body: {} });
    } catch {
      // Logout is best-effort client-side; the server session is gone or expired.
    }
    gateway.disconnect();
    setAccount(null);
    setProfiles([]);
    setActiveProfileState(null);
  }, [gateway]);

  const setActiveProfile = useCallback((profile: UiProfile | null) => {
    setActiveProfileState(profile);
  }, []);

  const value: SessionContextValue = {
    account,
    profiles,
    activeProfile,
    gateway,
    ...apis,
    loading,
    login,
    register,
    logout,
    refreshProfiles,
    setActiveProfile,
  };

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error("useSession must be used inside <SessionProvider>");
  return context;
}

/** Null-safe read for pages: without a provider the page shows its honest
 * "not connected" state instead of crashing (tests render routes bare). */
export function useOptionalSession(): SessionContextValue | null {
  return useContext(SessionContext);
}
