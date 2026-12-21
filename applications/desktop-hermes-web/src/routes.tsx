import type { RouteObject } from "react-router-dom";

import { AgentsPage } from "./pages/AgentsPage";
import { ArtifactsPage } from "./pages/ArtifactsPage";
import { BotsPage } from "./pages/BotsPage";
import { CallLedgerPage } from "./pages/CallLedgerPage";
import { CapabilitiesPage } from "./pages/CapabilitiesPage";
import { CommandCenterPage } from "./pages/CommandCenterPage";
import { CronPage } from "./pages/CronPage";
import { FilesPage } from "./pages/FilesPage";
import { GitReviewPage } from "./pages/GitReviewPage";
import { KanbanPage } from "./pages/KanbanPage";
import { MemoryGraphPage } from "./pages/MemoryGraphPage";
import { MemoryWikiPage } from "./pages/MemoryWikiPage";
import { MessagingPage } from "./pages/MessagingPage";
import { ModelLeaderboardPage } from "./pages/ModelLeaderboardPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { PreviewPage } from "./pages/PreviewPage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { RoomsPage } from "./pages/RoomsPage";
import { SessionsPage } from "./pages/SessionsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SubagentsPage } from "./pages/SubagentsPage";
import { TerminalPage } from "./pages/TerminalPage";
import { AppShell } from "./shell/AppShell";

// All 22 pages from PLAN.md §2 as routes. HUD and Quick Entry are
// desktop-only (no routes); the command palette is an overlay, not a route.
export const routes: RouteObject[] = [
  {
    children: [
      { element: <SessionsPage />, index: true },
      { element: <SessionsPage />, path: "sessions" },
      { element: <BotsPage />, path: "bots" },
      { element: <RoomsPage />, path: "rooms" },
      { element: <ProjectsPage />, path: "projects" },
      { element: <ArtifactsPage />, path: "artifacts" },
      { element: <CapabilitiesPage />, path: "capabilities" },
      { element: <MessagingPage />, path: "messaging" },
      { element: <CronPage />, path: "cron" },
      { element: <FilesPage />, path: "files" },
      { element: <TerminalPage />, path: "terminal" },
      { element: <GitReviewPage />, path: "git-review" },
      { element: <PreviewPage />, path: "preview" },
      { element: <MemoryGraphPage />, path: "memory-graph" },
      { element: <SubagentsPage />, path: "subagents" },
      { element: <AgentsPage />, path: "agents" },
      { element: <CommandCenterPage />, path: "command-center" },
      { element: <SettingsPage />, path: "settings" },
      { element: <OnboardingPage />, path: "onboarding" },
      { element: <KanbanPage />, path: "kanban" },
      { element: <CallLedgerPage />, path: "call-ledger" },
      { element: <ModelLeaderboardPage />, path: "model-leaderboard" },
      { element: <MemoryWikiPage />, path: "memory-wiki" },
      { element: <SessionsPage />, path: "*" },
    ],
    element: <AppShell />,
    path: "/",
  },
];
