import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { balances, fetchGroup, fetchMarket } from "@/lib/pmamm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Read on-chain state for a launched session. GET /api/state?group=&binary=&legs=a,b */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const group = searchParams.get("group");
  const binary = searchParams.get("binary");
  const legs = (searchParams.get("legs") || "").split(",").filter(Boolean);

  const out = { ok: true, at: new Date().toISOString() };

  try {
    out.builder = await balances();
  } catch (e) {
    out.builder = { error: e.message.slice(0, 200) };
  }

  if (group) {
    try {
      const g = await fetchGroup(new PublicKey(group));
      out.group = {
        resolved: g.resolved,
        legCount: g.legCount,
        winningLeg: g.winningLeg,
        endTs: g.endTs.toNumber(),
        totalSeededBps: g.totalSeededBps,
      };
    } catch (e) {
      out.group = { error: e.message.slice(0, 200) };
    }
  }

  const markets = [];
  for (const p of [...(binary ? [binary] : []), ...legs]) {
    try {
      const m = await fetchMarket(new PublicKey(p));
      markets.push({
        market: p,
        resolved: m.resolved,
        winningSide: m.winningSide,
        endTs: m.endTs.toNumber(),
        price: null,
      });
    } catch (e) {
      markets.push({ market: p, error: e.message.slice(0, 120) });
    }
  }
  out.markets = markets;

  return NextResponse.json(out);
}
