// The JRF-436 8-step circular agent loop. Review (step 3) and code review (step 6) are different passes.
// Clean validation is the only exit. Fix returns to Design. Nothing in this module merges a pull request.
import { z } from "zod";
import { WingmateError } from "../shared/errors";
import { ADR_ID } from "./lanes";

export const LOOP_STEPS = [
  "design",
  "coding",
  "review",
  "deployment",
  "testing",
  "codeReview",
  "validation",
  "fix",
] as const;
export type LoopStep = (typeof LOOP_STEPS)[number];

export const LOOP_POSITIONS = [...LOOP_STEPS, "raise-pr", "royce-review"] as const;
export type LoopPosition = (typeof LOOP_POSITIONS)[number];

const CLOCKWISE: Record<Exclude<LoopStep, "validation" | "fix">, LoopStep> = {
  design: "coding",
  coding: "review",
  review: "deployment",
  deployment: "testing",
  testing: "codeReview",
  codeReview: "validation",
};

export const AgentLoopSchema = z.object({
  adr: z.literal(ADR_ID).default(ADR_ID),
  path: z.enum(["project", "ad-hoc-full", "ad-hoc-fast"]).default("project"),
  route: z
    .enum([
      "linear-label-poll",
      "linear-direct-assignment",
      "github-issue-pull",
      "github-direct-assignment",
      "ad-hoc",
    ])
    .default("linear-label-poll"),
  step: z.enum(LOOP_POSITIONS).default("design"),
  cycle: z.number().int().min(1).default(1),
  validation: z.enum(["pending", "clean", "issues"]).default("pending"),
  coordinator: z.enum(["orca", "antigravity"]).default("orca"),
  bypass: z.boolean().default(false),
  prRaised: z.boolean().default(false),
  mergedBy: z.enum(["royce"]).nullable().default(null),
  autoMerge: z.literal(false).default(false),
  exitVia: z.enum(["validation", "dispatcher-gates"]).nullable().default(null),
});
export type AgentLoopState = z.infer<typeof AgentLoopSchema>;

export type LoopEvent =
  | { type: "step_done" }
  | { type: "validation_clean" }
  | { type: "validation_issues" }
  | { type: "raise_pr" }
  | { type: "enter_royce_gate" };

export function initialAgentLoop(
  over: Partial<Omit<AgentLoopState, "adr" | "autoMerge">> = {},
): AgentLoopState {
  return AgentLoopSchema.parse(over);
}

export function assertNoAutoMerge(loop: { autoMerge: boolean }): void {
  if (loop.autoMerge !== false) {
    throw new WingmateError(
      "auto_merge_forbidden",
      "JRF-436: auto-merge is disabled; only Royce merges",
      "leave the PR at the Royce review gate",
    );
  }
}

/** Always refuses. There is no code path that merges a pull request on its own. */
export function attemptAutoMerge(): never {
  throw new WingmateError(
    "auto_merge_forbidden",
    "JRF-436: auto-merge is disabled; only Royce merges, and this call does not reach GitHub",
    "Royce reviews the PR and merges it",
  );
}

const refuse = (code: string, message: string): never => {
  throw new WingmateError(code, message);
};

function assertInLoop(loop: AgentLoopState): void {
  if (loop.bypass || loop.path === "ad-hoc-fast") {
    refuse("fast_path_bypass", "the fast path bypasses the agent loop and posts updates directly");
  }
}

/** One clockwise step, a validation exit, or the fix → design return. Steps cannot be skipped. */
export function applyLoopEvent(loop: AgentLoopState, event: LoopEvent): AgentLoopState {
  assertNoAutoMerge(loop);
  assertInLoop(loop);
  if (event.type === "step_done") {
    if (loop.step === "fix") {
      return AgentLoopSchema.parse({
        ...loop,
        step: "design",
        cycle: loop.cycle + 1,
        validation: "pending",
        prRaised: false,
        exitVia: null,
      });
    }
    if (loop.step === "validation") {
      refuse("loop_event", "validation ends with validation_clean or validation_issues, not step_done");
    }
    const next = CLOCKWISE[loop.step as keyof typeof CLOCKWISE];
    if (!next) refuse("loop_event", `${loop.step} does not take step_done`);
    return AgentLoopSchema.parse({ ...loop, step: next, validation: "pending" });
  }
  if (event.type === "validation_issues") {
    if (loop.step !== "validation") refuse("loop_event", "validation_issues is only valid at validation");
    return AgentLoopSchema.parse({ ...loop, step: "fix", validation: "issues", exitVia: null });
  }
  if (event.type === "validation_clean") {
    if (loop.step !== "validation") refuse("loop_event", "validation_clean is only valid at validation");
    return AgentLoopSchema.parse({ ...loop, validation: "clean", exitVia: "validation" });
  }
  if (event.type === "raise_pr") {
    if (loop.step !== "validation" || loop.validation !== "clean") {
      refuse("loop_not_clear", "Raise PR only follows a clean Validation");
    }
    return AgentLoopSchema.parse({ ...loop, step: "raise-pr", prRaised: true });
  }
  if (loop.step !== "raise-pr") refuse("loop_event", "the Royce gate is only entered from Raise PR");
  return AgentLoopSchema.parse({ ...loop, step: "royce-review" });
}

/** Throws when this loop must not open a pull request. Call it before any push. */
export function assertLoopCanRaise(loop: AgentLoopState): void {
  assertNoAutoMerge(loop);
  if (loop.bypass || loop.path === "ad-hoc-fast") {
    refuse("fast_path_no_pr", "the fast path posts updates and does not raise a PR");
  }
  if (loop.validation === "issues" || loop.step === "fix") {
    refuse("loop_not_clear", "Validation found issues; Fix loops back to Design before another PR");
  }
}

/**
 * Park a guarded publish at the Royce gate. Only a validation step that is already clean exits as
 * `exitVia: validation`. A pending validation, and any earlier step, uses the dispatcher gates that
 * cleared as the evidence (`exitVia: dispatcher-gates`). Issues, Fix, and the fast path throw before
 * a pull request exists. This never merges.
 */
export function releaseToRoyceGate(loop: AgentLoopState): AgentLoopState {
  assertLoopCanRaise(loop);
  if (loop.step === "royce-review") return loop;
  if (loop.step === "raise-pr") return applyLoopEvent(loop, { type: "enter_royce_gate" });
  const exitVia =
    loop.step === "validation" && loop.validation === "clean" ? "validation" : "dispatcher-gates";
  let next: AgentLoopState =
    loop.step === "validation" ? loop : { ...loop, step: "validation", validation: "pending" };
  if (next.validation !== "clean") next = applyLoopEvent(next, { type: "validation_clean" });
  next = applyLoopEvent(next, { type: "raise_pr" });
  next = applyLoopEvent(next, { type: "enter_royce_gate" });
  return AgentLoopSchema.parse({ ...next, exitVia });
}

/** Records that Royce merged. It does not call GitHub. */
export function recordRoyceMerge(
  loop: AgentLoopState,
  actor: string,
): { loop: AgentLoopState; githubMerge: false } {
  assertNoAutoMerge(loop);
  if (actor !== "royce") {
    refuse("merge_forbidden", "only Royce merges");
  }
  if (loop.step !== "royce-review") {
    refuse("merge_forbidden", "Royce merges only from the PR review gate");
  }
  return { loop: AgentLoopSchema.parse({ ...loop, mergedBy: "royce" }), githubMerge: false };
}
