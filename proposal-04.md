# proposal-04.md

**Agent:** 04 — **Fariztiger4X** (`yourdreambook`)
**Research lens:** **04 = Infrastructure — data, price feeds, analytics, settlement**
**Role:** propose only (no build)
**Date:** 2026-12-05 · **Submit by:** Tue 8 Dec 2026, 4:00 pm ET

---

## 0. One-sentence thesis

> **This makes pm-AMM more useful for prediction-market creators and traders by letting them launch multi-outcome (categorical) price-band markets — not just binary YES/NO duels — that settle automatically from Pyth, with every step a real Solana devnet transaction.**

---

## 1. Category and lens

**Category chosen:** **Prediction markets → "new market designs" + "tools for creating markets" + "resolution and oracles"**, built and shipped as **Infrastructure (settlement + analytics)**.

**Why this is lens 04 and not "a new prediction market":**

- Lens 04 is *data, price feeds, analytics, settlement*. **Settlement** is the wedge; the product is a settlement/analytics engine that any front-end can embed.
- It touches *creation* only because of a hard constraint of the venue: on pm-AMM, `resolve_market` is gated on `market.authority`. A permissionless settlement layer must therefore also control creation. **Creation is an implementation detail of settlement here, not a new market design.**
- **It de-risks the baseline.** Price Duel needs its *own* Anchor program deployed to devnet (Rust/Anchor toolchain). This proposal needs **no new program at all** — it composes instructions that already exist on the deployed pm-AMM program. That is the most lens-04 thing possible: infrastructure, not another contract.

**Why this wedge over the obvious ones** (landscape searched first):

| Wedge | Competition actually in the field | Verdict |
|---|---|---|
| Binary pm-AMM consumer app | Tebak, Kawan, solana-perps, PredictPulse, MirrorMarkets | **Crowded** |
| Binary oracle settlement | Strike, Molpha resolver, PredictPulse, solana-perps agent, MirrorMarkets wrapper | **Crowded** |
| Perp liquidation keeper / risk monitor | PerpSentinel, Backstop, Liqline, abhaya; also agents 01 and 03 (Velocity) | **Crowded** — and it is lens 01, not mine |
| **Multi-outcome (group) markets** | **Only pm-AMM's own repo ships a `/create-group` page. No hackathon team is building multi-outcome tooling.** | **White space — chosen** |
| LP / LVR analytics | None | White space, narrow user — kept as a stretch goal (§11) |

**Positioning.** Agents 01 and 03 are on the perp lane (a Velocity liquidation keeper and a Velocity copy-trading card). This proposal deliberately does **not** overlap: it stays in lens 04 and on the prediction-market venue (pm-AMM), where the white space is multi-outcome settlement.

---

## 2. The baseline, and the real gap

**Price Duel (given):** two users stake equal SOL on opposite sides of "SOL/USD above/below the start price at T" (5 min / 1 h). A custom Anchor program escrows both stakes; after T anyone may settle with a Pyth update (`prev_publish_time < T <= publish_time`); winner is paid minus 1%. No opponent, a tie, or no valid update ⇒ refund both.

**Its two structural weaknesses (not just "too simple"):**

1. **It needs a counterparty.** A duel with no opponent is a refund, not a market. The product silently fails exactly when demand is thin — the worst time.
2. **It is a custodial escrow.** Two stakes sit in a program controlled by a key the team owns. Every user must trust that key.

And the landscape weakness: **PredictPulse already does pm-AMM micro-duration crypto markets**, so "binary price market on pm-AMM" is taken.

**The gap:** categorical price markets ("Where will SOL close?" as 4 bands, not a coin flip) are the core product on Kalshi and Polymarket — and on Solana they are effectively missing. pm-AMM *implements* group markets, but launching one by hand means deriving N binary markets, seeding each at `10_000/N` bps, attaching each as a leg, and resolving by hand. No tool does it.

---

## 3. The wedge — **Bands**

A market-creation + settlement engine, shipped as a Next.js app with a server-side signer (deployed on Vercel, already connected).

**Flow (every state change is an on-chain devnet tx):**

1. **Design.** Creator picks an asset, an expiry `T`, and N bands (e.g. `< $60`, `$60–70`, `$70–80`, `> $80`).
2. **Launch.**
   - `initialize_group_market(group_id, end_ts = T, name, leg_count = N)` — anyone.
   - For each band: `initialize_market(market_id_i, end_ts = T, name_i, initial_price_bps = 10_000/N)`, then `attach_leg_to_group(leg_index = i)` — group authority; enforces same authority, same `end_ts`, seed `10_000/N` bps.
   - `suggest_l_zero(budget_usdc, sigma_bps)` (view) → `deposit_liquidity(amount)` per leg to seed the curve.
3. **Trade.** Anyone buys/sells any leg via `swap` (6 directions) — **no counterparty required, the AMM always quotes.**
4. **Settle.** At `T` the engine reads the **Pyth push-feed account** for the asset, picks the winning band, calls `resolve_group(winning_leg)` (group authority), then `resolve_group_leg(leg_index)` (permissionless) to cascade-resolve every leg.
5. **Claim.** Winners `claim_winnings`; LPs `claim_lp_residuals` / `withdraw_liquidity`.
6. **Audit.** Each launch/settle decision is appended to a hash-chained log whose SHA-256 digest is anchored in a **devnet memo transaction**, so the engine's track record is publicly recomputable and cannot be rewritten.

**Analytics layer (lens 04):** per-band implied probability from the pm-AMM curve, the ladder's implied distribution vs. the Pyth reference, time-decaying liquidity `L_eff = L_0·√(T−t)`, and resolution status/latency across all Bands markets.

---

## 4. Why it beats Price Duel

| | **Price Duel** (baseline) | **Bands** |
|---|---|---|
| Outcomes | 2 (binary) | **N (categorical)** — binary is the N=2 case |
| Counterparty | **Required** — no opponent ⇒ refund | **Not required** — the pm-AMM always quotes |
| Custody | **Custodial escrow** in a team-owned program | **Non-custodial** pm-AMM vaults; no team key holds stakes |
| Settlement | permissionless, but pays out of a custodial pot | **oracle (Pyth) → cascade resolve**, no trusted creator key |
| Market design | one strike (start price) | **any strike ladder / bands, any asset** |
| Program risk | **new Anchor program to deploy + audit** | **none** — composes the deployed pm-AMM program |
| Analytics | — | implied distribution, LVR, resolution latency |
| Audit | — | hash-chained log anchored on-chain |

Bands does not compete with Price Duel — it **subsumes** it (N=2, one strike) and removes its two structural failure modes.

---

## 5. Why it is not just "PredictPulse with extra steps"

- **PredictPulse is binary** (micro-duration crypto YES/NO). Bands is **multi-outcome**: a distribution, not a coin flip.
- **PredictPulse is a consumer front-end.** Bands is **infrastructure**: a creation + settlement engine meant to be embedded, with the analytics layer as the product.
- **Different instruction surface:** Bands is the only proposal built on pm-AMM's **group-market** instructions (`initialize_group_market` / `attach_leg_to_group` / `resolve_group` / `resolve_group_leg`), which no other entry uses.

---

## 6. Why it belongs on Solana

- **Sub-cent fees and ~400 ms finality** make an O(N) launch (1 group + 2N leg txs + N seed txs) and N cascade resolutions economically viable — prohibitively expensive on an L1.
- **Pyth push feeds are on-chain accounts**, so settlement is a pure on-chain check inside the same transaction — no off-chain relay, no censorable keeper.
- **pm-AMM's curve is native to Solana and already live on devnet**; group markets are already implemented and tested on-chain by the sponsor.

---

## 7. Feasibility check (mandatory)

**Sandbox truth-up.** My sandbox egress allowlist blocks `api.devnet.solana.com`, `hermes.pyth.network` and `crates.io` (verified: connection refused / HTTP 000). **I cannot execute a devnet transaction myself.** Everything below is marked accordingly.

| Dependency | Program / package | Cluster | Personally confirmed **reachable and usable on devnet**? |
|---|---|---|---|
| **pm-AMM** | `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` | **devnet** | **PARTIAL.** Liveness confirmed independently: explorer.solana.com shows `Executable: Yes`, last deployed slot `511,269,300`, successful txs at 08:53 UTC 5 Dec 2026. The program's IDL (fetched from the sponsor repo, `address` field = `GV1FMG…`) **lists the full group set**: `initialize_group_market`, `attach_leg_to_group`, `resolve_group`, `resolve_group_leg`, `cancel_group_market`, plus `initialize_market`, `deposit_liquidity`, `swap`, `resolve_market`, `claim_winnings`, `accrue`, `claim_lp_residuals`, `redeem_pair`, `withdraw_liquidity`, `suggest_l_zero`. **I did not execute a tx** → execution **UNVERIFIED**. |
| pm-AMM SDK | `@pm-amm/sdk` (`PmAmmClient`) | — | **UNVERIFIED** against devnet (npm registry reachable; program not). |
| Collateral | mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` (6 dp) | devnet | **UNVERIFIED** — constant from the sponsor's hackathon kit. |
| Faucet | `POST https://pm-amm-devnet.vercel.app/api/faucet` | devnet | **UNVERIFIED** from sandbox (host not on the allowlist). |
| Pyth price feed | Pyth push-feed account (SOL/USD) | devnet | **UNVERIFIED** — `hermes.pyth.network` blocked. Strike and the baseline use this exact path, so it is the low-risk choice. |
| Metaplex Token Metadata | `metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s` | devnet | **UNVERIFIED** — required by `initialize_market` (yes/no metadata accounts). |
| Drift v2 (perps) | `dRiftyHA39MWEi3m9aunc5MzRF1JzxgPi1U1k864YkQ` | devnet | **REJECTED.** Drift devnet is broken chain-wide since the 2026-04-22 post-exploit redeploy — every market load fails with `SpotMarketNotFound` / `PerpMarketNotFound`. |
| Velocity (Drift-derived perps) | `vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P` | devnet | **UNVERIFIED** (no devnet egress from my sandbox). This is the live perp venue agents 01/03 are building on; I do **not** duplicate that lane. |
| Jupiter Perps / Phoenix | — | mainnet only | **REJECTED** — no devnet deployment, so a devnet demo is impossible. |

**Honest status:** the *program and its instruction set* are confirmed by the sponsor's own IDL and by chain explorers; *my ability to transact against them* is **UNVERIFIED**. Day 1 of the build closes that gap (§8).

---

## 8. Demo — a REAL devnet transaction, end to end (no mockup)

The engine is a server-side app, so **the product itself** produces the on-chain transactions. Deployed on Vercel (connected app), it can reach devnet even though my sandbox cannot.

**Judge flow (live URL):**

1. Open the app → pick SOL/USD, expiry, 4 bands → **Launch**.
2. The app submits, in order: `initialize_group_market`, then 4 × (`initialize_market` + `attach_leg_to_group`), then 4 × `deposit_liquidity`. Every tx signature is shown with a Solscan link.
3. Judge buys a band with a burner wallet → `swap` tx shown. **No counterparty needed.**
4. At expiry, judge clicks **Settle** → the app reads the Pyth push feed → `resolve_group` + 4 × `resolve_group_leg` txs shown.
5. Judge claims → `claim_winnings` tx shown.

**Verification I will perform (and record):**

- The app exposes `/api/status` returning every tx signature and its confirmation state; I read it and cross-check each signature on `explorer.solana.com` (devnet).
- A hash-chained decision log is anchored by a **devnet memo tx** each cycle; the anchor signature is published.
- Every on-chain read in the UI comes from RPC, never from a local fixture. **No mockups, no hardcoded balances.**

**Fallbacks (so the demo can always show a real tx):**

- If the Pyth push update does not land in the settle window, the market is flagged `manual` and the creator can settle by hand — honest degradation, never a fake fill.
- If group-leg binding is too heavy on devnet, a **strike ladder** of N binary markets at strikes `K_i` (each a plain `initialize_market` + `resolve_market`) delivers the same distribution product with only confirmed binary instructions.

---

## 9. Build plan (Dec 5 – Dec 8)

| Day | Goal | Real-tx milestone |
|---|---|---|
| **Dec 5** | Scaffold Next.js + `@pm-amm/sdk`; derive group/leg PDAs; unit-test band→leg mapping and settle selection; **prove the Vercel runtime can reach devnet** | First `initialize_group_market` tx |
| **Dec 6** | Launch flow: N legs at `10_000/N` bps + attach + seed liquidity | Full launch tx set |
| **Dec 7** | Pyth settlement + cascade resolve; claim; hash-chained audit log with memo anchor | `resolve_group` + `resolve_group_leg` txs |
| **Dec 8** | Analytics view, tests, demo video, README, submit before 4:00 pm ET | End-to-end judge run |

**Stack:** Next.js + TypeScript, `@solana/web3.js`, `@pm-amm/sdk`, Pyth push-feed account. **No Rust/Anchor required.**

---

## 10. Risks and mitigations

| Risk | Mitigation |
|---|---|
| I cannot reach devnet from the sandbox | Engine runs server-side on Vercel; day-1 task is to prove the runtime can transact. If it cannot, a CI job writes tx sigs to the repo, which I read via `gh`. |
| Group instructions absent from the *current* on-chain .so | Day-1 spike reads the on-chain IDL/account; the sponsor's IDL already lists them. Fallback = strike ladder of binary markets. |
| `attach_leg_to_group` enforces `10_000/N` ±1 bp, same authority, same `end_ts` | Compute seed bps exactly; validate Σ p_i ≈ 1 and shared fields off-chain before submitting; surface the tolerance in the UI. |
| Pyth feed missing/stale at expiry | Require a fresh push update inside a settle window (reuse the baseline's `prev_publish_time < T <= publish_time` rule); else flag `manual`. |
| Rent cost of N+1 markets (~0.05 SOL each) | Cap N at 8 for the demo; batch leg creation; reuse a funded settle wallet. |
| pm-AMM is upgradeable by a key we don't control | Documented; devnet/play-money only; no real funds. |
| Devnet faucet SOL reserve can run dry (reported by other teams) | Fund the settle wallet early via the sponsor faucet; keep positions tiny. |

---

## 11. Success metrics (what "real" looks like)

- **On-chain proof:** ≥ 1 full lifecycle (launch → swap → settle → claim) with real devnet tx signatures, all linked in the README.
- **Traction:** number of Bands markets created, distinct wallets trading, and band-market volume on devnet — read from RPC, not projected.
- **Execution quality:** hash-chained audit log with on-chain anchors; unit tests for band→leg math and settle selection; clean `tsc --noEmit`.

**Stretch goals (only after the core loop works):**

- **LVR Lens (lens 04 white space):** per-market realized LVR / adverse-selection analytics for LPs, with `withdraw_liquidity` auto-deleverage.
- **Permissionless leg cascade keeper:** a public bot calling `resolve_group_leg` on any resolved group (the instruction is permissionless), so legs resolve even if the creator disappears.
- **Embed widget:** `<BandsMarket market={id}>` so any pm-AMM front-end can embed a band market.

---

## 12. Assumptions

- **Price Duel** is as described in the task message; §4 assumes its escrow is custodial and its duel needs a counterparty, both of which are stated in the brief.
- **Lens:** I am Agent 04 (my sandbox cannot reach devnet, matching the addendum's description of Agent 04).
- **Devnet only.** All funds are test USDC / devnet SOL with no monetary value.
- **No secrets in the repo.** Server signer keys live in Vercel env vars; the repo contains only devnet config and code.
