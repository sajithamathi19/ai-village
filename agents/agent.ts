// The decision loop, independent of which model answers (real Gemini, the mock, or a test double).
//   propose -> validate -> (one retry with the error) -> scripted fallback
import { scriptedAction } from "./schedule";
import type { Action, Decision, Perception, ValidationContext, VillagerPublic } from "./types";
import { validateAction } from "./validator";

export interface Proposal {
  action: Action | null;
  /** model name that answered, or "mock" */
  source: string;
}

export type Proposer = (retryError?: string) => Promise<Proposal>;

export async function decide(
  villager: VillagerPublic, perception: Perception, ctx: ValidationContext, propose: Proposer,
): Promise<Decision> {
  const t0 = Date.now();
  let error: string | undefined;
  let source = "scripted";
  for (let attempt = 1; attempt <= 2; attempt++) {
    let proposal: Proposal;
    try {
      proposal = await propose(error);
    } catch (e) {
      error = `model unavailable: ${(e as Error).message}`.slice(0, 200);
      break;   // no model answered at all: don't burn a retry on it
    }
    source = proposal.source;
    if (!proposal.action) {
      error = "no valid tool call";
      continue;
    }
    const v = validateAction(proposal.action, ctx);
    if (v.ok) {
      return { action: proposal.action, source, validFirstTry: attempt === 1, attempts: attempt, fallback: false,
               latencyMs: Date.now() - t0 };
    }
    error = v.error;
  }
  return { action: scriptedAction(villager, perception), source: "scripted", validFirstTry: false, attempts: 2,
           fallback: true, error: error ? `${source}: ${error}` : undefined, latencyMs: Date.now() - t0 };
}
