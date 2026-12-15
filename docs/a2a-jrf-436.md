# Agent-to-Agent loop (JRF-436)

**ADR:** [JRF-436 — Agent-to-Agent Communication Architecture](https://linear.app/jrf/issue/JRF-436/adr-agent-to-agent-communication-architecture)
**Status:** Finalized by Royce, December 11, 2026. This repo implements that decision. It does not auto-merge.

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

![A2A architecture workflow (generic)](assets/a2a-architecture-workflow.gif)

*A2A architecture workflow (generic).*

The loop:

1. Design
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

## `orca` inside the agent sandbox (R36, 2026-10-07)

**Finding:** this is not a repo PATH or script bug. Do not "fix" it by exposing `orca` to the agent.

On 2026-10-07, `wingmate doctor` passed Orca reachability from the dispatcher host and reported `orca_from_sandbox` unreachable. The handoff is `docs/superpowers/handoff-2026-10-06.md` (updated that day). Ruling R36 is in `docs/superpowers/plans/2026-10-06-wingmate-core-loop-rulings.md`. Spec §16.2 records the same result.

Cause, in this tree:

- `src/orca/cli.ts` runs an absolute binary: `WINGMATE_ORCA_BIN` or `/usr/local/bin/orca`. The dispatcher does not depend on the agent's `PATH`.
- `src/kit/settings.ts` sets the Claude sandbox `filesystem.denyRead` to `~/`, so the agent cannot read Orca's runtime socket or auth token. `permissions.deny` also blocks `orca orchestration worker-start` and `dispatch`.
- `src/ops/probe.ts` probe `orca_from_sandbox` runs `command -v orca` or `/usr/local/bin/orca`, then `worktree current --json`. Anything other than an `ok: true` envelope is unreachable. That is the expected result inside the sandbox.
- Granting the home directory or Orca's runtime would give the agent the socket and the token (decision D14). That is the wrong fix.

Recommended fix, already the architecture: the coordinator writes a local spawn intent; the tick, outside the sandbox, launches the role agent (`docs/superpowers/specs/2026-10-05-wingmate-agents-design.md` §16.3). Legacy kits that still call Orca from inside the sandbox need a re-queue so they install the terminal-job kit. `doctor`'s `orca_from_sandbox` line says this, and points here.
