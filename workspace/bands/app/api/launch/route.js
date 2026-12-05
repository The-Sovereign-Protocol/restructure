import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { estimateSwapOutput } from "@pm-amm/sdk/math";
import {
  balances,
  claimFaucet,
  confirmSignature,
  explorerTx,
  getBuilder,
  marketState,
} from "@/lib/pmamm";
import { bandsAround, fetchSolUsd, readableLegName } from "@/lib/bands";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

const MICRO = 1_000_000; // mUSDC has 6 decimals

/**
 * Launch the demo: one binary market + one N-band GroupMarket, then swap on
 * both. Every step is a real devnet transaction; every signature is verified
 * before the route returns.
 */
export async function POST(req) {
  const started = new Date().toISOString();
  const body = await req.json().catch(() => ({}));
  const durationSecs = Math.max(301, Number(body.durationSecs) || 330);
  const legCount = Math.min(8, Math.max(2, Number(body.legCount) || 4));
  const budgetPerLegUsdc = Number(body.budgetPerLegUsdc) || 25;

  const steps = [];
  const fail = (name, err) => {
    const detail = (err && err.message ? err.message : String(err))
      .replace(/\s+/g, " ")
      .slice(0, 300);
    steps.push({ name, ok: false, detail });
    return NextResponse.json({ ok: false, error: `${name}: ${detail}`, steps, started }, { status: 500 });
  };

  let bals;
  try {
    bals = await balances();
  } catch (e) {
    return fail("builder wallet", e);
  }

  // Top up mUSDC if the builder is short. The faucet gives 1,000 per wallet
  // per hour, so this is a no-op on any run after the first.
  if (bals.usdc < budgetPerLegUsdc * legCount + 25) {
    try {
      const f = await claimFaucet();
      steps.push({ name: "faucet", ok: true, detail: `${f.amount ?? "?"} mUSDC` });
      bals = await balances();
    } catch (e) {
      steps.push({ name: "faucet", ok: false, detail: e.message.slice(0, 200) });
    }
  }

  // Reference price → band ladder.
  let reference;
  try {
    reference = await fetchSolUsd();
  } catch (e) {
    return fail("pyth reference", e);
  }
  const bands = bandsAround(reference.value).slice(0, legCount);

  const { client, kp } = getBuilder();
  const sigs = [];

  /** Swap 2 mUSDC into YES on a market, with a real slippage bound. */
  async function swapYes(pda) {
    const m = await client.fetchMarket(pda);
    const st = marketState(m);
    const amountIn = 2 * MICRO;
    // SDK math is fee-unaware; pm-AMM charges 2% on the USDC leg.
    const { output } = estimateSwapOutput(st.x, st.y, st.lEff, amountIn * 0.98, "yes");
    const sig = await client.send.swap(pda, "usdcToYes", amountIn, Math.floor(output * 0.99));
    sigs.push(sig);
    return { sig, price: st.price };
  }

  // ---- binary market ---------------------------------------------------
  let binary = null;
  try {
    const r = await client.send.createMarket({
      name: `Bands binary ${new Date().toISOString().slice(0, 16)}`.slice(0, 64),
      durationSecs,
      initialPriceBps: 5000,
      depositUsdc: 20,
    });
    binary = { marketId: r.marketId, pda: new PublicKey(r.marketPda) };
    sigs.push(r.signature);
    steps.push({ name: "create binary market", ok: true, signature: r.signature, marketId: r.marketId });
  } catch (e) {
    return fail("create binary market", e);
  }

  try {
    const { sig, price } = await swapYes(binary.pda);
    steps.push({ name: "swap on binary market", ok: true, signature: sig, price });
  } catch (e) {
    steps.push({ name: "swap on binary market", ok: false, detail: e.message.slice(0, 200) });
  }

  // ---- N-band group ----------------------------------------------------
  let group = null;
  try {
    const r = await client.flows.createGroup(
      {
        name: `SOL bands ${new Date().toISOString().slice(0, 16)}`.slice(0, 64),
        legNames: bands.map((b, i) => readableLegName(b, i)),
        durationSecs,
        budgetPerLegUsdc,
      },
      (label) => steps.push({ name: `group: ${label}`, ok: true }),
    );
    group = { groupId: r.groupId, pda: new PublicKey(r.groupPda), legIds: r.legMarketIds };
    steps.push({ name: "create group market", ok: true, groupId: r.groupId });
  } catch (e) {
    return fail("create group market", e);
  }

  try {
    const leg0 = client.marketPda(group.legIds[0]);
    const { sig, price } = await swapYes(leg0);
    steps.push({ name: "swap on band leg 0", ok: true, signature: sig, price });
  } catch (e) {
    steps.push({ name: "swap on band leg 0", ok: false, detail: e.message.slice(0, 200) });
  }

  // ---- verify every signature on-chain ---------------------------------
  const confirmed = [];
  for (const sig of sigs) {
    try {
      const c = await confirmSignature(sig);
      confirmed.push(c);
      if (!c.confirmed) {
        steps.push({ name: `confirm ${sig.slice(0, 12)}…`, ok: false, detail: c.err });
      }
    } catch (e) {
      steps.push({ name: `confirm ${sig.slice(0, 12)}…`, ok: false, detail: e.message.slice(0, 200) });
    }
  }

  return NextResponse.json({
    ok: true,
    started,
    builder: kp.publicKey.toBase58(),
    balances: bals,
    reference,
    bands,
    session: {
      binaryPda: binary.pda.toBase58(),
      binaryMarketId: binary.marketId,
      groupPda: group.pda.toBase58(),
      groupId: group.groupId,
      legPdas: group.legIds.map((id) => client.marketPda(id).toBase58()),
      legIds: group.legIds,
      endTs: Math.floor(Date.now() / 1000) + durationSecs,
      durationSecs,
    },
    explorer: confirmed.map((c) => ({ signature: c.signature, url: explorerTx(c.signature) })),
    steps,
  });
}
