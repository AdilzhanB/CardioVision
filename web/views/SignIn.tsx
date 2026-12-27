"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { safePath } from "@/lib/paths";
import { hasAccounts } from "@/lib/supabase/config";
import { supabase } from "@/lib/supabase/client";
import { useStore } from "@/lib/store";
import { Strip } from "@/components/Strip";

type Mode = "in" | "up" | "reset";
const TEXT: Record<Mode, { title: string; button: string; busy: string }> = {
  in: { title: "Sign in", button: "Sign in", busy: "Signing in" },
  up: { title: "Create an account", button: "Create account", busy: "Creating the account" },
  reset: { title: "Reset your password", button: "Send the link", busy: "Sending the link" },
};
const explain = (code: string | undefined, message: string) => ({
  invalid_credentials: "The email or password is wrong.", email_not_confirmed: "Open the link in the email we sent you first, then sign in.",
  weak_password: "Choose a longer or less common password.", over_email_send_rate_limit: "Too many emails were sent. Try again in an hour.", user_already_exists: "This email already has an account. Sign in instead.",
} as Record<string, string>)[code ?? ""] ?? message;

export function SignIn() {
  const query = useSearchParams(), next = safePath(query.get("next")), router = useRouter(), strip = useStore((s) => s.previews.normal);
  const [mode, setMode] = useState<Mode>("in"), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(query.has("expired") ? "That link has expired or was opened in another browser. Ask for a new one." : null), [sent, setSent] = useState<string | null>(null);
  const turn = (m: Mode) => { setMode(m); setError(null); };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget), email = String(form.get("email")).trim(), password = String(form.get("password") ?? "");
    setBusy(true); setError(null);
    const { auth } = await supabase(), back = (path: string) => `${location.origin}/auth/confirm?next=${encodeURIComponent(path)}`;
    try {
      if (mode === "in") { const { error } = await auth.signInWithPassword({ email, password }); if (error) throw error; router.replace(next); router.refresh(); }
      else if (mode === "up") {
        const { data, error } = await auth.signUp({ email, password, options: { emailRedirectTo: back(next) } });
        if (error) throw error;
        if (data.session) router.replace(next); else setSent(email);
      } else { const { error } = await auth.resetPasswordForEmail(email, { redirectTo: back("/account?password=new") }); if (error) throw error; setSent(email); }
    } catch (x) { const { code, message } = x as { code?: string; message: string }; setError(explain(code, message)); }
    finally { setBusy(false); }
  };

  return (
    <div className="gate">
      <Strip values={strip} className="gate-strip" colour="#c2183c" />
      <div className="wrap gate-in">
        {!hasAccounts ? <><h1>Accounts are not connected</h1><p className="lede">This copy of the site runs without a database. Everything still works, and saved ECGs stay in this browser.</p><div><Link className="button primary" href="/library">Go to the library</Link></div></>
          : sent ? <><h1>Check your email</h1><p className="lede">If {sent} can be used, a link is on its way. Open it in this browser.</p><div><button className="button" onClick={() => { setSent(null); turn("in"); }}>Back to sign in</button></div></>
          : <>
            <h1>{TEXT[mode].title}</h1>
            <form className="gate-form" onSubmit={submit}>
              <label>Email<input name="email" type="email" autoComplete="email" required /></label>
              {mode !== "reset" && <label>Password<input name="password" type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={mode === "up" ? 8 : undefined} required />{mode === "up" && <small>At least 8 characters</small>}</label>}
              {error && <p className="error" role="alert">{error}</p>}
              <button className="button primary" disabled={busy}>{busy ? TEXT[mode].busy : TEXT[mode].button}</button>
            </form>
            <p className="gate-links">
              {mode !== "in" && <button className="link" onClick={() => turn("in")}>I have an account</button>}
              {mode !== "up" && <button className="link" onClick={() => turn("up")}>Create an account</button>}
              {mode === "in" && <button className="link" onClick={() => turn("reset")}>I forgot my password</button>}
            </p>
            <p className="status">An account keeps your ECGs and practice answers across devices. You can read ECGs without one.</p>
          </>}
      </div>
    </div>
  );
}
