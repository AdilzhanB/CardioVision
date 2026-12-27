/** Forwards a photo to the tracing service so the browser never needs its address. */
export const maxDuration = 300;

export async function POST(request: Request) {
  const base = process.env.DIGITIZER_URL ?? (process.env.NODE_ENV === "development" ? "http://127.0.0.1:8600" : "");
  if (!base) return Response.json({ detail: "Photo tracing is not connected on this site. Open an example or a CSV file instead." }, { status: 503 });
  const photo = await request.arrayBuffer();
  if (photo.byteLength > 15_000_000) return Response.json({ detail: "The photo is larger than 15 MB." }, { status: 413 });
  try {
    const reply = await fetch(`${base}/digitize`, {
      method: "POST", body: photo, headers: { "content-type": "application/octet-stream" }, signal: AbortSignal.timeout(290_000),
    });
    return new Response(reply.body, { status: reply.status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  } catch {
    return Response.json({ detail: "Photo tracing is not running. Start it with: python -m uvicorn server.app:app --port 8600" }, { status: 503 });
  }
}
