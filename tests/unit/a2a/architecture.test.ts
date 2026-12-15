import { describe, expect, test } from "bun:test";
import { deliverComms, planComms } from "../../../src/a2a/comms";
import { ADR_URL, LANES, laneAdmitsIdentifier } from "../../../src/a2a/lanes";
import {
  LOOP_STEPS,
  applyLoopEvent,
  attemptAutoMerge,
  initialAgentLoop,
  recordRoyceMerge,
  releaseToRoyceGate,
} from "../../../src/a2a/loop";
import { ORCA_SANDBOX_FINDING } from "../../../src/a2a/orcaSandbox";
import {
  type OpenTicket,
  admitProjectPickup,
  claimIfUnclaimed,
  openAdHoc,
  projectRoute,
} from "../../../src/a2a/pickup";
import { ORCA_DEFAULT_BIN } from "../../../src/orca/cli";

const walkToValidation = () => {
  let loop = initialAgentLoop();
  for (let i = 0; i < LOOP_STEPS.length - 2; i++) loop = applyLoopEvent(loop, { type: "step_done" });
  return loop;
};

describe("JRF-436 agent loop", () => {
  test("walks the eight steps clockwise, and review is not code review", () => {
    expect([...LOOP_STEPS]).toEqual([
      "design",
      "coding",
      "review",
      "deployment",
      "testing",
      "codeReview",
      "validation",
      "fix",
    ]);
    const atValidation = walkToValidation();
    expect(atValidation.step).toBe("validation");
    expect(atValidation.cycle).toBe(1);
    let loop = initialAgentLoop();
    loop = applyLoopEvent(loop, { type: "step_done" });
    loop = applyLoopEvent(loop, { type: "step_done" });
    expect(loop.step).toBe("review");
    loop = applyLoopEvent(loop, { type: "step_done" });
    expect(loop.step).toBe("deployment");
  });

  test("validation issues return to design through fix, and a later clean pass reaches Royce without merging", () => {
    let loop = walkToValidation();
    loop = applyLoopEvent(loop, { type: "validation_issues" });
    expect(loop).toMatchObject({ step: "fix", validation: "issues" });
    expect(() => releaseToRoyceGate(loop)).toThrow(/Fix loops back to Design/);
    loop = applyLoopEvent(loop, { type: "step_done" });
    expect(loop).toMatchObject({ step: "design", cycle: 2, validation: "pending" });
    for (let i = 0; i < LOOP_STEPS.length - 2; i++) loop = applyLoopEvent(loop, { type: "step_done" });
    loop = applyLoopEvent(loop, { type: "validation_clean" });
    loop = applyLoopEvent(loop, { type: "raise_pr" });
    loop = applyLoopEvent(loop, { type: "enter_royce_gate" });
    expect(loop).toMatchObject({
      step: "royce-review",
      prRaised: true,
      autoMerge: false,
      mergedBy: null,
      exitVia: "validation",
      cycle: 2,
    });
    expect(() => recordRoyceMerge(loop, "orca")).toThrow(/only Royce merges/);
    const merged = recordRoyceMerge(loop, "royce");
    expect(merged.githubMerge).toBe(false);
    expect(merged.loop.mergedBy).toBe("royce");
    expect(() => attemptAutoMerge()).toThrow(/auto-merge is disabled/);
  });

  test("pending validation is dispatcher evidence, and a clean pass is the validation exit", () => {
    const pending = walkToValidation();
    expect(pending).toMatchObject({ step: "validation", validation: "pending" });
    expect(releaseToRoyceGate(pending).exitVia).toBe("dispatcher-gates");
    const clean = applyLoopEvent(pending, { type: "validation_clean" });
    expect(releaseToRoyceGate(clean).exitVia).toBe("validation");
  });

  test("a guarded publish from design parks at the Royce gate and does not merge", () => {
    const parked = releaseToRoyceGate(initialAgentLoop());
    expect(parked).toMatchObject({
      step: "royce-review",
      exitVia: "dispatcher-gates",
      prRaised: true,
      autoMerge: false,
      mergedBy: null,
    });
  });

  test("refuses to skip validation or to step the fast path", () => {
    expect(() => applyLoopEvent(initialAgentLoop(), { type: "raise_pr" })).toThrow(/clean Validation/);
    const fast = openAdHoc("simple");
    expect(fast).toMatchObject({ path: "ad-hoc-fast", bypass: true, route: "ad-hoc" });
    expect(() => applyLoopEvent(fast, { type: "step_done" })).toThrow(/fast path/);
    expect(() => releaseToRoyceGate(fast)).toThrow(/does not raise a PR/);
    expect(openAdHoc("complex")).toMatchObject({ path: "ad-hoc-full", bypass: false, step: "design" });
  });
});

describe("JRF-436 lanes and pickup", () => {
  test("ORA is sealed and ADI stays on PFI", () => {
    expect(LANES.work).toMatchObject({ team: "ORA", sealed: true });
    expect(LANES.adi).toMatchObject({ team: "ADI", workspaceKey: "PFI", sealed: false });
    expect(LANES.family.team).toBe("JRF");
    expect(LANES.personal.team).toBe("JRF");
    expect(laneAdmitsIdentifier("personal", "ORA-9").ok).toBe(false);
    expect(laneAdmitsIdentifier("work", "ORA-9").ok).toBe(true);
    expect(laneAdmitsIdentifier("work", "JRF-9").ok).toBe(false);
    expect(laneAdmitsIdentifier("adi", "ADI-3").ok).toBe(true);
    expect(laneAdmitsIdentifier("family", "ADI-3").ok).toBe(false);
    expect(laneAdmitsIdentifier("family", "JRF-3").ok).toBe(true);
  });

  test("the four project routes share one atomic guard", () => {
    expect(projectRoute("linear", false)).toBe("linear-label-poll");
    expect(projectRoute("linear", true)).toBe("linear-direct-assignment");
    expect(projectRoute("github", false)).toBe("github-issue-pull");
    expect(projectRoute("github", true)).toBe("github-direct-assignment");
    const owner = "71aef180-1742-4a76-8d49-51f14e8ada1e";
    expect(
      admitProjectPickup({
        identifier: "JRF-1",
        lane: "personal",
        stateType: "unstarted",
        assigneeId: owner,
        actorId: owner,
        lockHolder: null,
        direct: false,
      }),
    ).toEqual({ ok: true, route: "linear-label-poll" });
    expect(
      admitProjectPickup({
        identifier: "JRF-1",
        lane: "personal",
        stateType: "unstarted",
        assigneeId: owner,
        actorId: owner,
        lockHolder: null,
        direct: true,
      }),
    ).toEqual({ ok: true, route: "linear-direct-assignment" });
    expect(
      admitProjectPickup({
        identifier: "ORA-1",
        lane: "personal",
        stateType: "unstarted",
        assigneeId: null,
        actorId: owner,
        lockHolder: null,
      }).ok,
    ).toBe(false);
    expect(
      admitProjectPickup({
        identifier: "JRF-1",
        lane: "personal",
        stateType: "started",
        assigneeId: null,
        actorId: owner,
        lockHolder: null,
      }),
    ).toMatchObject({ ok: false, reason: "already_claimed" });
    expect(
      admitProjectPickup({
        identifier: "JRF-1",
        lane: "family",
        stateType: "unstarted",
        assigneeId: "someone-else",
        actorId: owner,
        lockHolder: null,
      }),
    ).toMatchObject({ ok: false, reason: "assignee_mismatch" });
    expect(
      admitProjectPickup({
        identifier: "JRF-8",
        lane: "personal",
        stateType: "unstarted",
        assigneeId: null,
        actorId: owner,
        lockHolder: "other-agent",
        source: "github",
      }),
    ).toMatchObject({ ok: false, reason: "claim_locked" });

    const registry = new Map<string, OpenTicket>([
      ["JRF-7", { status: "unclaimed", assignee: null, lockHolder: null }],
    ]);
    expect(claimIfUnclaimed(registry, "JRF-7", owner)).toEqual({ ok: true });
    expect(registry.get("JRF-7")?.status).toBe("in-progress");
    expect(claimIfUnclaimed(registry, "JRF-7", owner)).toEqual({ ok: false, reason: "already_claimed" });
  });
});

describe("JRF-436 communications and the orca sandbox", () => {
  test("primary channels run in the requested order, then a crosswalk ping", () => {
    const seen: string[] = [];
    const plan = deliverComms(["muse", "linear", "muse"], {
      muse: () => seen.push("muse"),
      linear: () => seen.push("linear"),
      crosswalkPing: () => seen.push("crosswalk"),
    });
    expect(plan).toEqual({ posted: ["muse", "linear"], crosswalk: "secondary-ping" });
    expect(seen).toEqual(["muse", "linear", "crosswalk"]);
    expect(planComms(["github", "captain-barnacles"]).posted).toEqual(["github", "captain-barnacles"]);
    expect(() => planComms(["crosswalk"])).toThrow(/secondary/);
    expect(() => planComms([])).toThrow(/at least one/);
  });

  test("the Oct 7 orca miss is the sandbox, not a PATH lookup", () => {
    expect(ORCA_DEFAULT_BIN).toBe(process.env.WINGMATE_ORCA_BIN ?? "/usr/local/bin/orca");
    expect(ORCA_DEFAULT_BIN.startsWith("/")).toBe(true);
    expect(ORCA_SANDBOX_FINDING.id).toBe("R36");
    expect(ORCA_SANDBOX_FINDING.adr).toBe("JRF-436");
    expect(ORCA_SANDBOX_FINDING.cause).toContain("denyRead");
    expect(ORCA_SANDBOX_FINDING.cause).toContain("/usr/local/bin/orca");
    expect(ORCA_SANDBOX_FINDING.doNot).toContain("Do not");
    expect(ORCA_SANDBOX_FINDING.fix).toContain("Dispatcher-executed spawn");
    expect(ADR_URL).toContain("JRF-436");
  });
});
