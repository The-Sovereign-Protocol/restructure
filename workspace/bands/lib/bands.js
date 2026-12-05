// Price-band maths for the "Bands" wedge: N bands over a reference price.

export const MAX_LEGS = 8; // pm-AMM allows 2..32; the demo caps at 8 for rent.

/**
 * Four bands bracketing a reference price: below, below-mid, mid-above, above.
 * ±2% is wide enough that a short-dated market usually lands inside, narrow
 * enough that the four outcomes are genuinely distinct.
 */
export function bandsAround(ref) {
  const lo = ref * 0.98;
  const mid = ref;
  const hi = ref * 1.02;
  return [
    { label: `SOL < $${lo.toFixed(2)}`, low: null, high: lo },
    { label: `$${lo.toFixed(2)} – $${mid.toFixed(2)}`, low: lo, high: mid },
    { label: `$${mid.toFixed(2)} – $${hi.toFixed(2)}`, low: mid, high: hi },
    { label: `SOL > $${hi.toFixed(2)}`, low: hi, high: null },
  ];
}

export function bandIndexFor(price, ref) {
  if (price < ref * 0.98) return 0;
  if (price < ref) return 1;
  if (price < ref * 1.02) return 2;
  return 3;
}

/** pm-AMM market/group names are 1..64 bytes; the SDK slices to 60. */
export function readableLegName(band, i) {
  return `Band ${i + 1}: ${band.label}`.slice(0, 48);
}

/** On-chain name fields are fixed-size byte arrays, zero-padded. */
export function nameToString(name) {
  const bytes = Array.isArray(name) ? name : [];
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return String.fromCharCode(...bytes.slice(0, end));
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
