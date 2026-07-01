# SIMP Pull Request Dashboard

A standalone, web-hosted board that shows **every open pull request across the
[`simp`](https://github.com/simp) organization** in one place — so that with ~200 repos it
stays easy to see, per PR: **is CI passing, has anyone reviewed it, does it close an issue**,
and **why is it still open** (via shared notes).

It is a client-side Angular app (no backend). It authenticates with a GitHub Personal Access
Token entered in the browser and reads PR state directly from the GitHub API. The only writes it
ever makes are **notes** — and only to the dedicated notes repository (see below).

> Modeled on the sibling [`simp/modernization-dashboard`](https://github.com/simp/modernization-dashboard)
> (same Angular 21 + Tailwind 4 + GitHub Pages stack).

## What each row shows

| Signal | Source |
|--------|--------|
| **CI** — passing / failing / running / none | check-runs on the PR's head commit |
| **Reviewer** — approved / changes requested / commented / requested / none | the PR's reviews + requested reviewers |
| **Closes issue** | closing keywords (`closes #N`, …) parsed from the PR title + body |
| **Notes** | a shared, threaded note stored as a GitHub issue in the notes repo |
| **Author / bot** | bot PRs (Dependabot, Renovate, …) are collapsed behind a toggle by default |

Filter by CI state, reviewer state, notes, or free text; sort by recently-updated, newest, or
repository. A summary bar shows open human-PR count, how many are failing CI, and how many have
no reviewer.

## Notes (the one thing that writes)

Notes are stored as **GitHub Issues** in a dedicated **notes repository** (default:
`simp/pull-request-dashboard` — this repo itself). Each PR's notes live in one tracking issue
titled `note: owner/repo#N` and labelled `pr-note`; the issue body is the first note and each
comment is a further note. This keeps everything on GitHub with a free audit trail and no backend.

- **Reading** notes only needs a token that can read the notes repo.
- **Adding** a note needs a token with **Issues: write** on the notes repo. A read-only token can
  still browse notes; the "Add note" action will explain if it lacks write access.
- If the notes repo doesn't exist yet, the dashboard still works — notes are simply disabled with
  a banner until the repo is created.

## GitHub token

- **Fine-grained PAT** (recommended): `Metadata: Read`, `Pull requests: Read`, `Checks: Read`,
  `Contents: Read`, and — to add notes — `Issues: Read and write` scoped to the notes repo.
- **Classic PAT**: `repo` covers everything (read PRs/CI + write note issues).

The token is held in session storage only and is cleared when the tab closes.

## Commands

```bash
npm install            # install dependencies
npm start              # dev server at http://localhost:4200
npm run build          # production build
npm run build:pages    # build for GitHub Pages (base-href /pull-request-dashboard/)
npm test               # run unit tests (Vitest)
npm run lint           # lint TS + HTML
```

## Deployment

`.github/workflows/pages-deploy.yml` builds and publishes to GitHub Pages on push to `main`.
The site is fully static; no secrets are stored — each viewer supplies their own token.

## Architecture

- `services/pr-list.service.ts` — read-only GitHub client: discovers repos with open PRs, lists
  each repo's PRs, and enriches them with review state + CI.
- `services/notes.service.ts` — reads/writes note threads as GitHub issues in the notes repo.
- `services/pr-derive.ts` — pure helpers (bot detection, review-status roll-up, note-key mapping),
  unit-tested.
- `services/issue-links.ts` — parses closing-issue references from PR text (unit-tested).
- `components/pr-list/` — toolbar (filters/sort/summary) + the PR rows.
- `components/note-panel/` — the expandable per-PR notes widget.
- `app.ts` — orchestrates discovery → list → enrich, and applies note updates.
