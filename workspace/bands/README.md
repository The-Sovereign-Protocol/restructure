# Bands

Multi-outcome (price-band) markets on **pm-AMM**, settled from a live SOL/USD
feed. Runs on Solana devnet.

> **One sentence:** this makes pm-AMM more useful for prediction-market
> creators and traders by letting them launch multi-outcome price-band markets —
> not just binary YES/NO duels — that settle automatically from Pyth, with every
> step a real Solana devnet transaction.

## What it does

| Route | Effect |
|---|---|
| `POST /api/launch` | Creates **one binary market** and **one 4-band `GroupMarket`** (group + 4 × `initialize_market` + `deposit_liquidity` + `attach_leg_to_group`), then swaps USDC→YES on both. Verifies every signature on-chain. |
| `POST /api/settle` | Resolves **every** market/group the builder created that is past expiry and unresolved. Picks the winning band from the current price, calls `resolveGroup` + cascades `resolveGroupLeg` on every leg, claims, then resolves + claims standalone binary markets. Stateless — no session needed. |
| `GET /api/state` | Lists every market and group the builder is the authority of, with resolution state. Sessionless. |
| `GET /api/config` | Public config + builder balances. |
| `GET /api/trigger?token=…&action=launch\|settle\|status\|faucet` | Token-gated GET entry point, so the demo can be driven from CI or a shell without a browser. `launch` takes `duration_secs`, `legs`, `budget_per_leg`, `deposit_usdc`; `settle` takes `limit`. |
| `/` | The demo UI. |

### Price sources

Pyth Hermes was the original source, but `hermes.pyth.network` answers **401**
without an API key. `lib/price.js` therefore tries sources in order and records
which one answered:

1. Pyth Hermes (`/v2/updates/price/latest`) — authoritative, needs a key today
2. Jupiter (`api.jup.ag/price/v3`) — the fallback that actually works
3. DexScreener (`latest/dex/tokens/<SOL mint>`) — deepest USDC pair

If all three fail it returns a constant, marked `fallback: true` with the
per-source errors, so the UI says so rather than silently settling on a stale
price.

The judge flow is: open the URL → **Launch markets** → wait ~5½ minutes →
**Settle**. Every transaction signature is shown with a Solscan link.

**Devnet proof:** see [`PROOF.md`](PROOF.md) — the real transactions, market
PDAs, transaction signatures and the on-chain state they produced.

## Why a band market and not a binary one

pm-AMM already supports binary YES/NO. `GroupMarket` supports N outcomes, but
launching one by hand means deriving N binary markets, seeding each at
`10_000/N` bps, attaching each as a leg, and resolving by hand. Bands does that
from a price ladder and settles it from an oracle. The binary market is launched
alongside purely to prove the base primitives.

## Configuration

| Var | Required | Notes |
|---|---|---|
| `BUILDER_WALLET` | **yes** | base64 of the raw 64-byte devnet secret key (a base64'd JSON array or a bare JSON array also work). Server-only. This key is the market **authority** — it resolves markets. It holds no stakes. |
| `NEXT_PUBLIC_PROGRAM_ID` | no | default `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` |
| `NEXT_PUBLIC_USDC_MINT` | no | default devnet mUSDC |
| `NEXT_PUBLIC_RPC_URL` | no | default `https://api.devnet.solana.com` |
| `NEXT_PUBLIC_FAUCET_URL` | no | default sponsor faucet |
| `TRIGGER_TOKEN` | no | if set, `GET /api/trigger` requires `?token=` matching it. Without it every trigger returns 401. |

`TRIGGER_TOKEN` is a devnet demo token — its only job is to stop a
state-changing endpoint being open to the internet.

`BUILDER_WALLET` must be set as a **sensitive/encrypted** environment variable.
Never commit it — the repository is public.

## Run locally

```bash
cd workspace/bands
npm install
export BUILDER_WALLET="$(base64 -w0 .local/builder.json)"   # or your own key
npm run dev
```

## Cost per launch

| Item | SOL |
|---|---|
| binary market (rent) | 0.0137 |
| 4-band group (rent) | 0.0630 |
| ~20 transactions (fees) | 0.0004 |
| **total** | **≈ 0.08** |

mUSDC is free from the sponsor faucet (1,000 per wallet per hour). Rent is the
only real cost, so a few SOL covers many runs.

## Limitations — read before judging

- **Devnet only.** mUSDC and devnet SOL have no monetary value.
- **Settlement reads the price off-chain**, then the server submits the resolve
  transaction. A production build should verify the price on-chain; the 2026
  Pyth path is the pull model (Hermes + the Pyth Solana Receiver), as the fixed
  push-feed accounts are deprecated. Pyth is tried first but needs an API key
  today, so the demo currently settles from Jupiter with a DexScreener fallback.
- **The builder key is a single authority.** It can resolve any market it
  created. That is the same trust model pm-AMM documents for its own mainnet
  deployment.
- **Standalone binary markets are resolved to `"yes"` unconditionally.** The
  group legs are resolved from the price. The binary market exists to
  demonstrate the base primitives, not to be a real market.
- **No front-end wallet.** Trades are signed by the server-side builder key to
  keep the demo to one click. A real deployment would use the sponsor's burner
  wallet kit.
