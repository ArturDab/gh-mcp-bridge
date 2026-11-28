// Czyste funkcje pomocnicze narzedzia get_failed_job_log (bez wywolan sieci),
// zeby dalo sie je przetestowac bez GitHuba.

export const DEFAULT_LOG_LINES = 200;
export const MAX_LOG_LINES = 1000;
export const MAX_RUNS = 3;

const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "cancelled", "startup_failure"]);

export function isFailedConclusion(conclusion) {
  return FAILED_CONCLUSIONS.has(conclusion);
}

// Z listy przebiegow (GET /actions/runs?head_sha=...) wybiera nieudane,
// najnowsze pierwsze, maksymalnie `limit`.
export function pickFailedRuns(runsResponse, limit = MAX_RUNS) {
  const runs = (runsResponse && runsResponse.workflow_runs) || [];
  return runs
    .filter((r) => r.status === "completed" && isFailedConclusion(r.conclusion))
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, limit);
}

// Z listy zadan przebiegu (GET /actions/runs/{id}/jobs) wybiera nieudane zadania
// razem z nazwami krokow, ktore sie nie powiodly.
export function pickFailedJobs(jobsResponse) {
  const jobs = (jobsResponse && jobsResponse.jobs) || [];
  return jobs
    .filter((j) => isFailedConclusion(j.conclusion))
    .map((j) => ({
      job_id: j.id,
      job_name: j.name,
      conclusion: j.conclusion,
      html_url: j.html_url,
      failed_steps: (j.steps || [])
        .filter((s) => isFailedConclusion(s.conclusion))
        .map((s) => ({ number: s.number, name: s.name, conclusion: s.conclusion })),
    }));
}

// Usuwa znacznik czasu z poczatku linii logu Actions
// (np. "2026-11-28T18:01:02.1234567Z ").
export function stripTimestamp(line) {
  return line.replace(/^﻿?\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/, "");
}

// Dzieli log zadania na sekcje krokow po liniach "##[group]Run ...".
// Zwraca liste { title, lines }. Linie przed pierwsza grupa trafiaja do sekcji "(start)".
export function splitSteps(lines) {
  const sections = [{ title: "(start)", lines: [] }];
  for (const line of lines) {
    const m = line.match(/^##\[group\](.*)$/);
    if (m && /^Run /.test(m[1])) {
      sections.push({ title: m[1], lines: [line] });
    } else {
      sections[sections.length - 1].lines.push(line);
    }
  }
  return sections;
}

// Z pelnego tekstu logu zadania wycina ostatnie `maxLines` linii.
// Gdy znajdzie sekcje z "##[error]", bierze koniec OSTATNIEJ takiej sekcji
// (to zwykle krok, ktory sie nie powiodl); inaczej koniec calego logu.
export function tailFailedSection(logText, maxLines = DEFAULT_LOG_LINES) {
  const n = Math.min(Math.max(1, maxLines | 0), MAX_LOG_LINES);
  const all = String(logText || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map(stripTimestamp);
  while (all.length && all[all.length - 1] === "") all.pop();
  const sections = splitSteps(all);
  let chosen = null;
  for (let i = sections.length - 1; i >= 0; i -= 1) {
    if (sections[i].lines.some((l) => l.startsWith("##[error]"))) {
      chosen = sections[i];
      break;
    }
  }
  const source = chosen ? chosen.lines : all;
  const tail = source.slice(-n);
  return {
    section: chosen ? chosen.title : "(caly log zadania)",
    total_lines: all.length,
    returned_lines: tail.length,
    truncated: source.length > tail.length,
    errors: all.filter((l) => l.startsWith("##[error]")).slice(-20),
    log: tail.join("\n"),
  };
}

// Tlumaczy 403/404 z API Actions na komunikat dla czlowieka.
export function explainActionsError(err) {
  const msg = String((err && err.message) || err);
  if (msg.includes("403") || /not accessible by integration/i.test(msg)) {
    return (
      "Brak dostepu do API GitHub Actions (" +
      msg +
      "). GitHub App ccos-artur-automation potrzebuje uprawnienia repozytorium 'Actions: Read-only' " +
      "(Settings -> Developer settings -> GitHub Apps -> ccos-artur-automation -> Permissions & events -> Repository permissions -> Actions), " +
      "a potem akceptacji nowych uprawnien w instalacji (Settings -> Applications -> Installed GitHub Apps)."
    );
  }
  return msg;
}
