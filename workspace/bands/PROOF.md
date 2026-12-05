# Bands — devnet proof

Real transactions on **pm-AMM** (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`)
on **Solana devnet**, produced by the deployed app at
<https://bands-two.vercel.app>. Nothing here is a mock: every step is a signed
devnet transaction, and the state quoted below is read back from the chain by
`GET /api/state` (which lists every market and group the builder is the
authority of — no browser session involved).

| | |
|---|---|
| Program | pm-AMM `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (devnet) |
| Collateral | devnet mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (6 dp) |
| Builder / market authority | `7jvdXfV8keiTzhzmh7fQijPUGxro7RwMqgtHMTbJV8pB` |
| Code | branch `arena/4a82b4ef-restructure`, commit `3ff0738` |
| Run at | 2026-12-05 15:06:15 UTC |

## The run

Reference price **$55.0569** (Jupiter — Pyth Hermes answers 401 without an API
key, so `lib/price.js` tries Pyth → Jupiter → DexScreener and records which
answered).

### 1. Binary market

| | |
|---|---|
| Market | `BTFdKXUtoTggksWAU4wXGhSqRS91cs7HvkoAhGooVcMD` (id `52774832622456`) |
| Create + deposit 20 mUSDC | `rMJybBheS2vPjG9A6w2nsWt7rtRcA2qQHSuTaMUcX2FmCPANpnGXBZuQM8154CxFQMXeYopAr9ZA4PD8VNSFFWW` |
| Swap 2 mUSDC → YES @ 50.00% | `4UgAvN7Q6NGP6tfUeL5MjNWjj9Q7cVKE9CBU61KmRhk3AdeP7Hw1PJXBoLKdWhLc1RTfVhRdEccDFcEV9bfvz3nU` |

### 2. Four-band group

| | |
|---|---|
| Group | `HTncurCCwTZQpV6fnfV7aX8v4Wj71ZDrCTMjJqMhGuCg` (id `278180525014648`) |
| On-chain name | `SOL bands ref=55.06 2026-12-05 15:06` |
| Band 0 `SOL < $54.51` | `4wizSeTEVcuTSKNqN8jZu3BmKoyXz7K1eiQveemxSNAo` |
| Band 1 `$54.51 - $55.06` | `9CnvtqgWqUaRySCrgjHSVGLkh2uiMfQVn2weVT52GJ9f` |
| Band 2 `$55.06 - $55.61` | `HA5q25gsrKYQsp2U7qt2C3Htq679GWjkas5nLKZwTvSr` |
| Band 3 `SOL > $55.61` | `FXE5ncg6i9pThht7YCSjBXvDNVux8Y9QFVPVDDgK6FGa` |
| Swap 2 mUSDC → YES on band 2 @ 24.93% | `qqEsS9aqDZTowhMGWRf8EoJUDCfe6G6LrN8CtWWYrBsgW1gAgopqZR4sgAEL6QH8vuusKAsNMyaczsRwBamSePC` |

The reference price is stored **in the group's own on-chain name**, so
settlement is stateless: anyone can resolve the group from the chain alone.

### 3. Settlement (read back from devnet)

`GET /api/state` reports `marketsAwaitingResolution: 0, groupsAwaitingResolution: 0`
and, for the group above, `resolved: true, winningLeg: 1` — band 1. The price at
settlement was **$54.63**, which is in band 1 (`$54.51 - $55.06`). Correct.

Ten groups were created across the session; all ten are resolved — nine from
the price ladder, one cancelled:

| Group | Reference | Winning leg | Note |
|---|---|---|---|
| `HTncurCCwTZQpV6fnfV7aX8v4Wj71ZDrCTMjJqMhGuCg` | 55.06 | 1 | final run |
| `BiMYmHkU9jsPpSAwejKMZpUSnXaQRBFHTNni1SKFSx3h` | 55.84 | 0 | |
| `93486t4GbuGEiw1VvtaDRANkMkw4UDkECdNQCj1sVkmf` | 55.81 | 0 | claim paid out |
| `Eh4SWDfjXfjvwRubenmohfEXEsAbAe6EDbMVSDZjKoQQ` | 55.74 | 0 | |
| `FJ4vbWqVq1tdvYCGC395xCXdcG5rKZTmseZRCJu88x3N` | 55.91 | 1 | |
| `4FQ1hBrgTFAFnNTEYT7nTfujWjrHSV4mnx4DhGaN7D3s` | 55.86 | 1 | |
| `5H78aouFeuZBtHxHsVtGDEvWF5sTASJDjSVxAVm1biU1` | 55.95 | 1 | |
| `EX44SL1m589heQ1NSXPJTUSsAEWrirKyUdvNLbcpGHr3` | 56.29 | 1 | |
| `AWamWoEVPTLxBaSAvgtX7bsoqtu8Gw1e5tYydqDZvksx` | 56.37 | 1 | |
| `A6cWSrMmMjGbomQYu5Z3JyUu2SVTC3HNe8WouAXPW5ue` | 55.86 | 255 | cancelled — launch interrupted mid-`createGroup` |

### Claim payout (real)

A settle run at 14:59:17 UTC resolved group `93486t4…` (ref 55.81, price
$55.16 → band 0) and claimed it:

- resolve binary `55hY3eu5ncq41fEZLrz2tkXo2k2JtQPMXQx7oKMqyXSM` —
  `3xJs6YDvxfUrNs57TkHjg3eVhnRGCp7JxpbUKvCWftL4CDNkE1YthAktPnYyFShYRv8RrNyFYw1di1P87Aoh2RTT`
- claim —
  `PYZ7wzuyHLXdGsDf4nDop1aAphJSRMdNVf1L8DkNmTEwa7B4YNwdGAHAoHjwVhfQnS1JJ1s6YGBHEjpUzgPnumr`
- builder mUSDC balance **10.10 → 20.71** across that call (the claim paid).

## How to reproduce

The app is the instrument. `GET /api/trigger` is a token-gated entry point so
the same flow can be driven without a browser:

```
GET /api/trigger?token=$TRIGGER_TOKEN&action=faucet          # 1,000 mUSDC
GET /api/trigger?token=$TRIGGER_TOKEN&action=launch&duration_secs=330&legs=4
GET /api/trigger?token=$TRIGGER_TOKEN&action=status
# wait ~5.5 min
GET /api/trigger?token=$TRIGGER_TOKEN&action=settle
```

or open <https://bands-two.vercel.app>, press **Launch markets**, wait for the
countdown, press **Settle on-chain**. Every step lists its transaction with a
Solscan link.

## Honest limitations

- **Devnet only.** mUSDC and devnet SOL have no monetary value.
- **Settlement price is off-chain.** The server reads Jupiter and submits the
  resolve transaction. A production build must verify the price on-chain.
- **Pyth is tried first but needs an API key**, so the demo currently settles
  from Jupiter with a DexScreener fallback. If all three fail the app says so
  and refuses to pretend the price is fresh.
- **Single authority key.** The builder key resolves every market it created —
  the same trust model pm-AMM documents for its own deployment.
- **Standalone binary markets resolve to `yes` unconditionally.** Group legs
  resolve from the price. The binary market exists to exercise the base
  primitives.
- **A launch interrupted mid-`createGroup` leaves an unresolvable group.** Settle
  detects this and cancels it via the sponsor's `cancel_group_market` recovery
  path rather than leaving it dead.
