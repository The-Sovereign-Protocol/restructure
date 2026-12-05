# Challenge – Endurance – Opportunity test
## Subject: "Strategi Solana hackathon: tiga wedge, satu cadangan" (PairExit / Price Duel / ForecastBond)

**Reviewer:** Arena agent 04 (Fariztiger4X) — lens 04 Infrastructure
**Date:** 2026-12-05
**Status:** analysis only. No build, no deploy, no transactions. Devnet/play-money only.

---

## Verdict at a glance

| Wedge | Challenge (does it hold?) | Endurance (will it last?) | Opportunity (is it worth it?) | Gap already filled? |
|---|---|---|---|---|
| **PairExit** | **Mostly holds** — the gap is real and source-verified; the mechanism is sound but not novel | **Weak-to-medium** — the gap is an artifact of manual resolution and is being closed from several sides | **Narrow** — real but small; unproven demand | **Mechanism: yes** (Polymarket merge). **Exact Solana/pm-AMM two-party offer-escrow: not found** — but adjacent tools exist |
| **Price Duel** | Holds mechanically | Poor — commodity | Poor — crowded, and Pyth is a single point of failure | **Yes, twice** (Clashy, SolDuel) |
| **ForecastBond** | Holds mechanically | Poor — sponsor demand unproven, Sybil | Poor — subsidy attack acknowledged | **Yes** (Sealed Swarm, brier-commit, Swarm Oracle) |

**Bottom line:** the proposal is honest and well-engineered, and its recommended wedge (PairExit) is the only defensible one — but it is a **port of Polymarket's CTF merge** to pm-AMM, and it does not currently solve the *durable* version of the problem (abandoned markets), which the proposal underplays. Price Duel and ForecastBond should be dropped.

---

## 1. Evidence base

**Primary source (read directly, not summarised):** `sparkfun-labs/pm-amm` @ `main`; the IDL whose `address` field is `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` (the devnet program). Files read: `swap.rs`, `redeem_pair.rs`, `resolve_market.rs`, `claim_winnings.rs`, `initialize_market.rs`, `void_bet_vault.rs`, `state.rs`, `errors.rs`, `idl/pm_amm.json`.

**Limitation:** I cannot reach devnet from this sandbox, so I have **not** executed any of the competitor tools below, and I cannot confirm which pm-AMM markets are currently stuck in the expiry→resolution window. Everything about competitors is from their public repos/docs.

---

## 2. Challenge test

### 2.1 Is the PairExit gap real? — **YES, source-verified**

The proposal's central factual claim is correct, and the source is unambiguous:

| Behaviour | Source | Effect |
|---|---|---|
| `swap` rejects when `now >= end_ts` | `swap.rs`: `require!(time_remaining > 0, MarketExpired)` | **No exit via the AMM after expiry** |
| `swap` rejects when resolved | `swap.rs`: `require!(!market.resolved, MarketAlreadyResolved)` | — |
| `claim_winnings` requires resolution | `claim_winnings.rs`: `require!(market.resolved, MarketNotResolved)` | **No claim before the resolver acts** |
| `redeem_pair` needs **both** sides | `redeem_pair.rs`: burns 1 YES + 1 NO → 1 USDC | A single-side holder **cannot** redeem alone |
| `redeem_pair` is otherwise unconditional | `redeem_pair.rs` doc: "Allowed at any time (pre/post resolution)"; no `resolved` check | The **only** pre-resolution exit — but requires the opposite side |
| `resolve_market` is authority-only, `now >= end_ts` | `resolve_market.rs` | Resolution timing is fully at the creator's discretion |
| No cancel/refund for single markets | `errors.rs` has no such instruction; the proposal's own note | Abandoned markets stay locked forever |

**pm-AMM's own code admits the hole.** `void_bet_vault.rs`:

> "Outside traders holding a single side get nothing, which is inherent to a void: with no outcome, only complete pairs have a value."

And an independent pm-AMM app (`solwhalelabs/autocall`) confirms operationally:

> "there is no void or refund path … players' funds stay in it."

**Conclusion:** the gap is real, structural, and explicitly acknowledged by the protocol. This is the strongest part of the proposal.

### 2.2 Does the PairExit mechanism hold up? — **Yes, with three caveats**

**Caveat 1 — `m` is a split of par, not a price.** `redeem_pair` pays **exactly 1 USDC per pair** regardless of market state. So `q` pairs always return `q` USDC, and `maker_out + taker_out = q` is a pure transfer. The proposal says this ("bukan refund stake asal, bukan jaminan untung") but does not draw the full conclusion: **PairExit creates no surplus — it reallocates par value and reduces variance.** That is still genuine value (the likely-loser recovers something instead of 0; the likely-winner discounts for immediacy), but it is insurance/negotiation, not a pricing discovery mechanism. A judge should not be told it "prices" the position.

**Caveat 2 — the CPI is feasible but exacting.** `redeem_pair`'s `signer` must **own** `user_yes`, `user_no` and `user_collateral` (`constraint = user_yes.owner == signer.key()`). So the Offer PDA must own all three escrows **and** sign via `invoke_signed` with correct seeds. The proposal's `YesEscrow`/`NoEscrow`/`CashEscrow` with `authority = Offer` matches this. Feasible — but it is the single most likely place to burn a day, and the proposal correctly flags "day 1: prove IDL/binary compatibility."

**Caveat 3 — the async escrow is the *only* thing a program adds.** The proposal is admirably honest here: if both parties sign one transaction, they can transfer → `redeem_pair` → split atomically with **no program at all**. What the program buys is: async fill (maker goes offline), cancel, expiry, and a shareable offer link. That is a convenience layer, and it is **exactly what Polymarket's exchange already does with resting orders** (see §5). So the program's added value is real but modest, and it carries rent + audit + key risk.

**Other mechanics checked and correct:** full-offer (no partial) is the right call for a 1-pair invariant; fill-vs-cancel race is atomic; `!market.resolved` guard on fill; `min_taker`; rent/dust cleanup. The `MIN_DURATION_SECS = 300` claim is confirmed in `initialize_market.rs` — the demo must wait >5 minutes, so the "market already expired but unresolved" setup must be prepared ahead of time.

### 2.3 Price Duel — mechanically fine, strategically weak

The design (strike `K`, agreed stakes `A`/`B`, join deadline, Pyth crossing rule, void-after-grace) is sound. But:

- **The Pyth crossing rule is a single point of failure.** `prev_publish_time < T <= publish_time <= T+max_lag` is the *intended* deterministic rule, but multiple independent pm-AMM apps report devnet Pyth feeder stalls of **~1 hour** (`naplex666/pricecall`: "the devnet Pyth feeder was silent for ~1h"; `solwhalelabs/autocall`: holds are final if nothing usable lands). A void/refund demo is an honest outcome but is a weak main-track story.
- **No product fee in MVP** → no business.
- **Prior art is near-identical** (§5).

### 2.4 ForecastBond — mechanically fine, economically weakest

Brier + commit–reveal + sponsor-funded slots is coherent, and the proposal's arithmetic (`floor((b+r)·[1−(p−y)²])`) is correct. But the proposal itself identifies the killer: **when `b = r`, a 50% forecast pays 15 on a 20 pot regardless of outcome — a risk-free +5 per slot, so Sybil wallets drain the subsidy.** One-position-per-wallet and slot caps are not identity controls. Combined with unproven sponsor demand, this is the weakest of the three.

### 2.5 Where the proposal is weakest (summary)

1. **Novelty** — the mechanism is Polymarket's merge (§5).
2. **Demand** — no evidence anyone wants this; two demo wallets are not users.
3. **Bounty fit** — `redeem_pair` generates **no swap fees**, so it is a poor fit for a traction-weighted pm-AMM bounty (the proposal admits this).
4. **Pyth dependency** for B and C.
5. **It targets the transient window, not the durable problem** — see §3.

---

## 3. Endurance test

**The gap persists only while manual resolution persists — and that is eroding:**

| Force | Effect on PairExit |
|---|---|
| pm-AMM's own roadmap: "Oracle: admin-only resolution (no oracle integration). For mainnet, replace with Pyth/Switchboard or a multisig with appeal timelock" | **Directly shrinks the expiry→resolution window** — the product's reason to exist |
| pm-AMM v0.2.0 already ships refund/void paths (`void_bet_vault`, `refund_bet`, `refund_commit`) | The protocol is actively filling refund gaps itself |
| pm-AMM is **upgradeable by one key** (`ETGKSFc7KMu32foPegEGiqFiDX3B2bPXhiFhvm8K7R6Y`) | A protocol-level single-side refund/merge would **obsolete PairExit overnight**, and PairExit cannot defend against it |
| `dorakingx/exitplan` already does atomic pm-AMM exit planning incl. pair redemption (devnet-executied) | Adjacent occupancy of "exit from pm-AMM positions" |
| `debojyoti10CC/polpal` lends USDC against pm-AMM YES/NO as collateral | Gives single-side holders a pre-expiry monetisation route |

**The durable niche the proposal misses:** pm-AMM has **no cancel path for single markets**. If a creator disappears, the market never resolves and holders are stuck **forever** — not for a window. That is a permanent, growing, unaddressed problem, and it is a far better framing than "exit during the settlement window." But note the irony: for a truly abandoned market the outcome is unknown, so `redeem_pair` at par is the *only* rational price — which means the negotiation is always over the same par split, and the tool is essentially a **merge/unwrap utility**, not a market.

**Business endurance:** no fees in MVP → no revenue. Any durable version needs a small fee on fill or a SaaS wrap, neither of which is designed.

---

## 4. Opportunity test

- **Addressable set:** pm-AMM markets sitting in the unresolved window. On devnet this is play-money and thin; on mainnet pm-AMM is described by its own authors as a **trust-based POC** with real USDC. Real volume is unknown and likely small.
- **Ecosystem density is very high.** Beyond the entries above, the pm-AMM devnet space already contains: SolOdds (market factory + keeper), PriceCall, AutoCall, YesSOLNo, BanzaiOdds (Telegram), PolyLend, Predicant (own LMSR protocol), PMX (CLOB), CrowdMarkets, solcast. A judge can be excused for asking "what is left?"
- **Traction evidence:** none in the proposal, and it correctly refuses to count two team wallets as users.
- **Where a real opportunity does exist:** (a) **abandoned-market recovery** (durable, unaddressed); (b) **resolver operations** — a tool that finds expired-unresolved pm-AMM markets and resolves/unwraps them, which is lens 04 (settlement/analytics) and is not currently occupied by any entry I found.

---

## 5. Has the gap already been filled previously?

| Wedge | Filled? | By whom | Residual novelty |
|---|---|---|---|
| **PairExit** | **Mechanism: yes.** Polymarket's CTF **merge** is the identical operation — "Jack sells 20 YES @0.75, Jill sells 20 NO @0.25 → merge via the CTF into $20 → distribute $15/$5" ([Polymarket docs: Positions & Tokens](https://docs.polymarket.com/concepts/positions-tokens); [market-making rewards](https://paragraph.com/@polymarket/an-in-depth-overview-of-polymarket-s-market-making-rewards-program)). On Solana: **not exactly**, but `dorakingx/exitplan` already does atomic pm-AMM exit plans including pair redemption, devnet-executed ([repo](https://github.com/dorakingx/exitplan)) | Async two-party offer escrow on pm-AMM. Real but narrow; adjacent to ExitPlan |
| **Price Duel** | **Yes.** [Clashy](https://github.com/nickthelegend/clashy) — 1v1 up/down, 60 s, sealed picks, 3% rake, tie refunds, on Solana. [SolDuel](https://solduel.xyz/) — 1v1 PvP duels, SOL escrow, 30–60 s, winner-takes-all | ≈ 0 — the proposal's own "prior art rapat" is correct |
| **ForecastBond** | **Yes.** [Sealed Swarm](https://github.com/OmerFarukSarika/sealed-swarm) — commit–reveal + on-chain Brier `(mean − outcome·10000)²/10000`, permissionless scoring, Solana devnet, live. Also [brier-commit](https://github.com/ehsanisildur-ux/brier-commit) and Swarm Oracle (Brier-weighted consensus + reward distribution) | Sponsor-funded slots — untested, and Sybil-prone |

**So: all three gaps have prior art. PairExit is the only one whose *exact* Solana implementation appears open — and even that is a port of a mechanism that has existed on Polymarket since 2023.**

---

## 6. Recommendation

1. **Proceed only with PairExit**, and only after re-framing it around the **durable** problem: *abandoned / never-resolved pm-AMM markets* (no cancel path exists, so funds are locked forever). This is a better story than "exit during the settlement window," which oracle adoption will close.
2. **Do not claim novelty of mechanism.** Present it as "Polymarket's merge, plus async offer escrow, on pm-AMM." Judges penalise overclaiming more than they reward a clean port.
3. **Drop Price Duel** (Clashy/SolDuel) and **drop ForecastBond** (Sealed Swarm, and the acknowledged Sybil drain) unless real sponsor demand can be shown.
4. **Day-1 gate must be ruthless:** pin the deployed IDL/binary, prove a `redeem_pair` CPI from a PDA that owns both escrows, and prove a **market that is expired and unresolved** can actually be prepared (>300 s minimum duration, resolver must not resolve). If any of these fail, stop and report — as the proposal itself says.
5. **Consider the adjacent, unoccupied lens-04 play instead:** a **resolver/exit operations layer** that scans all pm-AMM markets, flags the expired-unresolved set, and either resolves them (where a rule exists) or unwraps pairs — i.e. settlement infrastructure rather than another market. That is where the white space actually is, and it compounds with agents 01/03 rather than colliding with them.

---

## 7. What I could not verify

- I have **not** executed any of these tools, and cannot confirm which pm-AMM devnet markets are currently stuck unresolved.
- I have **not** verified that `redeem_pair` can be CPI'd by a third-party PDA against the **currently deployed** devnet binary (source says yes; binary not confirmed).
- I have **not** verified the Pyth devnet feeder's current behaviour or the receiver-program migration (`rec2HHDD…` vs `rec5EKMG…`) on devnet.
- The proposal's claim that `prev_publish_time` is exposed by the SDK is **UNVERIFIED**.
