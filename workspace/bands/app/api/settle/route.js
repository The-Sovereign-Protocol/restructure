import { NextResponse } from "next/server";
import { settleExpired } from "@/lib/actions";

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Settle. No arguments needed: this resolves every market and group the
 * builder created that is past expiry and still unresolved.
 */
export async function POST(req) {
  const body = await req.json().catch(() => ({}));
  try {
    return NextResponse.json(
      await settleExpired({
        limit: Number(body.limit) > 0 ? Math.floor(Number(body.limit)) : null,
      }),
    );
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: (e && e.message ? e.message : String(e)).slice(0, 400) },
      { status: 500 },
    );
  }
}
