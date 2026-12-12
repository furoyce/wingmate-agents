// R36 (verified 2026-10-07): `orca` from inside the kit sandbox.
// This is not a PATH bug in the repo. The dispatcher resolves an absolute binary.
export const ORCA_SANDBOX_FINDING = {
  id: "R36",
  observed: "2026-10-07",
  adr: "JRF-436",
  symptom:
    "doctor check orca_from_sandbox: the orca CLI does not return an ok envelope from inside the kit sandbox",
  host: "The dispatcher host reaches Orca. src/orca/cli.ts uses WINGMATE_ORCA_BIN or the absolute path /usr/local/bin/orca, not a PATH search.",
  cause:
    "The kit sandbox sets filesystem.denyRead to the home directory, so an agent cannot read Orca's runtime socket or auth token. permissions.deny also blocks `orca orchestration worker-start` and `dispatch`. The doctor probe runs that absolute binary (`command -v orca` or /usr/local/bin/orca) and treats a missing ok:true envelope as unreachable. The 2026-10-07 handoff recorded host reachability as a pass and sandbox reachability as a fail.",
  doNot:
    "Do not put Orca's runtime, the home directory, or a broader PATH into the agent sandbox. That would hand the agent Orca's socket and token (D14).",
  fix: "Dispatcher-executed spawn, which this repo already implements. The coordinator writes a local spawn intent; the tick, outside the sandbox, launches the role agent. Legacy kits that still call Orca from inside the sandbox need a re-queue so they pick up the terminal-job kit. See docs/a2a-jrf-436.md.",
} as const;
