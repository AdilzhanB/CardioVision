import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safePath } from "@/lib/paths";
import { hasAccounts } from "@/lib/supabase/config";
import { serverClient } from "@/lib/supabase/server";

/** Where the links in account emails land. Turns the one-time code into a session. */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl, next = safePath(searchParams.get("next"));
  const code = searchParams.get("code"), token = searchParams.get("token_hash"), type = searchParams.get("type") as EmailOtpType | null;
  if (hasAccounts && (code || (token && type))) {
    const { auth } = await serverClient();
    const { error } = code ? await auth.exchangeCodeForSession(code) : await auth.verifyOtp({ token_hash: token!, type: type! });
    if (!error) return NextResponse.redirect(new URL(next, request.url));
  }
  return NextResponse.redirect(new URL("/sign-in?expired=1", request.url));
}
