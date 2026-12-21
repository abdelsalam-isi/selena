// Shared page metadata: route id → i18n title/description keys.
// Pages never import each other (PLAN.md §12.10); shared data lives here.

export interface PageMeta {
  descriptionKey: string;
  path: string;
  titleKey: string;
}

export const PAGES: PageMeta[] = [
  {
    descriptionKey: "page.sessions.description",
    path: "/sessions",
    titleKey: "page.sessions.title",
  },
  { descriptionKey: "page.bots.description", path: "/bots", titleKey: "page.bots.title" },
  { descriptionKey: "page.rooms.description", path: "/rooms", titleKey: "page.rooms.title" },
  {
    descriptionKey: "page.projects.description",
    path: "/projects",
    titleKey: "page.projects.title",
  },
  {
    descriptionKey: "page.artifacts.description",
    path: "/artifacts",
    titleKey: "page.artifacts.title",
  },
  {
    descriptionKey: "page.capabilities.description",
    path: "/capabilities",
    titleKey: "page.capabilities.title",
  },
  {
    descriptionKey: "page.messaging.description",
    path: "/messaging",
    titleKey: "page.messaging.title",
  },
  { descriptionKey: "page.cron.description", path: "/cron", titleKey: "page.cron.title" },
  { descriptionKey: "page.files.description", path: "/files", titleKey: "page.files.title" },
  {
    descriptionKey: "page.terminal.description",
    path: "/terminal",
    titleKey: "page.terminal.title",
  },
  {
    descriptionKey: "page.gitReview.description",
    path: "/git-review",
    titleKey: "page.gitReview.title",
  },
  { descriptionKey: "page.preview.description", path: "/preview", titleKey: "page.preview.title" },
  {
    descriptionKey: "page.memoryGraph.description",
    path: "/memory-graph",
    titleKey: "page.memoryGraph.title",
  },
  {
    descriptionKey: "page.subagents.description",
    path: "/subagents",
    titleKey: "page.subagents.title",
  },
  { descriptionKey: "page.agents.description", path: "/agents", titleKey: "page.agents.title" },
  {
    descriptionKey: "page.commandCenter.description",
    path: "/command-center",
    titleKey: "page.commandCenter.title",
  },
  {
    descriptionKey: "page.settings.description",
    path: "/settings",
    titleKey: "page.settings.title",
  },
  {
    descriptionKey: "page.onboarding.description",
    path: "/onboarding",
    titleKey: "page.onboarding.title",
  },
  { descriptionKey: "page.kanban.description", path: "/kanban", titleKey: "page.kanban.title" },
  {
    descriptionKey: "page.callLedger.description",
    path: "/call-ledger",
    titleKey: "page.callLedger.title",
  },
  {
    descriptionKey: "page.modelLeaderboard.description",
    path: "/model-leaderboard",
    titleKey: "page.modelLeaderboard.title",
  },
  {
    descriptionKey: "page.memoryWiki.description",
    path: "/memory-wiki",
    titleKey: "page.memoryWiki.title",
  },
];
