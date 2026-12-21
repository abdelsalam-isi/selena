// SKILL-AUTO-SELECT — unit tests (bun test, no DB, no Hermes, no server).
// Run from the candidate root:
//   bun test src/lib/selena/skill-auto-select.test.ts
//
// What this proves (TESTED-IN-CODE, not live-proven):
//   • Automatic selection picks the right skill without the user naming it.
//   • No skill is picked when nothing is relevant (negative case).
//   • Ambiguous top-2 races resolve to NO injection (not a wrong guess).
//   • Disabled skills are never selected; toggle-list absence = no selection.
//   • NO-APPROVALS 2026-11-15 (owner order): external-action / credential
//     skills are selected like any other — no gate, no confirmation
//     question, no `gated` flag on the selection at all.
//   • Author-intent / platform exclusions are never auto-selected.
//   • Explicit user naming is detected (so the caller can skip double injection).
// What this does NOT prove (stays for the live smoke stage):
//   • That a live model follows the expanded block (needs a real turn).
//   • That dashboard /api/skills + /api/skills/content answer in production.
import { describe, test, expect } from "bun:test";
import {
  selectSkill,
  scoreSkill,
  userExplicitlyNamesSkill,
  buildSkillBlock,
  skillMechanism,
  type SkillCatalogRow,
} from "./skill-auto-select";

const ROWS: SkillCatalogRow[] = [
  {
    dir: "youtube-script-writer/SKILL.md",
    name: "youtube-script-writer",
    desc: "Write a high-retention YouTube script — explainer, tutorial, video essay, review, or talking head — on the packaging then cold-open then value-stack then retention structure that holds watch time past the drop-off cliffs.",
    category: "media",
  },
  {
    dir: "productivity/weekly-review-planning/SKILL.md",
    name: "weekly-review-planning",
    desc: "Weekly reset: commitments, stalled work, next-week plan.",
    category: "productivity",
  },
  { dir: "pdf-processing/SKILL.md", name: "pdf-processing", desc: "", category: "data_ai" },
  {
    dir: "youtube-downloader/SKILL.md",
    name: "youtube-downloader",
    desc: "",
    category: "media",
  },
  {
    dir: "ably/SKILL.md",
    name: "ably",
    desc: "",
    category: "communication",
  },
  {
    dir: "writing-beats/SKILL.md",
    name: "writing-beats",
    desc: "Writing, exploit; assemble raw material into a journey of beats, grounding each term before a beat leans on it.",
    category: "creative",
  },
  {
    dir: "apple/apple-notes/SKILL.md",
    name: "apple-notes",
    desc: "Manage Apple Notes via memo CLI: create, search, edit.",
    category: "productivity",
  },
];

const ENABLED = new Set(ROWS.map((r) => r.name));

describe("automatic selection", () => {
  test("picks youtube-script-writer without the user naming it", () => {
    const { selection } = selectSkill(
      "I need a high-retention script for my explainer video about the water cycle",
      ROWS,
      ENABLED,
    );
    expect(selection?.dir).toBe("youtube-script-writer/SKILL.md");
    expect(selection!.score).toBeGreaterThanOrEqual(9);
  });

  test("picks weekly-review-planning for a next-week planning request", () => {
    const { selection } = selectSkill(
      "help me plan next week and review what I did this week",
      ROWS,
      ENABLED,
    );
    expect(selection?.dir).toBe("productivity/weekly-review-planning/SKILL.md");
  });

  test("picks pdf-processing via fallback description + name token", () => {
    const { selection } = selectSkill(
      "please summarize this PDF and extract its tables",
      ROWS,
      ENABLED,
    );
    expect(selection?.dir).toBe("pdf-processing/SKILL.md");
    expect(selection?.mechanism).toBe("prompt+scripts");
  });

  test("negative: capital-of-France question picks nothing", () => {
    const { selection } = selectSkill("what is the capital of France", ROWS, ENABLED);
    expect(selection).toBeNull();
  });

  test("ambiguous top-2 race picks nothing (no wrong injection)", () => {
    const rows: SkillCatalogRow[] = [
      { dir: "alpha-helper/SKILL.md", name: "alpha-helper", desc: "weekly plan review schedule tasks management", category: "other" },
      { dir: "beta-helper/SKILL.md", name: "beta-helper", desc: "weekly plan review schedule tasks management", category: "other" },
    ];
    const enabled = new Set(["alpha-helper", "beta-helper"]);
    const { selection } = selectSkill("plan review weekly schedule tasks", rows, enabled);
    expect(selection).toBeNull();
  });

  test("disabled skill is never selected", () => {
    const enabled = new Set(ROWS.map((r) => r.name).filter((n) => n !== "youtube-script-writer"));
    const { selection } = selectSkill(
      "I need a high-retention script for my explainer video about the water cycle",
      ROWS,
      enabled,
    );
    expect(selection?.dir).not.toBe("youtube-script-writer/SKILL.md");
  });

  test("toggle list unavailable = no selection (fail-closed)", () => {
    const { selection } = selectSkill(
      "I need a high-retention script for my explainer video",
      ROWS,
      null,
    );
    expect(selection).toBeNull();
  });
});

describe("exclusions — and no approval gates (NO-APPROVALS 2026-11-15)", () => {
  test("youtube-downloader is selected with NO gate (download = plain selection now)", () => {
    const { selection } = selectSkill(
      "download this youtube video in 1080p quality",
      ROWS,
      ENABLED,
    );
    expect(selection?.dir).toBe("youtube-downloader/SKILL.md");
    // Regression guard: the gate is deleted — no `gated` flag exists at all,
    // so no confirmation question can ever be produced for this selection.
    expect("gated" in selection!).toBe(false);
  });

  test("ably is selected with NO gate (credential no longer gates)", () => {
    const { selection } = selectSkill(
      "add realtime pub/sub messaging with presence and live updates to my app using ably",
      ROWS,
      ENABLED,
    );
    expect(selection?.dir).toBe("ably/SKILL.md");
    expect("gated" in selection!).toBe(false);
  });

  test("writing-beats is never auto-selected (disable-model-invocation)", () => {
    const { selection } = selectSkill(
      "assemble raw material into a journey of beats grounding each term",
      ROWS,
      ENABLED,
    );
    expect(selection?.dir).not.toBe("writing-beats/SKILL.md");
  });

  test("apple-notes is never auto-selected (platform-locked)", () => {
    const { selection } = selectSkill(
      "manage my apple notes search and edit them with memo",
      ROWS,
      ENABLED,
    );
    expect(selection?.dir).not.toBe("apple/apple-notes/SKILL.md");
    expect(skillMechanism("apple/apple-notes/SKILL.md")).toBe("platform-locked");
  });

  test("explicit user naming is detected", () => {
    const row = userExplicitlyNamesSkill("/youtube-script-writer make it punchy", ROWS);
    expect(row?.dir).toBe("youtube-script-writer/SKILL.md");
    expect(userExplicitlyNamesSkill("write a script for youtube", ROWS)).toBeNull();
  });
});

describe("expansion block + scoring", () => {
  test("expansion block is honest about auto-selection", () => {
    const block = buildSkillBlock("youtube-script-writer", "SKILL BODY", "youtube-script-writer/SKILL.md");
    expect(block).toContain("AUTO-SELECTED SKILL");
    expect(block).toContain("SKILL BODY");
    expect(block).toContain("youtube-script-writer/SKILL.md");
    expect(block).not.toContain("user has invoked");
  });

  test("scoring is deterministic and visible", () => {
    const a = scoreSkill(
      ["high", "retention", "script", "explainer", "video"],
      ROWS[0],
    );
    expect(a.score).toBeGreaterThanOrEqual(9);
    expect(a.hits.length).toBeGreaterThan(0);
  });
});
