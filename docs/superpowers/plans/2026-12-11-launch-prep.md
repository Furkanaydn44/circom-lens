# Launch Prep Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the repository ready for a public launch. That means:
- community files and a lint/format gate;
- an MCP Registry listing for `circom-lens-mcp`;
- 4–6 real "good first issue" issues;
- ready-to-paste directory and launch texts.

**Architecture:** Nothing in `core`, the CLI or the action changes in behavior.
- Repository furniture lives in `.github/` and the repo root.
- Biome is a single root devDependency, wired into CI.
- MCP Registry metadata lives in `server.json` at the repo root, published by a manual GitHub Actions workflow with OIDC, so no token touches the user's machine.
- Launch texts live in a git-excluded `launch/` folder.

**Tech Stack:** Biome 2.6.10 (`@biomejs/biome`), GitHub issue forms (YAML), MCP Registry `mcp-publisher` v1.8.26 with cosign verification, vitest 5.

**Spec:** CLAUDE.md §12 (launch / star checklist). The decisions made on 2026-12-11 in the session:
- Biome over eslint+prettier, because typescript-eslint relies on the TypeScript JS API and the repo is on TS 7.
- MCP Registry via a 0.1.1 release that adds `mcpName`.
- Good first issues are drafted first, and posted only after the user approves the exact text.
- Launch post drafts go in a git-excluded folder.

## Global Constraints

- Code, comments, commits and docs are in English, with conventional commits. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The only new dependency is `@biomejs/biome` (dev, root). Its Linux native binary is 87 MB unpacked, and the user accepted that.
- Outward-facing actions each need the user's yes in chat at the moment they happen:
  - creating issues
  - enabling private vulnerability reporting
  - dispatching the registry workflow
  - pushing, PRs, and posting anywhere
- The user does npm publish themself: `npm publish --auth-type=web`, then approve under npmjs.com → Staged Packages. Never handle their credentials.
- Never claim verifier gas scales with constraint count, in any text, including launch drafts.
- Honest scope in every public text: attribution is heuristic (most faithful at `--O0`), there are no soundness checks, and there is no Noir support.
- The MCP Registry `description` is at most 100 characters.
- `mcpName` must start with `io.github.Furkanaydn44/`, because publishing uses GitHub OIDC for the repo owner.

## Review Focus

1. `server.json` and `packages/mcp/package.json` disagree (name vs `mcpName`, version, npm identifier). The registry then rejects the publish, or lists a version npm does not have. Task 3's test pins all three.
2. Biome reformats `packages/action/src` and the committed `dist` goes stale, so the CI bundle check fails. Task 2 rebuilds and checks the bundle in the same commit.
3. Biome walks generated or vendored files:
   - `dist/`
   - `examples/node_modules`
   - `bench/gas` outputs
   - `docs/demo.cast`

   It then fails CI or rewrites files that are not ours. Task 2 asserts `biome ci .` passes with an explicit ignore list.
4. The registry workflow publishes from an unintended ref. It may only publish from a `v*` tag, and only when dispatched by hand. Task 3's workflow refuses any other ref.
5. A good-first-issue describes a bug that no longer reproduces, or its text mentions someone (`@name`). Task 4 reproduces each one first, and writes no bare `@`.

---

### Task 1: Community files

**Files:**
- Create: `.github/ISSUE_TEMPLATE/bug_report.yml`
- Create: `.github/ISSUE_TEMPLATE/feature_request.yml`
- Create: `.github/ISSUE_TEMPLATE/config.yml`
- Create: `.github/pull_request_template.md`
- Create: `SECURITY.md`
- Modify: `CONTRIBUTING.md` (link the templates and SECURITY.md)

**Interfaces:** none.

- [ ] **Step 1: Bug report form.** Fields:
  - `what-happened` (textarea, required)
  - `command` (textarea, required, `render: shell`): the exact command or MCP tool call
  - `output` (textarea, `render: text`)
  - `versions` (input, required): placeholder `circom-lens 0.1.0, circom 2.2.3, Node 22, Linux`
  - `surface` (dropdown, required): CLI / MCP server / GitHub Action / other

  Labels: `[bug]`. The intro text asks for the smallest circuit that reproduces the bug, and says not to paste private circuits.
- [ ] **Step 2: Feature request form.** Fields: `problem` (required), `proposal`, `alternatives`. Labels: `[enhancement]`. The intro links the README section "What it does not do", so out-of-scope requests (Noir, proving, LLM audits) are seen before filing.
- [ ] **Step 3: `config.yml`.** Set `blank_issues_enabled: false`. Add one `contact_links` entry: "Security vulnerability", which points to `SECURITY.md` on main.
- [ ] **Step 4: `pull_request_template.md`.** Checklist:
  - `npm test` and `npm run typecheck` pass
  - `npx biome ci .` passes
  - CHANGELOG updated under Unreleased
  - `packages/action/dist` rebuilt if action sources changed
- [ ] **Step 5: `SECURITY.md`.**
  - Supported versions: latest 0.x.
  - Reporting is through GitHub private vulnerability reporting (Security tab → "Report a vulnerability"), never a public issue. First response within 7 days.
  - In-scope examples: an MCP root escape (path traversal, symlinks, includes), command injection via inputs, and action token misuse.
- [ ] **Step 6: Verify.**
  - Run: `python3 -c "import yaml,glob; [yaml.safe_load(open(f)) for f in glob.glob('.github/ISSUE_TEMPLATE/*.yml')]; print('ok')"` → Expected: `ok`.
  - Check that every `id` in the forms is unique, and that each form has a `name`, a `description` and a `body`.
- [ ] **Step 7: Commit.** `docs: add issue forms, PR template and security policy`.
- [ ] **Step 8 (user-gated, after merge):** Ask the user, then enable private vulnerability reporting. Run `gh api -X PUT repos/Furkanaydn44/circom-lens/private-vulnerability-reporting`, then check it with `gh api repos/Furkanaydn44/circom-lens/private-vulnerability-reporting` → `{"enabled":true}`.

### Task 2: Biome lint and format gate

**Files:**
- Create: `biome.json`
- Modify: `package.json` (devDependency and scripts)
- Modify: `.github/workflows/ci.yml` (lint step)
- Modify: `CONTRIBUTING.md` (one line on `npm run lint`)
- Modify: any source files reformatted by Biome
- Modify: `packages/action/dist/index.js` (rebuilt)

**Interfaces:**
- Produces: the npm scripts `lint` = `biome ci .` and `format` = `biome check --write .`. Task 1's PR template and CONTRIBUTING refer to them.

- [ ] **Step 1: Watch the gate fail.**
  - Add `"@biomejs/biome": "2.6.10"` (exact pin) with `npm install -D -E @biomejs/biome@2.6.10`.
  - Run `npx biome ci .` → Expected: FAIL. It reports unformatted files and/or lint diagnostics, which proves the gate bites.
- [ ] **Step 2: Write `biome.json`.**
  - Formatter: 2-space indent, `lineWidth: 140` (measured: 16 lines in `packages/*/src|test` exceed 140 today, so this keeps churn small), double quotes, semicolons always, trailing commas `all`.
  - Linter: `recommended`.
  - `files.includes`: `packages/*/src/**`, `packages/*/test/**`, `scripts/**`, `bench/gas/*.mjs`, `*.json` at the root, `packages/*/package.json`, `server.json`.
  - Excluded explicitly: `**/dist/**`, `**/node_modules/**`, `examples/**`, `bench/gas/out/**`, `docs/**`, `.superpowers/**`, `launch/**`.
  - Rule changes: only rules whose findings would require a behavior change. Each one gets a one-line reason in `docs/decisions.md`. A blanket `"recommended": false` is not allowed.
- [ ] **Step 3: Fix and format.**
  - Run `npx biome check --write .`, then fix by hand any remaining lint diagnostics that are real (no `any`, no unused code).
  - Run `npm run build` so the action bundle matches its sources.
- [ ] **Step 4: Verify.**
  - `npx biome ci .` → exit 0.
  - `npm run typecheck` → exit 0.
  - `npm test` → all pass (353 passed, 1 skipped, or more).
  - `git diff --exit-code packages/action/dist` after a second `npm run build` → exit 0.
- [ ] **Step 5: CI.** In `ci.yml`, add `- run: npm run lint` after `npm ci`. Add the scripts `"lint": "biome ci ."` and `"format": "biome check --write ."`.
- [ ] **Step 6: Commit.** Use two commits, so the reformat is reviewable on its own:
  - `chore: add Biome lint and format gate` (config, scripts, CI, docs)
  - `style: format with Biome` (mechanical changes and the rebuilt bundle)

### Task 3: MCP Registry metadata and the 0.1.1 release prep

**Files:**
- Create: `server.json`
- Create: `.github/workflows/mcp-registry.yml`
- Create: `packages/mcp/test/registry.test.ts`
- Modify: `packages/mcp/package.json` (`mcpName`, version `0.1.1`)
- Modify: `packages/cli/package.json` (version `0.1.1`)
- Modify: `CHANGELOG.md` (`[0.1.1]` section)
- Modify: `docs/mcp.md` (one line: listed in the MCP Registry)

**Interfaces:**
- Produces: `server.json`, with `name` `io.github.Furkanaydn44/circom-lens`. The post-merge release reads it.

- [ ] **Step 1: Write the failing test** in `packages/mcp/test/registry.test.ts`.

```ts
test("server.json matches the npm package it lists", () => {
  const server = JSON.parse(readFileSync(join(root, "server.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(root, "packages/mcp/package.json"), "utf8"));
  expect(server.name).toBe("io.github.Furkanaydn44/circom-lens");
  expect(pkg.mcpName).toBe(server.name);
  expect(server.version).toBe(pkg.version);
  expect(server.description.length).toBeLessThanOrEqual(100);
  expect(server.packages).toEqual([
    expect.objectContaining({ registryType: "npm", identifier: "circom-lens-mcp", version: pkg.version, transport: { type: "stdio" } }),
  ]);
});
```

- [ ] **Step 2: Run** `npx vitest run packages/mcp/test/registry.test.ts`. Expected: FAIL with ENOENT for `server.json`.
- [ ] **Step 3: Write `server.json`.**
  - `$schema`: `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`
  - `name`: `io.github.Furkanaydn44/circom-lens`
  - `title`: `circom-lens`
  - `description`: `Constraint breakdowns, diffs and verifier gas estimates for Circom circuits.` (77 chars)
  - `repository`: `{ "url": "https://github.com/Furkanaydn44/circom-lens", "source": "github", "subfolder": "packages/mcp" }`
  - `version`: `0.1.1`
  - one npm package, `circom-lens-mcp` `0.1.1`, stdio transport
  - `environmentVariables`, all `isRequired: false`, `isSecret: false`, with descriptions taken from the configuration table in `docs/mcp.md`: `CIRCOM_LENS_ROOT`, `CIRCOM_LENS_TIMEOUT_MS`, `CIRCOM_PATH`

  Also set `"mcpName": "io.github.Furkanaydn44/circom-lens"` in `packages/mcp/package.json`, and bump both packages to `0.1.1`.
- [ ] **Step 4: Run the test again.** Expected: PASS. Then run `npm test` → all pass, and `bash scripts/pack-smoke.sh` → `pack-smoke: ok`. Also check that the packed `circom-lens-mcp` package.json contains `mcpName`: `npm pack --dry-run --json -w circom-lens-mcp` lists it, or extract the tarball and grep.
- [ ] **Step 5: Write the workflow `.github/workflows/mcp-registry.yml`.**
  - Trigger: `on: workflow_dispatch` only.
  - Permissions: `id-token: write`, `contents: read`.
  - A first step fails unless `github.ref` matches `refs/tags/v*`, with the message `::error::run this workflow from a v* tag`.
  - Then follow the registry's documented OIDC steps, minus npm publish:
    - checkout
    - `sigstore/cosign-installer@6f9f17788090df1f26f669e9d70d6ae9567deba6 # v4.1.2`
    - download `mcp-publisher_linux_amd64.tar.gz` for `MCP_PUBLISHER_VERSION: v1.8.26`, verify it with `cosign verify-blob` (certificate identity `https://github.com/modelcontextprotocol/registry/.github/workflows/release.yml@refs/tags/v1.8.26`, issuer `https://token.actions.githubusercontent.com`)
    - `./mcp-publisher validate`
    - `./mcp-publisher login github-oidc`
    - `./mcp-publisher publish`
- [ ] **Step 6: Add the CHANGELOG `[0.1.1] - YYYY-MM-DD` entry.** It gets the real date at publish time. Contents:
  - Added: the MCP Registry metadata (`mcpName`, `server.json`).
  - Changed: bin paths without `./`.
  - Docs: npx install.
  - The GitHub Action entry stays where it is (Unreleased).

  In `docs/mcp.md`, add one sentence: the server is listed in the MCP Registry as `io.github.Furkanaydn44/circom-lens`.
- [ ] **Step 7: Commit.** `feat(mcp): MCP Registry metadata and a manual publish workflow; prepare 0.1.1`.

### Task 4: Good first issues (drafts, then posted on approval)

**Files:**
- Create: `launch/issues.md` (git-excluded). Add `launch/` to `.git/info/exclude` first.

**Candidates.** Each one is reproduced on main before it is drafted. Keep 4–6 that reproduce; drop any that do not.
1. The action's circom download has no timeout. Add `AbortSignal.timeout` in `packages/action/src/circom.ts`.
2. `@name` in a circom error message notifies that user from the PR comment. Escape `@` in `packages/action/src/markdown.ts`.
3. `fail-on-increase-percent` is ignored when the base has 0 non-linear constraints (the percent is `null`).
4. `circom-lens cost --public-inputs 9007199254740993` is accepted (an unsafe integer).
5. `CIRCOM_PATH=/bin/false circom-lens breakdown …` gives a version error without the install link.
6. The diff summary can print `(0 total)`.

- [ ] **Step 1: Reproduce each candidate.** Record the command and its output in `launch/issues.md`.
- [ ] **Step 2: Draft each issue.** Each draft has:
  - a title
  - "What happens" (the reproduction)
  - "What should happen"
  - "Where to look" (file and function)
  - "How to test" (the test file to extend)
  - the labels `good first issue` and `bug` or `enhancement`

  No bare `@`, and nothing private.
- [ ] **Step 3 (user-gated):** Show the user the titles and bodies. Post only the approved ones with `gh issue create --label "good first issue" --label bug --title … --body-file …`. Report the issue URLs.

### Task 5: Launch kit (git-excluded drafts)

**Files:**
- Create: `launch/directories.md`
- Create: `launch/posts.md`

- [ ] **Step 1: `directories.md`.** Ready-to-paste entries, each with the name, the one-liner, the install snippet `npx -y circom-lens-mcp`, the tools list, the repo link and the categories:
  - Smithery
  - mcp.so
  - Glama
  - an `awesome-mcp-servers` list line, in that list's format; read its CONTRIBUTING first

  Also add the GitHub Marketplace steps for the action: Releases → edit `v0.1.0` or a new release → tick "Publish this Action to the GitHub Marketplace" → category "Code quality". Note that the user has to accept the Marketplace agreement themself.
- [ ] **Step 2: `posts.md`.**
  - **Show HN:** a title of at most 80 chars, plus a first comment with what it does, why, the mixer −81.1% example, what it does not do, and the links.
  - **r/ethdev:** a post.
  - **X:** a 4–5 post thread with `docs/demo.gif`.
  - **PSE / zk-kit / Circom community:** a short message.

  Every text must include the heuristic-attribution caveat. None may imply that gas depends on constraints.
- [ ] **Step 3: Check.** grep the drafts for `gas` and confirm each mention ties gas to the proof system and public inputs only. Confirm that every number appears in the README or `examples/`.

---

## After merge (user-gated release, in order)

1. The user publishes 0.1.1 from main: `npm publish --auth-type=web` in `packages/cli`, then in `packages/mcp`, and approves both under Staged Packages. I verify with `npm view circom-lens-mcp@0.1.1 mcpName` → `io.github.Furkanaydn44/circom-lens`.
2. Set the CHANGELOG date, commit, then tag `v0.1.1` and push it.
3. With the user's yes, dispatch the workflow: `gh workflow run mcp-registry.yml --ref v0.1.1`. Check the result with `curl -s "https://registry.modelcontextprotocol.io/v0/servers?search=circom-lens"`, which should list version `0.1.1`.
4. With the user's yes, enable private vulnerability reporting (Task 1, Step 8). Post the approved issues (Task 4, Step 3).
5. The user submits the directory entries and the Marketplace listing, and posts the launch texts.
