/** Only paths on this site may follow a sign-in, so a crafted link cannot send people elsewhere. */
export function safePath(path: string | null | undefined, fallback = "/library"): string {
  if (!path || !path.startsWith("/")) return fallback;
  try {
    const url = new URL(path, "http://site.invalid");
    return url.origin === "http://site.invalid" ? url.pathname + url.search : fallback;
  } catch { return fallback; }
}
