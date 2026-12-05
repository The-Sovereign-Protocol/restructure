// The launch / settle / status operations, shared by the HTTP routes and the
// token-gated trigger. Kept here so both entry points behave identically.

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
import {
  atMoneyIndex,
  bandIndexFor,
  bandsAround,
  encodeGroupName,
  nameToString,
  parseGroupName,
  readableLegName,
} from "@/lib/bands";
import { getSolUsd } from "@/lib/price";

const MICRO = 1_000_000;
const MARKET_SIZE = 443; // pm-AMM Market::LEN
const GROUP_SIZE = 1188; // pm-AMM GroupMarket::LEN
const DEFAULT_PK = PublicKey.default;

/**
 * Create one binary market and one N-band GroupMarket, then swap on both.
 * Every transaction is verified on-chain before this resolves.
 */
export async function launchMarkets({
  durationSecs = 330,
  legCount = 4,
  budgetPerLegUsdc = 25,
  depositUsdc = 20,
} = {}) {
  const started = new Date().toISOString();
  const steps = [];
  const sigs = [];

  let bals = await balances();
  if (bals.usdc < budgetPerLegUsdc * legCount + 25) {
    try {
      const f = await claimFaucet();
      steps.push({ name: "faucet", ok: true, detail: `${f.amount ?? "?"} mUSDC` });
      bals = await balances();
    } catch (e) {
      steps.push({ name: "faucet", ok: false, detail: e.message.slice(0, 200) });
    }
  }

  const reference = await getSolUsd();
  if (reference.fallback) {
    steps.push({
      name: "price reference",
      ok: false,
      detail: `all sources failed, using constant: ${(reference.errors || []).join("; ")}`,
    });
  } else {
    steps.push({
      name: "price reference",
      ok: true,
      detail: `$${reference.value.toFixed(2)} from ${reference.source}`,
    });
  }
  const bands = bandsAround(reference.value, legCount);

  const { client, kp } = getBuilder();

  async function swapYes(pda) {
    const m = await client.fetchMarket(pda);
    const st = marketState(m);
    const amountIn = 2 * MICRO; // 2 mUSDC, raw 6-dp
    // SDK math is fee-unaware. pm-AMM skims 2% off the USDC input and splits it
    // 50/50 DAO/creator; when the swapper IS the creator (always true here) the
    // creator share comes back to the same wallet, so a bound computed from the
    // gross input is unattainable and the transfer fails with the token
    // program's InsufficientBalance (0x1777). The sponsor's own e2e uses 0.
    const { output } = estimateSwapOutput(st.x, st.y, st.lEff, amountIn * 0.98, "yes");
    const sig = await client.send.swap(pda, "usdcToYes", amountIn, 0);
    sigs.push(sig);
    return {
      sig,
      price: st.price,
      quoted: Math.floor(output),
      reserves: { yes: st.x, no: st.y, lEff: st.lEff },
    };
  }

  // ---- binary market ---------------------------------------------------
  const b = await client.send.createMarket({
    name: `Bands binary ${new Date().toISOString().slice(0, 16)}`.slice(0, 64),
    durationSecs,
    initialPriceBps: 5000,
    depositUsdc,
  });
  const binaryPda = new PublicKey(b.marketPda);
  sigs.push(b.signature);
  steps.push({ name: "create binary market", ok: true, signature: b.signature, marketId: b.marketId });

  try {
    const { sig, price } = await swapYes(binaryPda);
    steps.push({ name: "swap on binary market", ok: true, signature: sig, price });
    } catch (e) {
      steps.push({ name: "swap on binary market", ok: false, detail: e.message.slice(0, 900) });
    }

  // ---- N-band group ----------------------------------------------------
  const g = await client.flows.createGroup(
    {
      // The name carries the reference price so settlement can be stateless.
      name: encodeGroupName(reference.value).slice(0, 64),
      legNames: bands.map((band, i) => readableLegName(band, i)),
      durationSecs,
      budgetPerLegUsdc,
    },
    (label) => steps.push({ name: `group: ${label}`, ok: true }),
  );
  const groupPda = new PublicKey(g.groupPda);
  const legPdas = g.legMarketIds.map((id) => client.marketPda(id));
  steps.push({ name: "create group market", ok: true, groupId: g.groupId });

  // Buy YES on the at-the-money band: the honest "no view" position. It also
  // means a quiet market pays out, so the claim step is demonstrable.
  const atm = atMoneyIndex(legCount);
  try {
    const { sig, price } = await swapYes(legPdas[atm]);
    steps.push({ name: `swap on band ${atm} (at the money)`, ok: true, signature: sig, price });
  } catch (e) {
    steps.push({ name: `swap on band ${atm} (at the money)`, ok: false, detail: e.message.slice(0, 900) });
  }

  // ---- verify ---------------------------------------------------------
  const confirmed = [];
  for (const sig of sigs) {
    const c = await confirmSignature(sig);
    confirmed.push(c);
    if (!c.confirmed) steps.push({ name: `confirm ${sig.slice(0, 12)}…`, ok: false, detail: c.err });
  }

  return {
    ok: true,
    started,
    builder: kp.publicKey.toBase58(),
    balances: bals,
    reference,
    bands,
    session: {
      binaryPda: binaryPda.toBase58(),
      binaryMarketId: b.marketId,
      groupPda: groupPda.toBase58(),
      groupId: g.groupId,
      legPdas: legPdas.map((p) => p.toBase58()),
      legIds: g.legMarketIds,
      endTs: Math.floor(Date.now() / 1000) + durationSecs,
      durationSecs,
    },
    explorer: confirmed.map((c) => ({ signature: c.signature, url: explorerTx(c.signature) })),
    steps,
  };
}

/**
 * Settle everything the builder created that is past expiry and unresolved.
 *
 * Stateless by design: it reads the reference price out of the group's own
 * on-chain name, so no session has to be passed in and no creator action is
 * needed beyond the markets existing. Groups whose name carries no reference
 * are skipped rather than guessed at.
 */
export async function settleExpired({ limit = null } = {}) {
  const started = new Date().toISOString();
  const { client, kp } = getBuilder();
  const me = kp.publicKey;
  const now = Math.floor(Date.now() / 1000);
  const steps = [];
  const sigs = [];

  const allMarkets = await client.fetchAllMarkets(MARKET_SIZE);
  const allGroups = await client.fetchAllGroups(GROUP_SIZE);

  const myGroups = allGroups
    .filter((x) => x.account.authority.equals(me))
    .filter((x) => !x.account.resolved && x.account.endTs.toNumber() <= now);

  const myStandalone = allMarkets
    .filter((x) => x.account.authority.equals(me))
    .filter((x) => !x.account.resolved && x.account.endTs.toNumber() <= now)
    .filter((x) => x.account.group.equals(DEFAULT_PK));

  const price = await getSolUsd();
  steps.push({
    name: "price at settle",
    ok: !price.fallback,
    detail: `$${price.value.toFixed(2)} from ${price.source}${
      price.fallback ? ` (FALLBACK: ${(price.errors || []).join("; ")})` : ""
    }`,
  });

  const settledGroups = [];
  for (const g of myGroups.slice(0, limit ?? myGroups.length)) {
    const ref = parseGroupName(g.account.name);
    if (ref == null) {
      steps.push({
        name: `group ${g.publicKey.toBase58().slice(0, 8)}…`,
        ok: false,
        detail: "name carries no reference price — skipped rather than guessed",
      });
      continue;
    }
    const winner = bandIndexFor(price.value, ref, g.account.legCount);
    // Unattached slots are Pubkey::default(); the SDK's cascade takes null for
    // those. Passing the default pubkey sends a non-existent account and fails
    // on a has_one constraint.
    const legPdas = g.account.legs
      .slice(0, g.account.legCount)
      .map((pk) => (pk.equals(DEFAULT_PK) ? null : pk));
    try {
      await client.flows.resolveGroup(
        { group: g.publicKey, legMarkets: legPdas, winningLeg: winner },
        (label) => steps.push({ name: `resolve: ${label}`, ok: true }),
      );
      steps.push({
        name: `resolve group ${g.account.groupId}`,
        ok: true,
        detail: `ref $${ref.toFixed(2)} → $${price.value.toFixed(2)} = band ${winner}`,
      });
    } catch (e) {
      // A group left half-built (the launch was cut off mid-createGroup) cannot
      // be resolved — `resolve_group` requires every leg attached. The sponsor
      // ships `cancel_group_market` for exactly this: it marks the group
      // resolved with no winner, and the cascade pays every attached leg's NO
      // side. Use it rather than leaving the group dead.
      const incomplete = /0x1788|GroupIncomplete/i.test(e.message);
      if (incomplete) {
        try {
          await client.flows.resolveGroup(
            { group: g.publicKey, legMarkets: legPdas, winningLeg: null },
            (label) => steps.push({ name: `cancel: ${label}`, ok: true }),
          );
          steps.push({
            name: `cancel group ${g.account.groupId}`,
            ok: true,
            detail: "incomplete (launch interrupted); cancelled so attached legs finalise",
          });
        } catch (e2) {
          steps.push({ name: `cancel group ${g.account.groupId}`, ok: false, detail: e2.message.slice(0, 300) });
          continue;
        }
      } else {
        steps.push({ name: `resolve group ${g.account.groupId}`, ok: false, detail: e.message.slice(0, 300) });
        continue;
      }
    }
    try {
      const r = await client.flows.claimAllGroupWinnings({ legMarkets: legPdas });
      steps.push({ name: `claim group ${g.account.groupId}`, ok: true, detail: `${r.legsClaimed} leg(s)` });
    } catch (e) {
      steps.push({ name: `claim group ${g.account.groupId}`, ok: false, detail: e.message.slice(0, 200) });
    }
    settledGroups.push({ group: g.publicKey.toBase58(), groupId: g.account.groupId, winner, ref });
  }

  const settledMarkets = [];
  for (const m of myStandalone.slice(0, limit ?? myStandalone.length)) {
    try {
      const sig = await client.send.resolveMarket(m.publicKey, "yes");
      sigs.push(sig);
      steps.push({ name: `resolve market ${m.account.marketId}`, ok: true, signature: sig });
    } catch (e) {
      steps.push({ name: `resolve market ${m.account.marketId}`, ok: false, detail: e.message.slice(0, 200) });
      continue;
    }
    try {
      const sig = await client.send.claimWinnings(m.publicKey);
      sigs.push(sig);
      steps.push({ name: `claim market ${m.account.marketId}`, ok: true, signature: sig });
    } catch (e) {
      steps.push({ name: `claim market ${m.account.marketId}`, ok: false, detail: e.message.slice(0, 200) });
    }
    settledMarkets.push({ market: m.publicKey.toBase58(), marketId: m.account.marketId });
  }

  const confirmed = [];
  for (const sig of sigs) {
    const c = await confirmSignature(sig);
    confirmed.push(c);
    if (!c.confirmed) steps.push({ name: `confirm ${sig.slice(0, 12)}…`, ok: false, detail: c.err });
  }

  return {
    ok: true,
    started,
    price,
    found: { groups: myGroups.length, standaloneMarkets: myStandalone.length },
    settledGroups,
    settledMarkets,
    explorer: confirmed.map((c) => ({ signature: c.signature, url: explorerTx(c.signature) })),
    steps,
  };
}

/** Everything the builder created, with resolution state. */
export async function statusSummary() {
  const { client, kp } = getBuilder();
  const me = kp.publicKey;
  const now = Math.floor(Date.now() / 1000);
  const bals = await balances();

  const markets = (await client.fetchAllMarkets(MARKET_SIZE))
    .filter((x) => x.account.authority.equals(me))
    .map((x) => ({
      market: x.publicKey.toBase58(),
      name: nameToString(x.account.name),
      resolved: x.account.resolved,
      winningSide: x.account.winningSide,
      endTs: x.account.endTs.toNumber(),
      expired: x.account.endTs.toNumber() <= now,
      legOfGroup: !x.account.group.equals(DEFAULT_PK) ? x.account.group.toBase58() : null,
      awaitingResolution: !x.account.resolved && x.account.endTs.toNumber() <= now,
    }))
    .sort((a, b) => b.endTs - a.endTs);

  const groups = (await client.fetchAllGroups(GROUP_SIZE))
    .filter((x) => x.account.authority.equals(me))
    .map((x) => ({
      group: x.publicKey.toBase58(),
      name: nameToString(x.account.name),
      ref: parseGroupName(x.account.name),
      resolved: x.account.resolved,
      winningLeg: x.account.winningLeg,
      legCount: x.account.legCount,
      endTs: x.account.endTs.toNumber(),
      expired: x.account.endTs.toNumber() <= now,
      awaitingResolution: !x.account.resolved && x.account.endTs.toNumber() <= now,
    }))
    .sort((a, b) => b.endTs - a.endTs);

  return {
    ok: true,
    at: new Date().toISOString(),
    builder: bals,
    markets,
    groups,
    marketsAwaitingResolution: markets.filter((m) => m.awaitingResolution).length,
    groupsAwaitingResolution: groups.filter((g) => g.awaitingResolution).length,
  };
}
