import type { RemoveCosts } from "../../transcript.ts";
import { removeCostsFromEvents } from "../event-costs.ts";
import { parseEvent } from "./events.ts";

export const removeCosts: RemoveCosts = (transcript) =>
  removeCostsFromEvents(transcript, parseEvent);
