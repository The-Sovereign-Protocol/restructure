// Server-only pm-AMM client. Never import this from a client component.
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import * as anchor from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { i80f48ToNumber, priceFromReserves } from "@pm-amm/sdk/math";

export const PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_PROGRAM_ID || "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);
export const USDC_MINT = new PublicKey(
  process.env.NEXT_PUBLIC_USDC_MINT || "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL || "https://api.devnet.solana.com";
export const FAUCET_URL =
  process.env.NEXT_PUBLIC_FAUCET_URL || "https://pm-amm-devnet.vercel.app/api/faucet";

// Fail loudly on a mistyped constant rather than midway through a paid run.
for (const [label, pk] of [
  ["PROGRAM_ID", PROGRAM_ID],
  ["USDC_MINT", USDC_MINT],
]) {
  if (pk.toBytes().length !== 32) {
    throw new Error(`${label} is not a 32-byte pubkey: ${pk.toBase58()}`);
  }
}

/**
 * Accept either the base64 of the raw 64-byte secret key, the base64 of a JSON
 * array, or a bare JSON array. People reasonably mean both by "base64 key".
 */
function decodeSecret(text) {
  const t = String(text).trim();
  if (t.startsWith("[")) return new Uint8Array(JSON.parse(t));
  const raw = Buffer.from(t, "base64");
  if (raw.length === 64) return new Uint8Array(raw);
  const asText = raw.toString("utf8");
  if (asText.trim().startsWith("[")) return new Uint8Array(JSON.parse(asText));
  throw new Error(
    "BUILDER_WALLET is neither a 64-byte secret key nor a JSON array of bytes",
  );
}

let cached = null;

/**
 * A signing pm-AMM client backed by the server-side builder keypair.
 * The key lives in the BUILDER_WALLET env var (base64 or JSON array) and is
 * never sent to the browser. It is the market authority — it holds no stakes.
 */
export function getBuilder() {
  if (cached) return cached;
  const secret = process.env.BUILDER_WALLET;
  if (!secret) {
    throw new Error(
      "BUILDER_WALLET is not configured. Set it to a base64 devnet keypair (see README).",
    );
  }
  const kp = Keypair.fromSecretKey(decodeSecret(secret));
  const connection = new Connection(RPC_URL, "confirmed");
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(kp), {
    commitment: "confirmed",
  });
  cached = {
    kp,
    connection,
    client: PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT),
  };
  return cached;
}

export async function balances() {
  const { kp, connection } = getBuilder();
  // web3.js has returned both number and bigint here across versions — coerce.
  const sol = Number(await connection.getBalance(kp.publicKey)) / 1e9;
  const ata = getAssociatedTokenAddressSync(USDC_MINT, kp.publicKey);
  let usdc = 0;
  try {
    usdc = Number((await connection.getTokenAccountBalance(ata)).value.uiAmount);
  } catch {
    usdc = 0;
  }
  return { wallet: kp.publicKey.toBase58(), sol, usdc };
}

/** Claim mUSDC (and the SOL drip, if enabled) from the sponsor faucet. */
export async function claimFaucet() {
  const { kp, connection } = getBuilder();
  const res = await fetch(FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: kp.publicKey.toBase58() }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`faucet ${res.status}: ${body.error || res.statusText}`);
  }
  if (body.signature) {
    await connection.confirmTransaction(body.signature, "confirmed");
  }
  return body;
}

/** pm-AMM curve state, computed the way the sponsor's reference app does it. */
export function marketState(m) {
  const now = Math.floor(Date.now() / 1000);
  const lEff = i80f48ToNumber(m.lZero) * Math.sqrt(Math.max(m.endTs.toNumber() - now, 1));
  const x = i80f48ToNumber(m.reserveYes);
  const y = i80f48ToNumber(m.reserveNo);
  return { x, y, lEff, price: priceFromReserves(x, y, lEff) };
}

export async function fetchMarket(pda) {
  const { client } = getBuilder();
  const m = await client.fetchMarket(new PublicKey(pda));
  if (!m) throw new Error(`market not found: ${pda}`);
  return m;
}

export async function fetchGroup(pda) {
  const { client } = getBuilder();
  const g = await client.fetchGroup(new PublicKey(pda));
  if (!g) throw new Error(`group not found: ${pda}`);
  return g;
}

/** Verify a signature reached the chain and did not error. */
export async function confirmSignature(sig) {
  const { connection } = getBuilder();
  const s = await connection.getSignatureStatuses([sig], { searchTransactionHistory: true });
  const v = s && s.value && s.value[0];
  return {
    signature: sig,
    confirmed: !!(v && v.err === null),
    status: v ? v.confirmationStatus : null,
    slot: v ? Number(v.slot) : null,
    err: v && v.err ? JSON.stringify(v.err) : null,
  };
}

export function explorerTx(sig) {
  return `https://solscan.io/tx/${sig}?cluster=devnet`;
}
