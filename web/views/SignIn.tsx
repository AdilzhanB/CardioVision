"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useGate } from "@/components/Gate";
import { calm } from "@/components/Site";
import { safePath } from "@/lib/paths";
import { gainFor, MIN_PASSWORD } from "@/lib/recorder";
import { hasAccounts } from "@/lib/supabase/config";
import { supabase } from "@/lib/supabase/client";

type Mode = "in" | "up" | "reset";
const TEXT: Record<Mode, { title: string; lede: string; button: string; busy: string }> = {
  in: { title: "Sign in", lede: "Open the ECGs you saved, on any device.", button: "Sign in", busy: "Signing in" },
  up: { title: "Create your account", lede: "It keeps your ECGs and practice answers, and lets you trace photos.", button: "Create account", busy: "Creating the account" },
  reset: { title: "Reset your password", lede: "We will email you a link to choose a new one.", button: "Send the link", busy: "Sending the link" },
};
const explain = (code: string | undefined, message: string) => ({
  invalid_credentials: "The email or password is wrong.", email_not_confirmed: "Open the link in the email we sent you first, then sign in.",
  weak_password: "Choose a longer or less common password.", over_email_send_rate_limit: "Too many emails were sent. Try again in an hour.", user_already_exists: "This email already has an account. Sign in instead.",
} as Record<string, string>)[code ?? ""] ?? message;
const attach = (field: HTMLElement | null) => useGate.setState({ field });

export function SignIn({ mode }: { mode: Mode }) {
  const query = useSearchParams(), asked = query.get("next"), next = safePath(asked), router = useRouter(), recorder = useGate((s) => s.recorder), first = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(mode === "in" && query.has("expired") ? "That link has expired or was opened in another browser. Ask for a new one." : null);
  const [sent, setSent] = useState<string | null>(null), [length, setLength] = useState(0), [shown, setShown] = useState(false);
  const to = (path: string) => (asked ? `${path}?next=${encodeURIComponent(next)}` : path);

  useEffect(() => {
    attach(first.current);
    // A phone would open its keyboard over the page, so only a computer starts in the field.
    if (window.matchMedia("(hover: hover)").matches) first.current?.focus({ preventScroll: true });
    return () => { attach(null); };
  }, [sent]);

  const focus = (name: string) => (e: { currentTarget: HTMLElement }) => { attach(e.currentTarget); recorder.mark(name); };
  const type = () => recorder.key();

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget), email = String(form.get("email")).trim(), password = String(form.get("password") ?? "");
    const enter = () => {
      recorder.mark("Signed in"); useGate.setState({ done: true });
      setTimeout(() => { router.replace(next); router.refresh(); }, calm() ? 0 : 1100);
    };
    router.prefetch(next); setBusy(true); setError(null); recorder.plug(); recorder.update({ busy: true, gain: 1 });
    try {
      const { auth } = await supabase(), back = (path: string) => `${location.origin}/auth/confirm?next=${encodeURIComponent(path)}`;
      if (mode === "in") { const { error } = await auth.signInWithPassword({ email, password }); if (error) throw error; enter(); }
      else if (mode === "up") {
        const { data, error } = await auth.signUp({ email, password, options: { emailRedirectTo: back(next) } });
        if (error) throw error;
        if (data.session) enter(); else { recorder.mark("Email sent"); setSent(email); }
      } else { const { error } = await auth.resetPasswordForEmail(email, { redirectTo: back("/account?password=new") }); if (error) throw error; recorder.mark("Email sent"); setSent(email); }
    } catch (x) {
      const { code, message } = x as { code?: string; message: string };
      setError(explain(code, message)); setBusy(false); recorder.unplug(); recorder.mark("Wire came loose", true);
    } finally { recorder.update({ busy: false }); }
  };

  if (!hasAccounts) return <div className="gate-form"><h1>Accounts are not connected</h1><p className="lede">This copy of the site runs without a database. Everything still works, and saved ECGs stay in this browser.</p><Link className="button primary" href="/library">Go to the library</Link></div>;
  if (sent) return <div className="gate-form"><h1>Check your email</h1><p className="lede">If {sent} can be used, a link is on its way. Open it in this browser.</p><Link className="button" href={to("/sign-in")}>Back to sign in</Link></div>;
  return (
    <motion.div className="gate-form" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.25 }}>
      <div className="gate-title"><h1>{TEXT[mode].title}</h1><p className="lede">{TEXT[mode].lede}</p></div>
      <form onSubmit={submit}>
        <label>Email<input ref={first} name="email" type="email" autoComplete="email" required onFocus={focus("Email")} onChange={type} /></label>
        {mode !== "reset" && (
          <div className="gate-password">
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type={shown ? "text" : "password"} autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={mode === "up" ? MIN_PASSWORD : undefined} aria-describedby={mode === "up" ? "password-rule" : undefined} required
              onFocus={(e) => { focus("Password")(e); if (mode === "up") recorder.update({ gain: gainFor(length) }); }} onBlur={() => recorder.update({ gain: 1 })}
              onChange={(e) => { const n = e.target.value.length; setLength(n); if (mode === "up") recorder.update({ gain: gainFor(n) }); type(); }} />
            <button type="button" className="link" aria-pressed={shown} aria-label={shown ? "Hide the password" : "Show the password"} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
            {mode === "up" && <small id="password-rule">{length >= MIN_PASSWORD ? "Long enough. The beats are at full height." : `At least ${MIN_PASSWORD} characters. The beats grow until it is long enough.`}</small>}
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="button primary" disabled={busy}>{busy ? TEXT[mode].busy : TEXT[mode].button}</button>
      </form>
      <div className="gate-links">
        {mode === "in" && <Link className="link" href="/reset-password">I forgot my password</Link>}
        {mode === "in" ? <p>New here? <Link className="link" href={to("/sign-up")}>Create an account</Link></p> : <p>Have an account? <Link className="link" href={to("/sign-in")}>Sign in</Link></p>}
        <p className="status">You can read ECGs <Link className="link" href="/library">without an account</Link>.</p>
      </div>
    </motion.div>
  );
}
