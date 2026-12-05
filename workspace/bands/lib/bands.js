// Price-band maths for the "Bands" wedge: N bands over a reference price.

export const MAX_LEGS = 8; // pm-AMM allows 2..32; the demo caps at 8 for rent.

/**
 * Band edges for `count` equal-width bands spanning ref*0.98 .. ref*1.02.
 * The first band is open-ended below, the last open-ended above.
 */
export function bandEdges(ref, count = 4) {
  const lo = ref * 0.98;
  const hi = ref * 1.02;
  const step = (hi - lo) / count;
  const edges = [];
  for (let i = 0; i < count; i++) {
    const a = lo + step * i;
    const b = lo + step * (i + 1);
    edges.push({
      label:
        i === 0
          ? `SOL < $${b.toFixed(2)}`
          : i === count - 1
            ? `SOL > $${a.toFixed(2)}`
            : `$${a.toFixed(2)} - $${b.toFixed(2)}`,
      low: i === 0 ? null : a,
      high: i === count - 1 ? null : b,
    });
  }
  return edges;
}

/** The bands themselves. */
export function bandsAround(ref, count = 4) {
  return bandEdges(ref, count);
}

/** Index of the band containing `price`. */
export function bandIndexFor(price, ref, count = 4) {
  const lo = ref * 0.98;
  const step = (ref * 1.02 - lo) / count;
  if (price < lo) return 0;
  const i = Math.floor((price - lo) / step);
  return Math.min(count - 1, Math.max(0, i));
}

/** The band containing the reference price itself — the at-the-money band. */
export function atMoneyIndex(count = 4) {
  return Math.floor(count / 2);
}

/** pm-AMM market/group names are 1..64 bytes; the SDK slices to 60. */
export function readableLegName(band, i) {
  return `Band ${i + 1}: ${band.label}`.slice(0, 48);
}

/** On-chain name fields are fixed-size byte arrays, zero-padded UTF-8. */
export function nameToString(name) {
  const bytes = Array.isArray(name) ? name : [];
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return Buffer.from(bytes.slice(0, end)).toString("utf8");
}

/**
 * The group name carries the reference price, so settlement can be stateless:
 * anyone can find the group on-chain, read the reference, and resolve it
 * without the creator's session. Format: `SOL bands ref=56.25 2026-12-05 14:20`.
 */
export function encodeGroupName(ref, at = new Date()) {
  const stamp = at.toISOString().slice(0, 16).replace("T", " ");
  return `SOL bands ref=${ref.toFixed(2)} ${stamp}`;
}

export function parseGroupName(name) {
  const s = typeof name === "string" ? name : nameToString(name);
  const m = s.match(/ref=([0-9]+(?:\.[0-9]+)?)/);
  return m ? Number(m[1]) : null;
}

/** Seed bps for a leg of an N-leg group (see attach_leg_to_group's ±1 bp rule). */
export function legSeedBps(legCount) {
  return Math.floor(10_000 / legCount);
}
