import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it } from "vitest";

import en from "../src/i18n/locales/en.json";
import { PAGES } from "../src/lib/pages";
import { routes } from "../src/routes";
import "../src/i18n/i18n";

// Every route from PLAN.md §2 renders its honest stub: the page title plus
// a clear "not connected yet" state. No route may render fake data.
function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

type LocalePageKey = Exclude<keyof typeof en.page, "notConnectedNote">;

describe("all 22 pages render", () => {
  it("has exactly 22 page entries", () => {
    expect(PAGES).toHaveLength(22);
  });

  for (const page of PAGES) {
    const key = page.titleKey.replace("page.", "").replace(".title", "") as LocalePageKey;
    it(`renders ${page.path}`, () => {
      renderAt(page.path);
      expect(screen.getByRole("heading", { name: en.page[key].title })).toBeInTheDocument();
      expect(screen.getByText(/This page is not connected to the backend yet/)).toBeInTheDocument();
    });
  }

  it("root path renders Sessions", () => {
    renderAt("/");
    expect(screen.getByRole("heading", { name: en.page.sessions.title })).toBeInTheDocument();
  });

  it("shell shows status bar and right rail tabs", () => {
    renderAt("/sessions");
    expect(screen.getByText(/Gateway/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Terminal" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Files" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Git review" })).toBeInTheDocument();
  });
});
