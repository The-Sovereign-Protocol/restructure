import { NextResponse } from "next/server";
import { PROGRAM_ID, RPC_URL, USDC_MINT, balances } from "@/lib/pmamm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public, non-secret configuration for the browser UI. */
export async function GET() {
  let bal = null;
  try {
    bal = await balances();
  } catch (e) {
    bal = { error: e.message.slice(0, 200) };
  }
  return NextResponse.json({
    ok: true,
    cluster: "devnet",
    programId: PROGRAM_ID.toBase58(),
    usdcMint: USDC_MINT.toBase58(),
    rpc: RPC_URL,
    builder: bal,
    // Only whether a token exists — never its value.
    triggerConfigured: !!process.env.TRIGGER_TOKEN,
  });
}
