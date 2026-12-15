// Parallel communication channels (JRF-436). Any non-empty subset, any order.
// Crosswalk is not a channel here: it is only a wake-up ping after a primary post.
import { WingmateError } from "../shared/errors";

export const PRIMARY_CHANNELS = ["linear", "github", "captain-barnacles", "muse"] as const;
export type PrimaryChannel = (typeof PRIMARY_CHANNELS)[number];

const PRIMARY = new Set<string>(PRIMARY_CHANNELS);

export function planComms(channels: readonly string[]): {
  posted: PrimaryChannel[];
  crosswalk: "secondary-ping";
} {
  if (channels.length === 0) {
    throw new WingmateError("comms_empty", "name at least one primary channel");
  }
  const posted: PrimaryChannel[] = [];
  for (const channel of channels) {
    if (channel === "crosswalk") {
      throw new WingmateError(
        "comms_channel",
        "Crosswalk is a secondary wake-up ping, not a primary channel",
      );
    }
    if (!PRIMARY.has(channel)) {
      throw new WingmateError("comms_channel", `${channel} is not a primary channel`);
    }
    const name = channel as PrimaryChannel;
    if (!posted.includes(name)) posted.push(name);
  }
  return { posted, crosswalk: "secondary-ping" };
}

export interface CommSinks {
  linear?: () => void;
  github?: () => void;
  "captain-barnacles"?: () => void;
  muse?: () => void;
  crosswalkPing?: () => void;
}

/** Delivers the named primary channels in the given order, then the Crosswalk ping. */
export function deliverComms(
  channels: readonly string[],
  sinks: CommSinks,
): { posted: PrimaryChannel[]; crosswalk: "secondary-ping" } {
  const plan = planComms(channels);
  for (const channel of plan.posted) sinks[channel]?.();
  sinks.crosswalkPing?.();
  return plan;
}
