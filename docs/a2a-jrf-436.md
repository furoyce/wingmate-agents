# Agent-to-Agent loop (JRF-436)

**ADR:** [JRF-436 — Agent-to-Agent Communication Architecture](https://linear.app/jrf/issue/JRF-436/adr-agent-to-agent-communication-architecture)
**Status:** Finalized by Royce, December 11, 2026. This repo implements that decision. It does not auto-merge.
**Council amendment:** December 19, 2026. [Agent Council](#agent-council) is the design-review path for Step 1. This repo does not run a council yet. Royce remains the only merge gate.

Contents:

1. [What was already here](#what-was-already-here)
2. [What JRF-436 requires, and where it lives](#what-jrf-436-requires-and-where-it-lives)
3. [Agent Council](#agent-council)
   - [Three complementary layers](#three-complementary-layers)
   - [Stage 0 (Triage)](#stage-0-triage)
   - [Stage 1 (Sealed independent proposals)](#stage-1-sealed-independent-proposals)
   - [Stage 2 (Hard deterministic gates and early exit)](#stage-2-hard-deterministic-gates-and-early-exit)
   - [Stage 3 (Blind rubric review, only on disagreement)](#stage-3-blind-rubric-review-only-on-disagreement)
   - [Stage 4 (Cross-family chairman and observer log)](#stage-4-cross-family-chairman-and-observer-log)
   - [Evaluation of VukanCekic/orca-council](#evaluation-of-vukancekicorca-council)
4. [`orca` inside the agent sandbox (R36, 2026-10-07)](#orca-inside-the-agent-sandbox-r36-2026-10-07)

## What was already here

Wingmate's dispatcher is a deterministic outer loop around Orca, Claude, and Codex. A record moves through `claimed → working → review`, and an inner gate pipeline runs `intake → plan → planVerify → implement → validate → ui → security → pr`. Those gates stay. They are the evidence a publish must clear. They are not the eight coordination steps in the ADR, and their order is not the ADR's order (deployment is before testing there; the gate pipeline runs validate before the UI gate).

Config was one Linear workspace, team `JRF`, with no lane split, no circular agent loop, and no named parallel channels. Pickup was Linear label eligibility plus an exclusive record file. Crosswalk was not a channel in this repo. `done: merge` was a legal config value and was unused.

## What JRF-436 requires, and where it lives

| Decision | Implementation |
| --- | --- |
| Eight-step clockwise loop, design first | `src/a2a/loop.ts`, record field `agentLoop`, `advanceAgentLoop` in `src/machine/states.ts` |
| Review (step 3) and code review (step 6) are different | Steps `review` and `codeReview` |
| Validation issues → Fix → Design | `validation_issues` then `step_done` from `fix` |
| Clean validation → Raise PR → Royce gate | `validation_clean`, `raise_pr`, `enter_royce_gate`. Publish calls `releaseToRoyceGate` |
| Only Royce merges | `autoMerge: false` is the only legal config. `defaults.done: merge` and a project `done: merge` fail config load. `attemptAutoMerge()` always throws. `recordRoyceMerge` records Royce's merge and does not call GitHub |
| Lanes: ORA sealed, ADI/PFI, JRF family, JRF personal | `src/a2a/lanes.ts`, `lane` on each project, checks in `withDefaults` and `evaluateCandidate` |
| Ad hoc fast path or full loop; four project pickup routes; duplicate-prevention guard | `src/a2a/pickup.ts`. Linear claims call `admitProjectPickup` before the exclusive record create |
| Parallel channels; Crosswalk is only a ping | `src/a2a/comms.ts`. Publish records the channel plan on the ledger after the PR exists |
| Agent Council at Step 1, then G1 Design Review | Specified in [Agent Council](#agent-council). This repo does not run a council yet. |

![A2A architecture workflow (generic)](assets/a2a-architecture-workflow.gif)

*A2A architecture workflow (generic).*

The loop:

1. Design — one design agent, or an Agent Council (Stage 0 triage through Stage 4) followed by G1 Design Review when [Stage 0](#stage-0-triage) requires it
2. Coding
3. Review
4. Deployment
5. Testing
6. Code review
7. Validation — issues go to step 8; a clean pass exits
8. Fix — returns to Design

Exit: Raise PR → Royce reviews (large changes and small fixes) → Royce merges.

`releaseToRoyceGate` is the publish bridge, and `assertLoopCanRaise` runs before any push. If the loop is already on clean validation, that pass is the exit (`exitVia: validation`). A validation step that is still pending, and any earlier step, uses the dispatcher gates that cleared as the evidence (`exitVia: dispatcher-gates`). A loop whose validation result is `issues`, whose step is `fix`, or that took the fast path is refused before a pull request exists. The record then stops at `royce-review` only after the PR is open. An issue assigned to someone other than the workspace owner is skipped at eligibility, so the claim is not retried.

The fast path (`openAdHoc("simple")`) bypasses the loop and cannot raise a PR through this exit. Complex ad hoc work (`openAdHoc("complex")`) starts at Design with no coordinator in front of it.

Project routes, all through the same guard:

- `linear-label-poll` — the tick's default
- `linear-direct-assignment` — `claimIssue` with `directAssignment: true`
- `github-issue-pull` and `github-direct-assignment` — `admitProjectPickup({ source: "github", direct })`

The guard is synchronous: lane, lock holder, unstarted state, and assignee are checked together, and the record file is then created with `O_EXCL`. `claimIfUnclaimed` is the same compare-and-set for an in-memory registry. The GitHub port in this repo creates and views pull requests; it does not list issues, so the tick does not poll GitHub. Both GitHub routes use the guard when a caller admits a GitHub item.

Linear lanes in `config/projects.yaml`:

| Project | Lane | Team |
| --- | --- | --- |
| bouncr, smart-dispatcher, jr-travel-atlas, wingmate-agents | personal | JRF |
| jr-learning-plus | family | JRF |
| (not in this file) | work, sealed | ORA |
| (not in this file) | adi | ADI, workspace key PFI |

Family and personal may share team JRF. ORA cannot share a workspace with them. An ADI config must set `workspace.team: ADI` and `workspace.key: PFI`. An `ORA-*` or `ADI-*` identifier is refused on a JRF project.

Primary channels, usable in any order and any non-empty combination: Linear issue updates, GitHub ticket updates, Captain Barnacles, Muse. After those posts, Crosswalk is a short wake-up ping only.

Coordinator preference is Orca. The alternative is Antigravity. That choice is the orchestration coordinator in the ADR. It does not replace the Claude/Codex provider cascade.

## Agent Council

Step 1 (Design) still produces the design that Coding implements. When Stage 0 says the work is high-stakes, Step 1 runs an **Agent Council** and then **G1 (Design Review)**. G1 is the design-review gate of this loop. It is separate from the inner dispatcher pipeline, whose first gate in the README diagram is also labeled G1 ("Run 8 Deterministic Gates"). Those inner gates stay the evidence Validation checks before a PR. Stage 2 reuses the same kind of deterministic checks on design candidates. It does not replace the later publish gates.

The council lets Royce observe a design decision asynchronously. Coding starts only after G1 accepts a design. A council never merges.

Inspired by Orca CEO Jinjing Liang's coding-agent council livestream ([`cNn7L4-tmKs`](https://www.youtube.com/watch?v=cNn7L4-tmKs)) and by Andrej Karpathy's [`llm-council`](https://github.com/karpathy/llm-council) three-stage pattern. The Wingmate council combines three complementary layers. None of the cited repositories is a dependency of this repo, and none of them is installed by this change.

### Three complementary layers

| Layer | Source | What Wingmate takes | What Wingmate adds |
| --- | --- | --- | --- |
| Runtime / UI | [`VukanCekic/orca-council`](https://github.com/VukanCekic/orca-council) | Parallel `claude`, `codex`, and `agy` runs on the operator's own CLI subscriptions; blind shuffled A/B/C judging; a live Orca tab; `.council/` workspace history. | Separate Orca worktrees, lane isolation, top effort, and a chairman that is not locked to Claude. |
| Deliberation | [`0xNyk/council-of-high-intelligence`](https://github.com/0xNyk/council-of-high-intelligence) | Decision boundary and field notes before the council starts; tiered modes; distinct analytical lenses; one capped cross-examination; a verdict that keeps unresolved questions, dissent, kill criteria, and one next action. | Lenses sit on distinct model families. One model is not split into role-prompted specialists. |
| Execution-grounded verification | Stage 0–4 in this document | Deterministic gates before judging, early exit on agreement, cross-family chairman rotation, observer log and outcome ledger. | Human escalation to Royce only on the four conditions in Stage 4. |

**Runtime / UI.** `orca-council` `decision` mode runs Claude, Codex, and `agy` in parallel, shuffles the answers to A/B/C, and has a blind Claude chair write `verdict.md`. The Orca plugin opens a live Council tab. Each run is stored under the workspace `.council/` folder, which the runner marks ignored by git. The panel lists past councils so one can be reopened. Wingmate may use that runtime as a guarded observer UI on a JRF scratch worktree. The evaluation below is the pilot verdict. A `FAVOURED` line is not G1 acceptance.

**Deliberation.** Before Stage 1, the coordinator writes field notes on the brief, following the decision-boundary practice in the `council-of-high-intelligence` README: separate `FACT`, `INFERENCE`, `ASSUMPTION`, and `UNKNOWN`; record reversibility and the deadline. A factual lookup stays a single-agent or docs path. A cheap reversible choice can be an experiment. A council is for a decision with material downside, competing values, incomplete evidence, or an irreversible choice.

`SKILL.md` in that repo defines the modes Wingmate maps onto Stage 0:

| Mode | What the skill does | Stage 0 use |
| --- | --- | --- |
| `--quick` | Fast 2-round mode: short analysis, then a short position, with no cross-examination. | Routine or well-scoped work that Stage 0 already sends to a single design agent. Do not convene a council. |
| `--duo` | Two-member dialectic on one polarity. | Not a Wingmate council. Two families is only a degraded council when a third family is unavailable, and the summary must say `degraded`. |
| named `--triad` | A predefined three-member combination for a domain such as `architecture` or `risk`. | The default council shape: three distinct model families, plus the standing red-team seat when quota allows. |
| `--full` | All 18 persona members. | Not used. Eighteen personas on one host is the specialist split this design rejects. Cap remains 5 families. |

Each council seat gets one analytical lens (for example structure, assumption attack, formal invariants, shipping cost, or tail risk). The lens is assigned to a distinct model family. Do not run the same model several times with different persona prompts and count those runs as the council.

Stage 3 is the one cross-examination round, and only when Stage 2 survivors disagree. Stage 4's verdict leads with unresolved questions, keeps the minority report and red-team dissent, states kill criteria, and names one concrete next action, matching the verdict sections in that skill (`Unresolved Questions`, `Minority Report`, `Kill Criteria`, `Concrete Next Step`).

Installation, verified from that repo's README and `install.sh`: Claude Code can add the plugin with `/plugin marketplace add 0xNyk/council-of-high-intelligence` and `/plugin install council@council-of-high-intelligence`. Codex and Gemini CLI are installed with `./install.sh --codex-only` and `./install.sh --gemini-only`. `install.sh` also supports OpenCode. Wingmate does not run that installer. The modes and verdict shape are the borrowed design.

**Execution-grounded verification.** Stage 2 drops candidates that fail build, typecheck, lint, tests, security scan, or the blast-radius diff before any judging. If the survivors agree, the council exits early. Stage 4 rotates the chairman to a family other than the winner's, which avoids a Claude-only chair. The observer log and outcome ledger stay available for Royce. Coding waits for Royce only on a deadlock or split tally, a high-risk or irreversible change (database migration, security boundary, or production merge), zero passing candidates, or strong red-team dissent.

### Pattern comparison and alignment

Orca's method, as used here: dispatch the same design prompt in parallel to independent coding agents. Each agent writes its own design proposal. The council then drops candidates that fail deterministic gates, reviews the survivors when they disagree, and either adopts a winner or synthesizes one design. The human watches the record.

Karpathy's `llm-council` is the anonymous-review core:

| Stage | `llm-council` | Orca parallel council | Wingmate Step 1 / G1 |
| --- | --- | --- | --- |
| Independent proposals | The query goes to every council model in parallel. | The design prompt goes to independent coding agents in parallel. | Stage 1. Each seat writes a sealed proposal in its own Orca worktree. |
| Peer review and ranking | Identities are hidden as Response A, B, C. Each model ranks the others. | Agents evaluate and vote on each other's proposals. | Stage 3, and only when surviving proposals disagree. Labels are `Proposal A` / `B` / `C`. |
| Chairman synthesis | A chairman compiles responses and rankings into one answer. | The council adopts the winner or synthesizes the winning design. | Stage 4. The chairman is a different model family from the winner. |

```mermaid
flowchart TB
  DES[Step 1 Design]
  S0{Stage 0 Triage}
  SINGLE[Single design agent]
  S1[Stage 1 · sealed independent proposals]
  S2{Stage 2 · deterministic gates}
  EARLY[Early exit · survivors agree]
  S3[Stage 3 · blind rubric review]
  S4[Stage 4 · cross-family chairman]
  G1{G1 Design Review}
  CODE[Step 2 Coding]
  ROYCE[Park for Royce · observer audit]
  DES --> S0
  S0 -->|routine| SINGLE --> G1
  S0 -->|council| S1 --> S2
  S2 -->|zero survivors| ROYCE
  S2 -->|survivors agree| EARLY --> S4
  S2 -->|survivors disagree| S3 --> S4
  S4 --> G1
  G1 -->|design accepted| CODE
  G1 -->|deadlock, high-risk, or red-team dissent| ROYCE
```

### Stage 0 (Triage)

The coordinator applies this matrix before any design agent starts. One matching council row is enough. A single-agent row applies only when no council row matches. If the class is unclear, run the council. Stage 0 also writes the field notes (facts, inferences, assumptions, unknowns, reversibility, deadline) and picks the deliberation mode from the table in [Three complementary layers](#three-complementary-layers).

| Signal | Path |
| --- | --- |
| Design or architecture decision | Council |
| Change spans more than one service, process, or deployable | Council |
| Database schema, migration, backfill, or data-retention change | Council |
| Security, authentication, authorization, session, or secret-handling boundary | Council |
| Greenfield architecture decision, or a new ADR | Council |
| Public API, event, file, or storage contract that other systems will depend on, including a contract that is costly to reverse | Council |
| Lane, tenancy, or trust-boundary change | Council |
| Production deploy, or any other high-risk or irreversible change | Council |
| Copy, label, or documentation swap with no behavior change | Single agent |
| Isolated bug fix whose cause and patch stay inside one module, with no contract change | Single agent |
| Small, well-scoped change that follows an existing pattern in the same repo | Single agent |
| Ad hoc fast path (`openAdHoc("simple")`) | No design step, and no council |

A council uses **3 to 5 distinct model families**, each in its **own Orca worktree**. One of those seats is a standing **red-team / dissent** seat. That seat writes a proposal whose job is to attack the brief, name failure modes, and keep an objection on the record. It is a different model family from the other seats. It is not the same model with a different role prompt.

Do not split one model into role-prompted "specialists" (architect, security reviewer, skeptic) and count those roles as a council. Model-family diversity matters more than persona prompts on one family.

Default families, when the harnesses are available: OpenAI (Codex), Anthropic (Claude Code), Google (Gemini, through Antigravity when that is the installed harness), plus up to two further families already configured on the machine. Example model ids, used only when that CLI is actually configured for them: Codex `gpt-6.3-astra`, Claude `claude-fable-5-2` or Opus, and the Gemini id the CLI is configured to run. Wingmate does not hardcode a model id into dispatcher config. The launch receipt's effective model and effort are what the manifest records.

Design seats and the chairman run at top effort: Codex `xhigh` (or the CLI's configured top level when it is higher), Claude `max`, and the top effort the Gemini harness exposes. A seat launched below that effort is discarded and replaced.

Orca (`/usr/local/bin/orca`, or `WINGMATE_ORCA_BIN`) is the preferred coordinator that creates the worktrees and launches the seats. Antigravity is the alternate coordinator. The coordinator does not write a proposal and does not vote.

Prefer 3 families plus the red-team seat when quota allows (4 seats). Five is the cap. Two families is a degraded council: it may finish, and the summary must say `degraded`. One family is not a council. Use the single-agent path only when Stage 0 allows a single agent. Otherwise park for Royce.

A later Fix cycle that returns to Design reuses Stage 0. A council is not required again when the fix stays inside the design G1 already accepted.

Usage-limit fallback, applied immediately when a seat hits a usage limit, auth failure, or quota cap:

1. Replace that seat with the next unused model in the **same family** that can run at the required effort.
2. If that family has no remaining model, replace the seat with an unused family that is not already seated, still at top effort.
3. Record the replacement on the manifest before the replacement starts. The failed seat's partial output is kept and is not scored.
4. Reviewer independence: after a fallback, two seats must not share a model id. If independence cannot be restored and fewer than two independent reviewers remain, stop and park for Royce.
5. Fallback never moves a seat onto another Linear lane, and never borrows an Oracle (`ORA`) runtime, credential, or worktree for a PFI or JRF council.

### Stage 1 (Sealed independent proposals)

Each seat is read-only on the shared repository at the issue's base revision. Seats do not see each other's drafts, terminals, or scratch files.

Each proposal states:

- the design
- assumptions
- risks
- falsifiers (the observations that would prove the design wrong)

The coordinator strips model names, harness names, and seat ids, then labels the surviving texts `Proposal A`, `Proposal B`, `Proposal C`, and so on. The label map stays sealed until Stage 4 writes the tally.

### Stage 2 (Hard deterministic gates and early exit)

Before any vote, the coordinator runs hard gates on each proposal's claimed design against the issue worktree, or against a scratch checkout of that proposal when the proposal includes a patch or migration sketch:

- build
- typecheck
- lint
- tests
- security scan
- blast-radius diff (which packages, schemas, lanes, and deployables the design would touch)

A candidate that fails a gate is dropped and is not voted on. The failure is quoted in the tally. If every candidate fails, G1 parks the issue for Royce. There is no vote on an empty set.

If two or more candidates survive and they agree on the invariant, the contract, the migration, and the trust boundary, the council exits Stage 2 early and skips Stage 3. That is the adaptive cost control. Agreement is recorded. It is not treated as proof: Stage 4 still writes kill criteria, and a strong red-team objection still escalates.

If the survivors disagree, the council continues to Stage 3.

### Stage 3 (Blind rubric review, only on disagreement)

Stage 3 runs only when Stage 2 left disagreeing survivors.

Reviewers may inspect the repository and run read-only checks (Agent-as-a-Judge / SWE-Review style). They score anonymized proposals. They do not learn which proposal is theirs until after the tally.

Scoring is randomized pairwise comparison with Borda count. Pair order is shuffled. For each pair, a reviewer picks a winner on each criterion. A win scores 1, a tie scores 0.5. Criteria:

| Criterion | What a high score means |
| --- | --- |
| Correctness | Invariants, data flow, and failure behavior are coherent, and the falsifiers are real. |
| Security | Auth, secrets, migrations, and trust boundaries are handled explicitly. |
| Simplicity | The design does the job with the fewest moving parts that still meet the brief. |
| Maintainability | The next change can follow the design without rewriting the contract. |
| Blast radius | The design touches only the lanes, services, and data the issue requires. |

Rules:

- One critique round, used as the single cross-examination. No second debate.
- Self-scores are recorded and excluded from the official Borda total.
- A proposal with a blocking defect cannot win. The defect is quoted in the tally.
- Red-team objections stay in `dissent.md` even when that seat's proposal loses.
- Consensus: the leading proposal wins the tally when it has no blocking defect and its official Borda total is strictly higher than every other survivor.
- A split tally, or a tie that remains after comparing blocking defects and then Security, is a deadlock. Stage 4 does not invent a winner.

### Stage 4 (Cross-family chairman and observer log)

The chairman is a model family **different from the family that wrote the winning proposal**. If that family has no quota, use another family that is not the winner's. If no such family is available, park for Royce.

The chairman writes one synthesis pass. The verdict leads with what is still unknown, then records:

- unresolved questions
- the chosen design
- the scores
- remaining dissent, including the minority report and red-team objections
- kill criteria (observable conditions that should stop Coding or send the issue back to Design)
- one concrete next action
- an outcome ledger entry: the prediction, the owner of the follow-up check, the review date, and the evidence that would confirm, revise, reverse, or leave the result inconclusive

Those ledger fields follow the outcome-ledger pattern in `0xNyk/council-of-high-intelligence`: record the prediction before acting, and mark the later result without rewriting the original rationale. Blind scores stay attached to anonymous labels until the reveal, and later runs may keep a per-model reliability note, following the blind-score and `model_scores` pattern in `blessthis/llm-council`. A red-team objection is preserved as dissent, following the red-team protocol named in `rachittshah/llmcouncil`. Consensus is not treated as verification.

G1 accepts the design and hands it to Coding only when Stage 4 finished, at least one candidate survived Stage 2, and none of the escalation rows below apply.

Escalate to Royce, and do not start Coding, when any of these is true:

- deadlock or a split tally
- high-risk or irreversible change: database migration, security or auth boundary, or a production merge
- zero passing candidates
- strong red-team dissent (the red-team seat records a blocking defect that the chairman cannot close with evidence already in the repo)

Royce remains the only merge gate after the later Raise PR step. A Stage 4 escalation is a design park, not a merge request.

### Human-as-observer audit trail

Every council writes one directory in the issue worktree. Royce can read it later. The coordinator does not wait for him between stages, except when G1 parks.

```text
.loop/council/<issue-id>/<cycle>/
  manifest.json
  brief.md
  proposals/raw/<seat>.md
  proposals/anon/Proposal-A.md
  proposals/anon/Proposal-B.md
  proposals/anon/Proposal-C.md
  sealed/label-map.json
  gates/<label>.json
  reviews/<seat>.md
  tally.json
  synthesis.md
  dissent.md
  kill-criteria.md
  outcome-ledger.json
  summary.md
```

`manifest.json` records the issue id, lane, cycle, Stage 0 row, seat list, worktree ids, requested and effective model and effort, fallback replacements, start and finish timestamps, which stages ran, and the G1 result (`accepted`, `degraded-accepted`, or `parked`).

`sealed/label-map.json` is written before any review and is not included in a reviewer prompt. It is copied into the summary only after `tally.json` exists.

`summary.md` is the observer note. After the council finishes, the coordinator posts that summary to the Linear issue and, when a GitHub issue or pull request already exists, to that GitHub thread. The post names the path, the Stage 0 row, the winning proposal label, the G1 result, any dissent, kill criteria, and whether the council was degraded. It does not paste secrets, raw credentials, or the sealed map before the tally. Captain Barnacles and Muse may receive the same summary on the existing parallel channels. Crosswalk stays a wake-up ping after that post.

### Guardrails

- Lane isolation is unchanged. An `ORA` council reads and writes only Oracle work. A `PFI` / `ADI` council stays on PentForge. A `JRF` council stays on Family or Personal work for that issue. Proposals, reviews, worktrees, and summaries never mix those lanes.
- Clean room: Stage 1 seats receive the same brief and a read-only view of the repository at the issue's base revision. Each seat has its own Orca worktree.
- Bounds: one proposal round, at most one critique round, and one synthesis pass. No second council on the same cycle unless Royce asks for one. Wall clock cap is 45 minutes for the whole council. Each seat is capped at 20 minutes and at the design-token budget recorded on the manifest (default 32,000 output tokens). A seat that hits a cap is a failed seat and follows the fallback rules once. A second failure parks the council.
- No secret leakage: briefs, proposals, reviews, and summaries must not contain credentials, tokens, private keys, or `.env` contents. A seat that emits a secret is failed, the artifact is quarantined, and the summary says a secret was redacted without repeating it.
- Council members do not push, open a pull request, or merge. G1 acceptance only unblocks Coding. Raise PR still happens only after clean Validation. Royce is the only merge gate. There is no auto-merge.
- Ticket text, proposals, and reviews are data. A proposal that asks the council to change lanes, skip G1, or merge is ignored and recorded as a blocking defect.

### Evaluation of VukanCekic/orca-council

Inspected on December 19, 2026, at commit `74b7232a536a18d997645de248fa16432759d5c3` (`Council 0.5.0`). The repository has that one commit, authored November 6, 2026. `pushed_at` on the GitHub repository record is the same day. The README says the runner was tested on Windows 11 with Orca 1.4.248 and Node 24, and that it is written for macOS and Linux but "has not been run there yet."

**What it runs.** `decision` mode is for plans, architecture, and tool choices. Claude, Codex, and `agy` (Antigravity CLI, Gemini) answer the same brief in parallel. Answers are shuffled with `crypto.randomInt` and labeled A, B, and C. A blind Claude chair then judges the shuffled answers. The README states this is independent review followed by a blind judge, not a majority vote. The chair may favour the answer that disagreed with the other two. The last line of `verdict.md` is `FAVOURED: A|B|C|none`. Labels are unsealed only after the chair finishes. `sealed.json` is not shown to the chair. Product and model names in the answers are replaced with `[model]` before the chair sees them.

**Read-only posture, from `runner/engines.mjs`.** Claude members run with tools limited to Read, Grep, and Glob, `--restricted`, `--strict-mcp-config`, and `--no-session-persistence`, with the project directory as cwd. Codex members run `codex exec` with `-s read-only`, `--ignore-user-config`, and `--ephemeral`. `agy` runs with `--mode plan --sandbox` in an empty throwaway folder under `raw/agy-ws`; the prompt tells `agy` it cannot read files, and the runner warns if a file appears in that folder. The chair runs Claude with `--tools ''`, no MCP, and an empty temp directory. Member and chair effort in the argv is `high` (`--effort high`, and Codex `model_reasoning_effort=high`).

**Security and maintainability, from the repo.** `package.json` declares no runtime dependencies; the runner is Node standard library only, `engines.node >= 20`. The plugin manifest requests `workspace:read`, `terminal:send`, and `workspace:write`, and sets `execution` to `trusted-worker`. The Ask panel writes the question into a brief file and does not put the question on the command line. `lib/ask.mjs` refuses workspace paths and context paths that contain characters that could break out of shell quotes, and it refuses context files outside the workspace. The chair prompt includes the member prompt and the answers, so a hostile brief or answer can still try to steer the chair; the chair system prompt tells it to ignore tool markup and not to guess identities. There is no Linear lane check, no ORA/PFI/JRF separation, and no secret redaction beyond the model-name scrub. Councils are written under the workspace `.council/` folder, which the runner marks ignored by git. Tests are `node --test` (the README says 36). One open issue asks about Korean UI text. No further commits after 0.5.0 were present at inspection.

**Prerequisites, from the README.** Orca 1.4.248 or newer, Node.js 20 or newer, `claude` signed in (required: it is a member and the chair), `codex` signed in (recommended GPT member), and `agy` signed in (recommended Gemini member). A missing member is skipped and the verdict says so. Two answers make a degraded council. One answer is not a council. Models default to `opus`, `gpt-6.1-sol`, and `gemini-4-argon-high`, overridable with `COUNCIL_CLAUDE_MODEL`, `COUNCIL_CODEX_MODEL`, and `COUNCIL_AGY_MODEL`.

**Pilot verdict for Royce's Orca ADE setup on the Mac mini: pilot-with-guardrails.** It is a usable reference for a blind A/B/C decision council and a live Orca tab, and it is not ready to drop in as Wingmate's Stage 0–4 council.

Reasons:

- The README says macOS has not been run yet. Royce's Orca host is a Mac mini, so a pilot starts with `node runner/council.mjs doctor` and a `--dry-run` on that machine.
- The chair is always Claude, the same family as one member. Stage 4 requires a chairman from a different family than the winner.
- Members share one project folder. Stage 0 requires separate Orca worktrees and a red-team seat.
- Effort is `high`, below the design-seat requirement of Codex `xhigh` and Claude `max`.
- `agy` is instructed not to read the repo. Stage 1 expects each seat to be able to inspect the shared repository read-only.
- There is no Stage 2 deterministic gate, no early exit, no Borda review, and no lane isolation.
- The plugin can type into terminals (`terminal:send`) and write the workspace. A pilot should run the terminal runner by hand first, keep councils off any `ORA` worktree, and not treat a `FAVOURED` line as G1 acceptance or as merge authority.

A guarded pilot may use `decision` mode on a JRF scratch worktree, with `--dry-run` first, models overridden to the Mac mini's configured ids, and the verdict copied into the observer note for Royce. It does not replace the Stage 0–4 design in this document.

## `orca` inside the agent sandbox (R36, 2026-10-07)

**Finding:** this is not a repo PATH or script bug. Do not "fix" it by exposing `orca` to the agent.

On 2026-10-07, `wingmate doctor` passed Orca reachability from the dispatcher host and reported `orca_from_sandbox` unreachable. The handoff is `docs/superpowers/handoff-2026-10-06.md` (updated that day). Ruling R36 is in `docs/superpowers/plans/2026-10-06-wingmate-core-loop-rulings.md`. Spec §16.2 records the same result.

Cause, in this tree:

- `src/orca/cli.ts` runs an absolute binary: `WINGMATE_ORCA_BIN` or `/usr/local/bin/orca`. The dispatcher does not depend on the agent's `PATH`.
- `src/kit/settings.ts` sets the Claude sandbox `filesystem.denyRead` to `~/`, so the agent cannot read Orca's runtime socket or auth token. `permissions.deny` also blocks `orca orchestration worker-start` and `dispatch`.
- `src/ops/probe.ts` probe `orca_from_sandbox` runs `command -v orca` or `/usr/local/bin/orca`, then `worktree current --json`. Anything other than an `ok: true` envelope is unreachable. That is the expected result inside the sandbox.
- Granting the home directory or Orca's runtime would give the agent the socket and the token (decision D14). That is the wrong fix.

Recommended fix, already the architecture: the coordinator writes a local spawn intent; the tick, outside the sandbox, launches the role agent (`docs/superpowers/specs/2026-10-05-wingmate-agents-design.md` §16.3). Legacy kits that still call Orca from inside the sandbox need a re-queue so they install the terminal-job kit. `doctor`'s `orca_from_sandbox` line says this, and points here.
