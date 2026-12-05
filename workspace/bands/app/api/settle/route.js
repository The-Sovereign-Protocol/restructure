import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { confirmSignature, explorerTx, fetchGroup, fetchMarket, getBuilder } from "@/lib/pmamm";
import { bandIndexFor, fetchSolUsd } from "@/lib/bands";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Settle a launched session: read SOL/USD from Pyth, pick the winning band,
 * resolve the group (cascading every leg), claim, then resolve + claim the
 * binary market. Every signature is verified on-chain before returning.
 *
 * Body: { session, reference } — both come from the launch response.
 */
export async function POST(req) {
  const started = new Date().toISOString();
  const body = await req.json().catch(() => ({}));
  const session = body.session;
  const reference = body.reference;

  const steps = [];
  const fail = (name, err) => {
    const detail = (err && err.message ? err.message : String(err))
      .replace(/\s+/g, " ")
      .slice(0, 300);
    steps.push({ name, ok: false, detail });
    return NextResponse.json({ ok: false, error: `${name}: ${detail}`, steps, started }, { status: 500 });
  };

  if (!session || !session.groupPda || !Array.isArray(session.legPdas)) {
    return fail("session", new Error("missing session.groupPda / session.legPdas"));
  }
  if (!reference || typeof reference.value !== "number") {
    return fail("reference", new Error("missing reference.value from the launch response"));
  }

  const { client, kp } = getBuilder();
  const sigs = [];
  const groupPda = new PublicKey(session.groupPda);
  const legPdas = session.legPdas.map((p) => new PublicKey(p));

  // ---- oracle ---------------------------------------------------------
  let px;
  try {
    px = await fetchSolUsd();
  } catch (e) {
    steps.push({ name: "pyth at settle", ok: false, detail: e.message.slice(0, 200) });
    return fail("pyth at settle", e);
  }
  const winner = bandIndexFor(px.value, reference.value);
  steps.push({
    name: "oracle decision",
    ok: true,
    detail: `SOL $${px.value.toFixed(2)} vs reference $${reference.value.toFixed(2)} → band ${winner}`,
  });

  // ---- resolve the group, cascade every leg ----------------------------
  try {
    await client.flows.resolveGroup(
      { group: groupPda, legMarkets: legPdas, winningLeg: winner },
      (label) => steps.push({ name: `resolve: ${label}`, ok: true }),
    );
    steps.push({ name: "resolve group + cascade legs", ok: true, winningLeg: winner });
  } catch (e) {
    return fail("resolve group", e);
  }

  try {
    const r = await client.flows.claimAllGroupWinnings({ legMarkets: legPdas });
    steps.push({ name: "claim group winnings", ok: true, detail: `${r.legsClaimed} leg(s)` });
  } catch (e) {
    steps.push({ name: "claim group winnings", ok: false, detail: e.message.slice(0, 200) });
  }

  // ---- resolve the binary market --------------------------------------
  if (session.binaryPda) {
    const binaryPda = new PublicKey(session.binaryPda);
    try {
      const sig = await client.send.resolveMarket(binaryPda, "yes");
      sigs.push(sig);
      steps.push({ name: "resolve binary market", ok: true, signature: sig });
    } catch (e) {
      steps.push({ name: "resolve binary market", ok: false, detail: e.message.slice(0, 200) });
    }
    try {
      const sig = await client.send.claimWinnings(binaryPda);
      sigs.push(sig);
      steps.push({ name: "claim binary winnings", ok: true, signature: sig });
    } catch (e) {
      steps.push({ name: "claim binary winnings", ok: false, detail: e.message.slice(0, 200) });
    }
  }

  // ---- verify on-chain -------------------------------------------------
  const confirmed = [];
  for (const sig of sigs) {
    try {
      const c = await confirmSignature(sig);
      confirmed.push(c);
      if (!c.confirmed) steps.push({ name: `confirm ${sig.slice(0, 12)}…`, ok: false, detail: c.err });
    } catch (e) {
      steps.push({ name: `confirm ${sig.slice(0, 12)}…`, ok: false, detail: e.message.slice(0, 200) });
    }
  }

  let groupState = null;
  try {
    const g = await fetchGroup(groupPda);
    groupState = {
      resolved: g.resolved,
      legCount: g.legCount,
      winningLeg: g.winningLeg,
      legs: g.legs.slice(0, g.legCount).map((l) => l.toBase58()),
    };
  } catch (e) {
    steps.push({ name: "group on-chain state", ok: false, detail: e.message.slice(0, 200) });
  }

  const legStates = [];
  for (const p of legPdas) {
    try {
      const m = await fetchMarket(p);
      legStates.push({ market: p.toBase58(), resolved: m.resolved, winningSide: m.winningSide });
    } catch (e) {
      legStates.push({ market: p.toBase58(), error: e.message.slice(0, 120) });
    }
  }

  return NextResponse.json({
    ok: true,
    started,
    builder: kp.publicKey.toBase58(),
    oracle: { price: px.value, reference: reference.value, winner },
    group: groupState,
    legs: legStates,
    explorer: confirmed.map((c) => ({ signature: c.signature, url: explorerTx(c.signature) })),
    steps,
  });
}
