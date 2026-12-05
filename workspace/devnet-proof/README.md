# devnet-proof

Produces **real Solana devnet transactions** for the pm-AMM "Bands" proposal and
verifies every one of them against the RPC. It exists because the Arena sandbox
that owns this repository cannot reach `api.devnet.solana.com`; a GitHub-hosted
runner can.

## What it proves

`PROOF_KIND=full` (default) runs, in one job:

1. Load or generate a devnet keypair.
2. Claim mUSDC from the pm-AMM faucet.
3. Read SOL/USD from **Pyth Hermes** and define four price bands around it.
4. Create **one binary market** and **one 4-band `GroupMarket`** (group + 4 ×
   `initialize_market` + `deposit_liquidity` + `attach_leg_to_group`), both
   `DURATION_SECS` long.
5. Swap USDC→YES on both, with a real slippage bound and the 2% fee accounted for.
6. Wait out the expiry.
7. Resolve both — `resolveMarket` for the binary; `resolveGroup` + cascading
   `resolveGroupLeg` for the group, **with the winning leg chosen from the Pyth
   price at settle time**.
8. Claim winnings on both.
9. Verify every signature on-chain (`getSignatureStatuses`) and assert the
   resolved state of the market, the group and each leg. Writes `last-run.json`.

## Run it

```bash
cd workspace/devnet-proof
npm ci
node index.cjs --wallet-only     # first run: prints the pubkey to fund
node index.cjs                   # then the real proof
```

Or from GitHub: **Actions → devnet-proof → Run workflow**.

## Funding the wallet

The script needs a devnet wallet holding **~0.2 SOL** and mUSDC.

- **No secret set:** the script generates `devnet-wallet.json` (gitignored),
  prints the pubkey, and stops at the first RPC write. Fund that address:

  ```bash
  curl -X POST https://pm-amm-devnet.vercel.app/api/faucet \
    -H 'content-type: application/json' \
    -d '{"wallet":"<PUBKEY>"}'      # 1,000 mUSDC, +0.2 SOL drip if enabled
  ```

  Then re-run. Rent is ~0.014 SOL per binary market and ~0.063 SOL per 4-band
  group, so 2 SOL covers the whole build; 4 SOL is comfortable.

- **`DEVNET_WALLET` secret set:** base64 of the 64-byte secret key. Set it with

  ```bash
  gh secret set DEVNET_WALLET --repo The-Sovereign-Protocol/restructure
  ```

  The repository is **public** — never put a key in it. Only the Actions secret.

## Environment

| Var | Default | Notes |
|---|---|---|
| `DEVNET_WALLET` | — | base64 or JSON array of the 64-byte secret key |
| `RPC_URL` | `https://api.devnet.solana.com` | override with the `RPC_URL` repo variable |
| `PROOF_KIND` | `full` | `binary` \| `group` \| `full` |
| `DURATION_SECS` | `330` | must be **> 300** (`MIN_DURATION_SECS` on-chain) |

## Cost

| Item | SOL |
|---|---|
| 1 binary market (rent) | 0.0137 |
| 1 four-band group (rent) | 0.0630 |
| ~40 transactions (fees) | 0.0007 |
| **full run** | **≈ 0.08** |

## Known limitations

- The settle price comes from **Pyth Hermes** (off-chain REST), not from an
  on-chain push-feed account. That is deliberate for the proof: it exercises the
  same decision the app makes, without needing a Pyth receiver program. The
  production app should read the price on-chain — see the proposal.
- Pyth's fixed push-model accounts are deprecated for new integrations in 2026;
  the canonical path is Hermes + the Pyth Solana Receiver (pull model).
- The binary market is resolved to `"yes"` unconditionally; it exists to prove
  the base primitives, not to be a real market.
- `createGroup` seeds each leg at `floor(10_000/N)` bps, which satisfies
  `attach_leg_to_group`'s ±1 bps tolerance. For N=4 that is exactly 2500.
