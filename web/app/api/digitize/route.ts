import { hasAccounts } from "@/lib/supabase/config";
import { serverClient } from "@/lib/supabase/server";

export const maxDuration = 300;
const reply = (status: number, detail: string) => Response.json({ detail }, { status });

/** Forwards a photo to the tracing service so the browser never learns its address or key. */
export async function POST(request: Request) {
  const local = process.env.NODE_ENV === "development", base = process.env.DIGITIZER_URL || (local ? "http://127.0.0.1:8600" : "");
  const key = process.env.DIGITIZER_KEY, secret = process.env.DIGITIZER_SECRET;
  if (!base) return reply(503, "Photo tracing is not connected on this site. Open an example or a CSV file instead.");
  if (key && hasAccounts) { // the hosted service costs money per photo, so it is for signed-in readers
    const { data } = await (await serverClient()).auth.getClaims();
    if (!data?.claims) return reply(401, "Sign in to trace a photo. Examples and CSV files work without an account.");
  }
  const photo = await request.arrayBuffer();
  if (photo.byteLength > 15_000_000) return reply(413, "The photo is larger than 15 MB.");
  try {
    const traced = await fetch(`${base}/digitize`, {
      method: "POST", body: photo, signal: AbortSignal.any([request.signal, AbortSignal.timeout(290_000)]),
      headers: { "content-type": "application/octet-stream", ...(key && secret ? { "Modal-Key": key, "Modal-Secret": secret } : {}) },
    });
    // Anything but JSON comes from the host in front of the service, such as a refused key or a spent budget.
    if (!traced.headers.get("content-type")?.includes("json")) {
      console.error("tracing service answered", traced.status);
      return reply(503, "Photo tracing is not available right now. Try again later, or open an example.");
    }
    return new Response(traced.body, { status: traced.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return reply(503, local ? "Photo tracing is not running. Start it with: python -m uvicorn server.app:app --port 8600" : "Photo tracing did not answer in time. Try again in a minute.");
  }
}
