import { NextResponse } from "next/server";
import { launchMarkets } from "@/lib/actions";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Launch the demo. See lib/actions.js for what actually happens. */
export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  try {
    return NextResponse.json(
      await launchMarkets({
        durationSecs: Math.max(301, Number(body.durationSecs) || 330),
        legCount: Math.min(8, Math.max(2, Number(body.legCount) || 4)),
        budgetPerLegUsdc: Number(body.budgetPerLegUsdc) || 25,
        depositUsdc: Number(body.depositUsdc) || 20,
      }),
    );
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e && e.message ? e.message : String(e)).slice(0, 400) },
      { status: 500 },
    );
  }
}
