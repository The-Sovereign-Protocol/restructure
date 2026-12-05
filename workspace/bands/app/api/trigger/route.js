import { NextResponse } from "next/server";
import { launchMarkets, settleExpired, statusSummary } from "@/lib/actions";
import { claimFaucet } from "@/lib/pmamm";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Token-gated GET trigger, so the demo can be driven without a browser
 * (CI, a judge's phone, or an agent that cannot reach the page).
 *
 *   GET /api/trigger?token=…&action=status
 *   GET /api/trigger?token=…&action=launch
 *   GET /api/trigger?token=…&action=settle
 *
 * The token lives in the TRIGGER_TOKEN env var and is required — without it
 * every action returns 401. It is a devnet demo, but a state-changing endpoint
 * should still not be open.
 */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");
  if (!process.env.TRIGGER_TOKEN || token !== process.env.TRIGGER_TOKEN) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const action = searchParams.get("action") || "status";
  try {
    if (action === "launch") {
      return NextResponse.json(
        await launchMarkets({
          durationSecs: Math.max(301, Number(searchParams.get("duration_secs")) || 330),
          legCount: Math.min(8, Math.max(2, Number(searchParams.get("legs")) || 4)),
          budgetPerLegUsdc: Math.max(1, Number(searchParams.get("budget_per_leg")) || 25),
          depositUsdc: Math.max(1, Number(searchParams.get("deposit_usdc")) || 20),
        }),
      );
    }
    if (action === "settle") {
      const lim = Number(searchParams.get("limit"));
      return NextResponse.json(
        await settleExpired({ limit: Number.isFinite(lim) && lim > 0 ? Math.floor(lim) : null }),
      );
    }
    if (action === "status") {
      return NextResponse.json(await statusSummary());
    }
    if (action === "faucet") {
      // Always 200: the point is to read the faucet's own error (rate limit,
      // mint down) rather than to have the request fail opaquely.
      try {
        return NextResponse.json({ ok: true, faucet: await claimFaucet() });
      } catch (e) {
        return NextResponse.json({ ok: false, error: (e && e.message ? e.message : String(e)).slice(0, 300) });
      }
    }
    return NextResponse.json({ ok: false, error: `unknown action: ${action}` }, { status: 400 });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e && e.message ? e.message : String(e)).slice(0, 400) },
      { status: 500 },
    );
  }
}
