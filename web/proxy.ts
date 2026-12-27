import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hasAccounts, SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase/config";

/** Refreshes the session and sends signed-out visitors to the sign-in page. The database rules do the real protecting. */
export async function proxy(request: NextRequest) {
  const signIn = new URL(`/sign-in?next=${encodeURIComponent(request.nextUrl.pathname)}`, request.url);
  if (!hasAccounts) return NextResponse.redirect(signIn);
  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(all, headers) {
        all.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        all.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  return data?.claims ? response : NextResponse.redirect(signIn);
}

export const config = { matcher: ["/account/:path*"] };
