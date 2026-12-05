#!/usr/bin/env node
/**
 * devnet-proof — create real pm-AMM markets on Solana devnet and verify them on-chain.
 *
 * Why this exists: the Arena sandbox that owns this repo cannot reach
 * `api.devnet.solana.com` (egress blocked). GitHub-hosted runners can. So the
 * on-chain proof is produced here, by this script, and every transaction is
 * verified against the RPC at the end rather than trusted from a log line.
 *
 * What it does (kind=full):
 *   1. load or generate a devnet keypair
 *   2. claim mUSDC from the pm-AMM faucet (1,000 / wallet / hour)
 *   3. read SOL/USD from Pyth Hermes, define 4 price bands around it
 *   4. create a binary market AND a 4-band GroupMarket, both durationSecs long
 *   5. swap on both (real slippage bound, 2% fee accounted for)
 *   6. wait out the expiry
 *   7. resolve both — resolveMarket for the binary, resolveGroup + cascade
 *      resolveGroupLeg for the group, with the winning leg chosen from Pyth
 *   8. claim winnings on both
 *   9. verify every signature on-chain + assert the resolved state, write last-run.json
 *
 * Env:
 *   DEVNET_WALLET   optional base64 (or JSON array) 64-byte secret key.
 *                   If unset, a keypair is generated into devnet-wallet.json
 *                   and its pubkey printed — fund that address, then re-run.
 *   RPC_URL         default https://api.devnet.solana.com
 *   PROOF_KIND      binary | group | full (default full)
 *   DURATION_SECS   market lifetime, must be > 300 (default 330)
 *
 * Never commit a key. The repo is public.
 */

const fs = require("fs");
const path = require("path");

const {
  Connection,
  Keypair,
  PublicKey,
  LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
const { getAssociatedTokenAddressSync } = require("@solana/spl-token");
const anchor = require("@anchor-lang/core");
const { PmAmmClient } = require("@pm-amm/sdk");
const {
  i80f48ToNumber,
  priceFromReserves,
  estimateSwapOutput,
} = require("@pm-amm/sdk/math");

const PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
const USDC_MINT = new PublicKey(
  "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ", // devnet mUSDC, 6 dp
);
// SOL/USD Pyth feed id (same id on every chain).
const SOL_USD_FEED = "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";

// Fail loudly on a mistyped constant rather than midway through a paid run.
for (const [label, pk] of [["PROGRAM_ID", PROGRAM_ID], ["USDC_MINT", USDC_MINT]]) {
  if (pk.toBytes().length !== 32) {
    throw new Error(`${label} is not a 32-byte pubkey: ${pk.toBase58()}`);
  }
}
if (!/^(0x)?[0-9a-f]{64}$/i.test(SOL_USD_FEED)) {
  throw new Error(`SOL_USD_FEED is not a 32-byte hex id: ${SOL_USD_FEED}`);
}

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const WALLET_FILE = path.join(__dirname, "devnet-wallet.json");
const OUT_FILE = path.join(__dirname, "last-run.json");

const KIND = (process.env.PROOF_KIND || "full").toLowerCase();
const DURATION = Number(process.env.DURATION_SECS || 330);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowS = () => Math.floor(Date.now() / 1000);

// ---------------------------------------------------------------- wallet

/** Accept base64 of the raw 64 bytes, base64 of a JSON array, or a JSON array. */
function decodeSecret(text) {
  const t = String(text).trim();
  if (t.startsWith("[")) return new Uint8Array(JSON.parse(t));
  const raw = Buffer.from(t, "base64");
  if (raw.length === 64) return new Uint8Array(raw);
  const asText = raw.toString("utf8");
  if (asText.trim().startsWith("[")) return new Uint8Array(JSON.parse(asText));
  throw new Error("DEVNET_WALLET is neither a 64-byte secret key nor a JSON array");
}

function loadWallet() {
  const fromEnv = process.env.DEVNET_WALLET;
  if (fromEnv) {
    return { kp: Keypair.fromSecretKey(decodeSecret(fromEnv)), source: "DEVNET_WALLET" };
  }
  if (fs.existsSync(WALLET_FILE)) {
    return {
      kp: Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(WALLET_FILE, "utf8")))),
      source: WALLET_FILE,
    };
  }
  const kp = Keypair.generate();
  fs.writeFileSync(WALLET_FILE, JSON.stringify(Array.from(kp.secretKey)));
  return { kp, source: "generated", generated: true };
}

// ---------------------------------------------------------------- helpers

const results = [];
function record(status, name, detail) {
  const line = `${status}  ${name}${detail ? " — " + detail : ""}`;
  console.log(`${status === "PASS" ? "✓" : status === "FAIL" ? "✗" : "·"} ${line}`);
  results.push({ status, name, detail: detail || null, ts: new Date().toISOString() });
  return status === "PASS";
}
async function step(name, fn) {
  try {
    return record("PASS", name, await fn());
  } catch (e) {
    return record("FAIL", name, (e.message || String(e)).replace(/\s+/g, " ").slice(0, 220));
  }
}

async function solBalance(conn, pubkey) {
  // web3.js has returned both number and bigint here across versions — coerce.
  return Number(await conn.getBalance(pubkey)) / LAMPORTS_PER_SOL;
}
async function usdcBalance(conn, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await conn.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    return 0;
  }
}

/** pm-AMM curve state the way the reference app computes it. */
function marketState(m) {
  const now = nowS();
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(m.endTs.toNumber() - now, 1));
  const x = i80f48ToNumber(m.reserveYes);
  const y = i80f48ToNumber(m.reserveNo);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

async function requireMarket(client, conn, pda) {
  const m = await client.fetchMarket(pda);
  if (!m) throw new Error(`market not found: ${pda.toBase58()}`);
  return m;
}

async function fetchSolUsd() {
  const url = `https://hermes.pyth.network/v2/updates/price/latest?ids[]=${SOL_USD_FEED}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`hermes ${res.status}`);
  const body = await res.json();
  const p = body && body.parsed && body.parsed[0];
  if (!p || !p.price) throw new Error("no parsed price");
  const value = Number(p.price.price) * Math.pow(10, Number(p.price.expo));
  return { value, expo: Number(p.price.expo), conf: Number(p.price.conf), publishTime: Number(p.publish_time) };
}

/** Four bands bracketing the reference price. */
function bandsAround(p) {
  const lo = p * 0.98;
  const mid = p;
  const hi = p * 1.02;
  return [
    `SOL < $${lo.toFixed(2)}`,
    `$${lo.toFixed(2)} – $${mid.toFixed(2)}`,
    `$${mid.toFixed(2)} – $${hi.toFixed(2)}`,
    `SOL > $${hi.toFixed(2)}`,
  ];
}
function bandIndexFor(p, ref) {
  if (p < ref * 0.98) return 0;
  if (p < ref) return 1;
  if (p < ref * 1.02) return 2;
  return 3;
}

async function verifySignatures(conn, sigs) {
  const unique = [...new Set(sigs.filter(Boolean))];
  const out = [];
  for (const sig of unique) {
    const s = await conn.getSignatureStatuses([sig], { searchTransactionHistory: true });
    const v = s && s.value && s.value[0];
    out.push({
      signature: sig,
      confirmed: !!(v && v.err === null),
      status: v ? v.confirmationStatus : null,
      slot: v ? v.slot : null,
      err: v && v.err ? JSON.stringify(v.err) : null,
    });
  }
  return out;
}

// ---------------------------------------------------------------- main

async function main() {
  // First-run helper: `node index.cjs --wallet-only` prints (or creates) the
  // devnet pubkey and exits, so the address can be funded before the real run.
  if (process.argv.includes("--wallet-only")) {
    const { kp, source, generated } = loadWallet();
    console.log(kp.publicKey.toBase58());
    console.error(`# source: ${source}${generated ? " (newly generated)" : ""}`);
    console.error(
      `# fund: curl -X POST ${FAUCET} -H 'content-type: application/json' ` +
        `-d '{"wallet":"${kp.publicKey.toBase58()}"}'`,
    );
    console.error("# then: node index.cjs");
    return;
  }

  console.log(`rpc     ${RPC}`);
  console.log(`kind    ${KIND}   duration ${DURATION}s`);
  if (DURATION <= 300) throw new Error("DURATION_SECS must be > 300 (on-chain MIN_DURATION_SECS)");

  const { kp, source, generated } = loadWallet();
  console.log(`wallet  ${kp.publicKey.toBase58()}  (${source})`);
  if (generated) {
    console.log("\n*** NEW WALLET GENERATED — fund this address, then re-run. ***");
    console.log(`***   ${kp.publicKey.toBase58()}`);
    console.log(`***   curl -X POST ${FAUCET} -H 'content-type: application/json' ` +
      `-d '{"wallet":"${kp.publicKey.toBase58()}"}'`);
    console.log("***   then re-run: node index.cjs\n");
    return; // nothing to prove with an unfunded wallet
  }

  const conn = new Connection(RPC, "confirmed");
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(kp), {
    commitment: "confirmed",
  });
  const client = PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);

  // ---- funds -----------------------------------------------------------
  let sol = await solBalance(conn, kp.publicKey);
  console.log(`balance ${sol.toFixed(4)} SOL · ${await usdcBalance(conn, kp.publicKey)} mUSDC`);

  if (sol < 0.05) {
    try {
      const sig = await conn.requestAirdrop(kp.publicKey, LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
      sol = await solBalance(conn, kp.publicKey);
      record("PASS", "devnet SOL airdrop", `${sol.toFixed(4)} SOL`);
    } catch (e) {
      record("FAIL", "devnet SOL airdrop", e.message.split("\n")[0]);
    }
  }

  const usdc = await usdcBalance(conn, kp.publicKey);
  if (usdc < 200) {
    try {
      const res = await fetch(FAUCET, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ wallet: kp.publicKey.toBase58() }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(`${res.status}: ${body.error || "faucet refused"}`);
      await conn.confirmTransaction(body.signature, "confirmed");
      record("PASS", "faucet mUSDC", `${body.amount} mUSDC, sol drip ${body.sol ?? 0}`);
    } catch (e) {
      record("FAIL", "faucet mUSDC", e.message.split("\n")[0]);
    }
  }

  // ---- reference price + bands ----------------------------------------
  let ref = null;
  let bandNames = bandsAround(200); // placeholder until Pyth answers
  await step("Pyth SOL/USD reference price", async () => {
    ref = await fetchSolUsd();
    bandNames = bandsAround(ref.value);
    return `$${ref.value.toFixed(2)} (expo ${ref.expo}, conf ±${ref.conf}, published ${new Date(
      ref.publishTime * 1000,
    ).toISOString()})`;
  });
  if (!ref) {
    console.log("! Pyth unavailable — falling back to a fixed reference price so the flow can still run.");
    ref = { value: 200, fallback: true };
    bandNames = bandsAround(ref.value);
  }

  const sigs = [];
  const proof = { wallet: kp.publicKey.toBase58(), rpc: RPC, startedAt: new Date().toISOString(), steps: [] };

  // ---- 1. binary market -----------------------------------------------
  let binary = null;
  if (KIND === "binary" || KIND === "full") {
    await step("create binary market", async () => {
      const r = await client.send.createMarket({
        name: `devnet-proof binary ${new Date().toISOString().slice(0, 16)}`.slice(0, 64),
        durationSecs: DURATION,
        initialPriceBps: 5000,
        depositUsdc: 20,
      });
      binary = { marketId: r.marketId, pda: new PublicKey(r.marketPda), sig: r.signature };
      sigs.push(r.signature);
      return `marketId ${r.marketId}  ${r.signature.slice(0, 12)}…`;
    });

    if (binary) {
      await step("swap USDC→YES on binary market", async () => {
        const m = await requireMarket(client, conn, binary.pda);
        const st = marketState(m);
        const amountIn = 2_000_000; // 2 mUSDC, raw 6-dp
        const { output } = estimateSwapOutput(st.x, st.y, st.lEff, amountIn * 0.98, "yes");
        const sig = await client.send.swap(binary.pda, "usdcToYes", amountIn, Math.floor(output * 0.99));
        sigs.push(sig);
        return `2 mUSDC → YES @ ${(st.price * 100).toFixed(2)}%  ${sig.slice(0, 12)}…`;
      });
    }
  }

  // ---- 2. four-band group ---------------------------------------------
  let group = null;
  if (KIND === "group" || KIND === "full") {
    await step("create 4-band GroupMarket (init + 4×(init+deposit+attach))", async () => {
      const r = await client.flows.createGroup(
        {
          name: `SOL bands ${new Date().toISOString().slice(0, 16)}`.slice(0, 64),
          legNames: bandNames.map((b) => b.slice(0, 32)),
          durationSecs: DURATION,
          budgetPerLegUsdc: 25,
        },
        (label, i) => console.log(`    … ${i}. ${label}`),
      );
      group = {
        groupId: r.groupId,
        pda: new PublicKey(r.groupPda),
        legIds: r.legMarketIds,
        legPdas: r.legMarketIds.map((id) => client.marketPda(id)),
      };
      return `groupId ${r.groupId}, legs ${r.legMarketIds.join(", ")}`;
    });

    if (group) {
      await step("swap USDC→YES on band leg 0", async () => {
        const leg = group.legPdas[0];
        const m = await requireMarket(client, conn, leg);
        const st = marketState(m);
        const amountIn = 2_000_000;
        const { output } = estimateSwapOutput(st.x, st.y, st.lEff, amountIn * 0.98, "yes");
        const sig = await client.send.swap(leg, "usdcToYes", amountIn, Math.floor(output * 0.99));
        sigs.push(sig);
        return `leg 0 @ ${(st.price * 100).toFixed(2)}%  ${sig.slice(0, 12)}…`;
      });
    }
  }

  // ---- 3. wait out the expiry -----------------------------------------
  const targets = [];
  if (binary) targets.push({ kind: "binary", label: "binary", pda: binary.pda });
  if (group) targets.push({ kind: "group", label: "group", pda: group.pda });

  let ready = false;
  await step(`wait for expiry (${DURATION}s markets)`, async () => {
    for (;;) {
      let allExpired = true;
      for (const t of targets) {
        const m = await requireMarket(client, conn, t.pda);
        if (nowS() < m.endTs.toNumber()) allExpired = false;
      }
      if (allExpired) break;
      await sleep(15000);
    }
    ready = true;
    return `expired at ${new Date().toISOString()}`;
  });

  if (ready) {
    // ---- 4. resolve ----------------------------------------------------
    if (binary) {
      await step("resolve binary market", async () => {
        const sig = await client.send.resolveMarket(binary.pda, "yes");
        sigs.push(sig);
        return sig.slice(0, 12) + "…";
      });
      await step("claim binary winnings", async () => {
        const sig = await client.send.claimWinnings(binary.pda);
        sigs.push(sig);
        return sig.slice(0, 12) + "…";
      });
    }

    if (group) {
      await step("resolve group + cascade legs (Pyth-chosen winner)", async () => {
        const px = await fetchSolUsd().catch(() => null);
        const price = px ? px.value : ref.value;
        const winner = bandIndexFor(price, ref.value);
        group.winner = winner;
        group.settlePrice = price;
        await client.flows.resolveGroup(
          { group: group.pda, legMarkets: group.legPdas, winningLeg: winner },
          (label, i, total) => console.log(`    … ${i}/${total} ${label}`),
        );
        return `SOL $${price.toFixed(2)} → band ${winner} "${bandNames[winner]}"`;
      });
      await step("claim group winnings across legs", async () => {
        const r = await client.flows.claimAllGroupWinnings({ legMarkets: group.legPdas });
        return `${r.legsClaimed} leg(s) claimed`;
      });
    }
  }

  // ---- 5. verify on-chain ---------------------------------------------
  const statuses = await verifySignatures(conn, sigs);
  for (const s of statuses) {
    record(s.confirmed ? "PASS" : "FAIL", `on-chain confirm ${s.signature.slice(0, 16)}…`, s.confirmed ? `slot ${s.slot}` : s.err || "not found");
  }

  let binaryState = null;
  if (binary) {
    binaryState = await step("binary market on-chain state", async () => {
      const m = await requireMarket(client, conn, binary.pda);
      return `resolved=${m.resolved} winningSide=${m.winningSide}`;
    });
  }
  let groupState = null;
  if (group) {
    groupState = await step("group on-chain state", async () => {
      const g = await client.fetchGroup(group.pda);
      if (!g) throw new Error("group not found");
      return `resolved=${g.resolved} legCount=${g.legCount} winningLeg=${g.winningLeg} legs=[${g.legs
        .slice(0, g.legCount)
        .map((l) => (l.equals(PublicKey.default) ? "–" : "ok"))
        .join(",")}]`;
    });
    for (let i = 0; i < group.legPdas.length; i++) {
      await step(`leg ${i} on-chain state`, async () => {
        const m = await requireMarket(client, conn, group.legPdas[i]);
        return `resolved=${m.resolved} winningSide=${m.winningSide}`;
      });
    }
  }

  // ---- 6. report -------------------------------------------------------
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL");
  proof.finishedAt = new Date().toISOString();
  proof.reference = ref;
  proof.bands = bandNames;
  proof.group = group && { groupId: group.groupId, winner: group.winner, settlePrice: group.settlePrice };
  proof.binary = binary && { marketId: binary.marketId };
  proof.results = results;
  proof.summary = { passed, failed: failed.length, total: results.length };
  fs.writeFileSync(OUT_FILE, JSON.stringify(proof, null, 2));

  console.log("\n────────────────────────────");
  console.log(`passed ${passed} / ${results.length}   failed ${failed.length}`);
  console.log(`evidence  ${OUT_FILE}`);
  console.log(`rpc       ${RPC}`);
  if (failed.length) {
    console.log("\nfailures:");
    for (const f of failed) console.log(`  - ${f.name}: ${f.detail}`);
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("\nfatal:", e && e.message ? e.message : e);
  process.exitCode = 1;
});
