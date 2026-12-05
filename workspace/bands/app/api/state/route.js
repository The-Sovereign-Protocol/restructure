import { NextResponse } from "next/server";
import { statusSummary } from "@/lib/actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Read on-chain state for everything the builder created.
 *
 * This is deliberately sessionless: it lists every market and group the
 * builder is the authority of, so anyone can verify what happened on-chain
 * without the browser holding the session.
 */
export async function GET() {
  try {
    return NextResponse.json(await statusSummary());
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e && e.message ? e.message : String(e)).slice(0, 400) },
      { status: 500 },
    );
  }
}
