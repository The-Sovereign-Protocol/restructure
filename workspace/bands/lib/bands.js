// Price-band maths for the "Bands" wedge: N bands over a reference price.

export const SOL_USD_FEED =
  "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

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

/** Read SOL/USD from Pyth Hermes. */
export async function fetchSolUsd() {
  const url = `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${SOL_USD_FEED}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`hermes ${res.status}`);
  const body = await res.json();
  const p = body && body.parsed && body.parsed[0];
  if (!p || !p.price) throw new Error("no parsed Pyth price");
  return {
    value: Number(p.price.price) * Math.pow(10, Number(p.price.expo)),
    expo: Number(p.price.expo),
    conf: Number(p.price.conf),
    publishTime: Number(p.publish_time),
  };
}

/**
 * Seed bps for a leg of an N-leg group. pm-AMM's `attach_leg_to_group` requires
 * each leg seeded at floor(10_000/N) within ±1 bp so the ladder starts coherent.
 */
export function legSeedBps(legCount) {
  return Math.floor(10_000 / legCount);
}

export function readableLegName(band, i) {
  // pm-AMM market names are 1..64 bytes; the SDK slices to 60, keep it short.
  return `Band ${i + 1}: ${band.label}`.slice(0, 48);
}
