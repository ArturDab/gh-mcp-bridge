import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pickFailedRuns,
  pickFailedJobs,
  stripTimestamp,
  tailFailedSection,
  explainActionsError,
  MAX_LOG_LINES,
} from "../job_logs.js";

test("job_logs: pickFailedRuns wybiera tylko zakonczone nieudane, najnowsze pierwsze", () => {
  const res = {
    workflow_runs: [
      { id: 1, status: "completed", conclusion: "success", created_at: "2026-11-28T10:00:00Z" },
      { id: 2, status: "completed", conclusion: "failure", created_at: "2026-11-28T09:00:00Z" },
      { id: 3, status: "in_progress", conclusion: null, created_at: "2026-11-28T11:00:00Z" },
      { id: 4, status: "completed", conclusion: "timed_out", created_at: "2026-11-28T12:00:00Z" },
    ],
  };
  assert.deepEqual(pickFailedRuns(res).map((r) => r.id), [4, 2]);
  assert.deepEqual(pickFailedRuns({}), []);
});

test("job_logs: pickFailedJobs zwraca nieudane zadania z nieudanymi krokami", () => {
  const res = {
    jobs: [
      { id: 10, name: "ok", conclusion: "success", steps: [] },
      {
        id: 11,
        name: "validate",
        conclusion: "failure",
        html_url: "u",
        steps: [
          { number: 1, name: "Checkout", conclusion: "success" },
          { number: 2, name: "Run validator", conclusion: "failure" },
        ],
      },
    ],
  };
  const out = pickFailedJobs(res);
  assert.equal(out.length, 1);
  assert.equal(out[0].job_id, 11);
  assert.deepEqual(out[0].failed_steps, [{ number: 2, name: "Run validator", conclusion: "failure" }]);
});

test("job_logs: stripTimestamp zdejmuje znacznik czasu Actions", () => {
  assert.equal(stripTimestamp("2026-11-28T18:01:02.1234567Z hello"), "hello");
  assert.equal(stripTimestamp("bez czasu"), "bez czasu");
});

test("job_logs: tailFailedSection bierze sekcje z ##[error]", () => {
  const log = [
    "2026-11-28T18:00:00.0Z ##[group]Run actions/checkout@v4",
    "2026-11-28T18:00:01.0Z checkout ok",
    "2026-11-28T18:00:02.0Z ##[endgroup]",
    "2026-11-28T18:00:03.0Z ##[group]Run node scripts/validate.js",
    "2026-11-28T18:00:04.0Z linia 1",
    "2026-11-28T18:00:05.0Z ##[error]Process completed with exit code 1.",
    "2026-11-28T18:00:06.0Z ##[group]Run cleanup",
    "2026-11-28T18:00:07.0Z sprzatanie",
    "",
  ].join("\n");
  const out = tailFailedSection(log, 200);
  assert.equal(out.section, "Run node scripts/validate.js");
  assert.match(out.log, /linia 1/);
  assert.doesNotMatch(out.log, /checkout ok/);
  assert.deepEqual(out.errors, ["##[error]Process completed with exit code 1."]);
  assert.equal(out.truncated, false);
});

test("job_logs: tailFailedSection bez bledow zwraca koniec logu i przycina do limitu", () => {
  const lines = Array.from({ length: 50 }, (_, i) => `l${i}`).join("\n");
  const out = tailFailedSection(lines, 10);
  assert.equal(out.returned_lines, 10);
  assert.equal(out.truncated, true);
  assert.match(out.log, /^l40/);
  assert.equal(tailFailedSection("a", 999999).returned_lines, 1);
  assert.ok(MAX_LOG_LINES >= 200);
});

test("job_logs: explainActionsError tlumaczy 403 na brak uprawnienia Actions", () => {
  const msg = explainActionsError(new Error("GitHub API 403: Resource not accessible by integration"));
  assert.match(msg, /Actions: Read-only/);
  assert.equal(explainActionsError(new Error("GitHub API 500: x")), "GitHub API 500: x");
});
