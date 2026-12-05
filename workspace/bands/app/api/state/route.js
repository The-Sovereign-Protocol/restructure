import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { balances, fetchGroup, fetchMarket, getBuilder } from "@/lib/pmamm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MARKET_SIZE = 443; // pm-AMM Market::LEN
const GROUP_SIZE = 1188; // pm-AMM GroupMarket::LEN (incl. 28 reserved bytes)

/**
 * Read on-chain state.
 *
 *   /api/state?group=<pda>&binary=<pda>&legs=a,b   → the given accounts
 *   /api/state                                     → everything the builder created
 *
 * The no-argument form is what makes the demo inspectable without the client
 * holding the session: it lists every market and group this builder is the
 * authority of, so anyone can verify what happened on-chain.
 */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const group = searchParams.get("group");
  const binary = searchParams.get("binary");
  const legs = (searchParams.get("legs") || "").split(",").filter(Boolean);

  const out = { ok: true, at: new Date().toISOString() };

  let builderPub;
  try {
    const b = await balances();
    out.builder = b;
    builderPub = new PublicKey(b.wallet);
  } catch (e) {
    out.builder = { error: e.message.slice(0, 200) };
  }

  if (group || binary || legs.length) {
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
        });
      } catch (e) {
        markets.push({ market: p, error: e.message.slice(0, 120) });
      }
    }
    out.markets = markets;
    return NextResponse.json(out);
  }

  // ---- no-argument discovery -------------------------------------------
  const { client } = getBuilder();
  const nowS = Math.floor(Date.now() / 1000);

  try {
    const all = await client.fetchAllMarkets(MARKET_SIZE);
    const mine = all
      .filter((x) => x.account.authority?.equals?.(builderPub))
      .map((x) => {
        const a = x.account;
        return {
          market: x.publicKey.toBase58(),
          name: a.name?.toString?.() ?? "",
          resolved: a.resolved,
          winningSide: a.winningSide,
          endTs: a.endTs.toNumber(),
          expired: a.endTs.toNumber() <= nowS,
          awaitingResolution: !a.resolved && a.endTs.toNumber() <= nowS,
        };
      })
      .sort((a, b) => b.endTs - a.endTs);
    out.markets = mine;
    out.marketsAwaitingResolution = mine.filter((m) => m.awaitingResolution).length;
  } catch (e) {
    out.markets = { error: e.message.slice(0, 200) };
  }

  try {
    const groups = await client.fetchAllGroups(GROUP_SIZE);
    const mineGroups = groups
      .filter((x) => x.account.authority?.equals?.(builderPub))
      .map((x) => {
        const a = x.account;
        return {
          group: x.publicKey.toBase58(),
          name: a.name?.toString?.() ?? "",
          resolved: a.resolved,
          winningLeg: a.winningLeg,
          legCount: a.legCount,
          endTs: a.endTs.toNumber(),
          expired: a.endTs.toNumber() <= nowS,
          awaitingResolution: !a.resolved && a.endTs.toNumber() <= nowS,
        };
      })
      .sort((a, b) => b.endTs - a.endTs);
    out.groups = mineGroups;
    out.groupsAwaitingResolution = mineGroups.filter((g) => g.awaitingResolution).length;
  } catch (e) {
    out.groups = { error: e.message.slice(0, 200) };
  }

  return NextResponse.json(out);
}
