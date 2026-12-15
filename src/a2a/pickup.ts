// Project pickup routes and the duplicate-prevention guard (JRF-436).
// The guard decides in one synchronous turn: no await between the unclaimed check and the claim write.
import type { LaneId } from "./lanes";
import { laneAdmitsIdentifier } from "./lanes";
import { type AgentLoopState, initialAgentLoop } from "./loop";

export const PROJECT_ROUTES = [
  "linear-label-poll",
  "linear-direct-assignment",
  "github-issue-pull",
  "github-direct-assignment",
] as const;
export type ProjectRoute = (typeof PROJECT_ROUTES)[number];

export type GuardReason = "already_claimed" | "assignee_mismatch" | "claim_locked" | "lane_sealed";

export interface PickupInput {
  identifier: string;
  lane: LaneId;
  /** Linear workflow state type. Only `unstarted` is still unclaimed. */
  stateType: string;
  assigneeId: string | null;
  actorId: string;
  lockHolder: string | null;
  source?: "linear" | "github";
  /** Orca assigned this item to the actor and the label poll is not required. */
  direct?: boolean;
}

export function projectRoute(source: "linear" | "github", direct: boolean): ProjectRoute {
  if (source === "linear") return direct ? "linear-direct-assignment" : "linear-label-poll";
  return direct ? "github-direct-assignment" : "github-issue-pull";
}

/**
 * Atomic admission for one project-path item. Callers must not await between this check and persisting
 * the claim (the record file is created with O_EXCL immediately afterwards).
 */
export function admitProjectPickup(
  input: PickupInput,
): { ok: true; route: ProjectRoute } | { ok: false; reason: GuardReason; detail: string } {
  const lane = laneAdmitsIdentifier(input.lane, input.identifier);
  if (!lane.ok) return { ok: false, reason: "lane_sealed", detail: lane.detail };
  if (input.lockHolder && input.lockHolder !== input.actorId) {
    return { ok: false, reason: "claim_locked", detail: `lock held by ${input.lockHolder}` };
  }
  if (input.stateType !== "unstarted") {
    return {
      ok: false,
      reason: "already_claimed",
      detail: `state ${input.stateType} is already past unclaimed`,
    };
  }
  if (input.assigneeId && input.assigneeId !== input.actorId) {
    return {
      ok: false,
      reason: "assignee_mismatch",
      detail: "assignee does not match the claiming actor",
    };
  }
  return { ok: true, route: projectRoute(input.source ?? "linear", input.direct === true) };
}

export interface OpenTicket {
  status: "unclaimed" | "in-progress";
  assignee: string | null;
  lockHolder: string | null;
}

/**
 * Compare-and-set on an in-memory registry. The mutation is synchronous, so a second caller on this turn
 * observes `in-progress` and skips the item.
 */
export function claimIfUnclaimed(
  registry: Map<string, OpenTicket>,
  id: string,
  actor: string,
): { ok: true } | { ok: false; reason: Exclude<GuardReason, "lane_sealed"> } {
  const cur = registry.get(id);
  if (!cur || cur.status !== "unclaimed") return { ok: false, reason: "already_claimed" };
  if (cur.lockHolder && cur.lockHolder !== actor) return { ok: false, reason: "claim_locked" };
  if (cur.assignee && cur.assignee !== actor) return { ok: false, reason: "assignee_mismatch" };
  registry.set(id, { status: "in-progress", assignee: actor, lockHolder: actor });
  return { ok: true };
}

export function classifyAdHoc(complexity: "simple" | "complex"): {
  path: "ad-hoc-fast" | "ad-hoc-full";
  bypass: boolean;
} {
  if (complexity === "simple") return { path: "ad-hoc-fast", bypass: true };
  return { path: "ad-hoc-full", bypass: false };
}

/** Ad hoc work goes straight to an agent. Simple tasks bypass the loop; complex ones enter it at Design. */
export function openAdHoc(
  complexity: "simple" | "complex",
  coordinator: "orca" | "antigravity" = "orca",
): AgentLoopState {
  const branch = classifyAdHoc(complexity);
  return initialAgentLoop({
    path: branch.path,
    route: "ad-hoc",
    bypass: branch.bypass,
    coordinator,
    step: "design",
  });
}
