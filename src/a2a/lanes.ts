// Linear lanes from ADR JRF-436. ORA is sealed: it never shares a workspace with a non-Oracle lane.
export const ADR_ID = "JRF-436" as const;
export const ADR_URL =
  "https://linear.app/jrf/issue/JRF-436/adr-agent-to-agent-communication-architecture" as const;

export const LANE_IDS = ["work", "adi", "family", "personal"] as const;
export type LaneId = (typeof LANE_IDS)[number];

export interface LaneSpec {
  team: "ORA" | "ADI" | "JRF";
  /** PentForge's Linear workspace key is PFI; the team key is ADI. */
  workspaceKey: "ORA" | "PFI" | "JRF";
  sealed: boolean;
  title: string;
}

export const LANES: Record<LaneId, LaneSpec> = {
  work: { team: "ORA", workspaceKey: "ORA", sealed: true, title: "Oracle" },
  adi: { team: "ADI", workspaceKey: "PFI", sealed: false, title: "Adi collab" },
  family: { team: "JRF", workspaceKey: "JRF", sealed: false, title: "Family" },
  personal: { team: "JRF", workspaceKey: "JRF", sealed: false, title: "Personal" },
};

/** Lane used when a project omits `lane`. ORA and ADI default to their own lanes; every other team starts personal. */
export function defaultLane(team: string): LaneId {
  if (team === "ORA") return "work";
  if (team === "ADI") return "adi";
  return "personal";
}

const PREFIX = /^([A-Z][A-Z0-9]+)-\d+$/;

export function issueTeamPrefix(identifier: string): string | null {
  return PREFIX.exec(identifier)?.[1] ?? null;
}

/**
 * ORA identifiers only enter the sealed work lane, and that lane only accepts ORA.
 * ADI identifiers only enter the PFI/ADI lane. JRF identifiers enter family or personal.
 */
export function laneAdmitsIdentifier(
  lane: LaneId,
  identifier: string,
): { ok: true } | { ok: false; detail: string } {
  const prefix = issueTeamPrefix(identifier);
  const spec = LANES[lane];
  if (spec.sealed || lane === "work" || prefix === "ORA") {
    if (prefix === "ORA" && lane === "work") return { ok: true };
    return {
      ok: false,
      detail: `ORA is sealed: ${identifier} cannot be claimed on the ${lane} lane`,
    };
  }
  if (lane === "adi" || prefix === "ADI") {
    if (prefix === "ADI" && lane === "adi") return { ok: true };
    return {
      ok: false,
      detail: `${identifier} cannot be claimed on the ${lane} lane (ADI stays on workspace PFI)`,
    };
  }
  if (prefix !== spec.team) {
    return {
      ok: false,
      detail: `${identifier} is team ${prefix ?? "unknown"}, which is not ${spec.team}`,
    };
  }
  return { ok: true };
}
