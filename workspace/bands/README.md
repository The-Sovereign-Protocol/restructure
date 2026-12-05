# Bands

Multi-outcome (price-band) markets on **pm-AMM**, with **Pyth** settlement.
Runs on Solana devnet.

> **One sentence:** this makes pm-AMM more useful for prediction-market
> creators and traders by letting them launch multi-outcome price-band markets —
> not just binary YES/NO duels — that settle automatically from Pyth, with every
> step a real Solana devnet transaction.

## What it does

| Route | Effect |
|---|---|
| `POST /api/launch` | Creates **one binary market** and **one 4-band `GroupMarket`** (group + 4 × `initialize_market` + `deposit_liquidity` + `attach_leg_to_group`), then swaps USDC→YES on both. Verifies every signature on-chain. |
| `POST /api/settle` | Reads SOL/USD from Pyth, picks the winning band, calls `resolveGroup` + cascades `resolveGroupLeg` on every leg, claims, then resolves + claims the binary market. |
| `GET /api/state` | Reads on-chain state for a launched session. |
| `GET /api/config` | Public config + builder balances. |
| `/` | The demo UI. |

The judge flow is: open the URL → **Launch markets** → wait ~5½ minutes →
**Settle**. Every transaction signature is shown with a Solscan link.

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
- **Settlement reads Pyth Hermes off-chain**, then the server submits the
  resolve transaction. A production build should verify the price on-chain; the
  2026 Pyth path is Hermes + the Pyth Solana Receiver (pull model), as the fixed
  push-feed accounts are deprecated.
- **The builder key is a single authority.** It can resolve any market it
  created. That is the same trust model pm-AMM documents for its own mainnet
  deployment.
- **The binary market is resolved to `"yes"` unconditionally.** It exists to
  demonstrate the base primitives, not to be a real market.
- **No front-end wallet.** Trades are signed by the server-side builder key to
  keep the demo to one click. A real deployment would use the sponsor's burner
  wallet kit.
