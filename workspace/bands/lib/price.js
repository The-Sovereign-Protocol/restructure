// SOL/USD price resolution with fallbacks.
//
// Pyth Hermes was the original plan, but `hermes.pyth.network` now answers
// 401 without an API key. Rather than depend on one authenticated service,
// try each source in order and record which one answered. The demo is honest
// about the source it used.

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const PYTH_SOL_USD_FEED =
  "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

const UA = {
  "user-agent":
    "bands-devnet-demo/0.1 (+https://github.com/The-Sovereign-Protocol/restructure)",
};

async function tryPyth() {
  const url = `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${PYTH_SOL_USD_FEED}`;
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`hermes ${res.status}`);
  const body = await res.json();
  const p = body && body.parsed && body.parsed[0];
  if (!p || !p.price) throw new Error("hermes: no parsed price");
  return {
    value: Number(p.price.price) * Math.pow(10, Number(p.price.expo)),
    source: "pyth-hermes",
    confidence: Number(p.price.conf),
    publishTime: Number(p.publish_time),
  };
}

async function tryJupiter() {
  const res = await fetch(`https://api.jup.ag/price/v3/price?ids=${SOL_MINT}`, {
    headers: UA,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`jupiter ${res.status}`);
  const body = await res.json();
  const p = body && body[SOL_MINT];
  if (!p || !p.usdPrice) throw new Error("jupiter: no price");
  return { value: Number(p.usdPrice), source: "jupiter", confidence: null, publishTime: null };
}

async function tryDexscreener() {
  const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${SOL_MINT}`, {
    headers: UA,
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`dexscreener ${res.status}`);
  const body = await res.json();
  const pairs = ((body && body.pairs) || [])
    .filter((p) => p.quoteToken && p.quoteToken.symbol === "USDC")
    .filter((p) => Number(p.liquidity && p.liquidity.usd) > 100_000)
    .sort((a, b) => Number(b.liquidity.usd) - Number(a.liquidity.usd));
  if (!pairs.length) throw new Error("dexscreener: no deep USDC pair");
  return {
    value: Number(pairs[0].priceUsd),
    source: "dexscreener",
    confidence: null,
    publishTime: null,
    pair: pairs[0].pairAddress,
  };
}

/**
 * Resolve SOL/USD. Tries Pyth, then Jupiter, then DexScreener.
 *
 * If every source fails we return a constant rather than nothing, but the
 * result is marked `fallback: true` and carries the per-source errors so the
 * UI can say so loudly. Settling a market on a stale price is a real risk —
 * do not hide it.
 */
export async function getSolUsd() {
  const errors = [];
  for (const [name, fn] of [
    ["pyth", tryPyth],
    ["jupiter", tryJupiter],
    ["dexscreener", tryDexscreener],
  ]) {
    try {
      return await fn();
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
    }
  }
  return { value: 56, source: "fallback-constant", fallback: true, errors };
}
