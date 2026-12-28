/** The two reads use the same project's owner session. A cron tick can land between them. */
export type ForecastProofSnapshot = {
  latest: { version?: number; computedAt?: string; mode?: string } | null;
  state: { last_version: number; last_computed_at: string } | null;
  cadence?: string;
};

export async function readForecastProof(readPair: () => Promise<ForecastProofSnapshot>, now = Date.now) {
  let snapshot = await readPair();
  if (!snapshot.latest && !snapshot.state) return null;
  // MCP is read first. Only a higher state version can be a new write between the reads.
  if (snapshot.state && snapshot.state.last_version > (snapshot.latest?.version ?? 0)) {
    snapshot = await readPair();
  }
  const { latest, state, cadence } = snapshot;
  if (!latest || !state || !Number.isInteger(latest.version) || latest.version !== state.last_version || state.last_version < 1) {
    throw new Error("The stored forecast version and its scheduler state do not match.");
  }
  const recomputedAt = Date.parse(state.last_computed_at);
  const ageDays = (now() - recomputedAt) / 86_400_000;
  if (!(Date.parse(latest.computedAt ?? "") <= recomputedAt && ageDays >= 0 && ageDays < 8)) {
    throw new Error("The stored version must precede a recompute within the past eight days.");
  }
  return { latest, cadence, ageDays };
}
