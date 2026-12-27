"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { deleteAccount, moveToAccount } from "@/lib/saved";
import { useSession } from "@/lib/session";
import { refreshSaved, useStore } from "@/lib/store";
import { supabase } from "@/lib/supabase/client";

function Page() {
  const { email } = useSession(), saved = useStore((s) => s.saved), router = useRouter(), fresh = useSearchParams().has("password");
  const [busy, setBusy] = useState<string | null>(null), [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null), [typed, setTyped] = useState("");
  const own = saved.filter((s) => s.place === "account").length, local = saved.length - own;
  const run = async (name: string, act: () => Promise<string | null>) => {
    setBusy(name); setSaid(null);
    try { const text = await act(); if (text) setSaid({ bad: false, text }); } catch (e) { setSaid({ bad: true, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(null);
  };
  const change = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, password = String(new FormData(form).get("password"));
    void run("password", async () => { const { error } = await (await supabase()).auth.updateUser({ password }); if (error) throw error; form.reset(); return "Password changed."; });
  };
  if (!email) return <div className="wrap view solo reader-wait" role="status"><p>Opening your account</p><progress /></div>;
  return (
    <div className="wrap view solo">
      <div className="head side"><h1>Your account</h1><button className="button" disabled={!!busy} onClick={() => void run("out", async () => { await (await supabase()).auth.signOut({ scope: "local" }); router.replace("/"); return null; })}>Sign out</button></div>
      <p className="lede">{email}</p>
      {said && <p className={said.bad ? "error" : "notice good"} role="status">{said.text}</p>}
      <section className="block split">
        <h2 className="big">Saved ECGs</h2>
        <div className="stack"><p className="lede">{own === 1 ? "1 ECG is" : `${own} ECGs are`} in your account. Only you can open {own === 1 ? "it" : "them"}.</p>
          {local > 0 && <><p>{local === 1 ? "1 more is" : `${local} more are`} only in this browser.</p><div><button className="button primary" disabled={!!busy} onClick={() => void run("move", async () => { try { await moveToAccount(); } finally { await refreshSaved(); } return "Everything is in your account now."; })}>{busy === "move" ? "Moving" : "Move to my account"}</button></div></>}
          <Link className="link" href="/library">Open the library</Link></div>
      </section>
      <section className="block split">
        <h2 className="big">{fresh ? "Choose a new password" : "Password"}</h2>
        <form className="gate-form" onSubmit={change}><label>New password<input name="password" type="password" autoComplete="new-password" minLength={8} required autoFocus={fresh} /><small>At least 8 characters</small></label><button className="button" disabled={!!busy}>Change password</button></form>
      </section>
      <section className="block split">
        <h2 className="big">Delete account</h2>
        <form className="gate-form" onSubmit={(e) => { e.preventDefault(); void run("delete", async () => { await deleteAccount(); router.replace("/"); return null; }); }}>
          <p>This erases your account, its ECGs, photos and practice answers. It cannot be undone.</p>
          <label>Type your email to confirm<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
          <button className="button danger" disabled={typed.trim().toLowerCase() !== email.toLowerCase() || !!busy}>{busy === "delete" ? "Deleting" : "Delete my account"}</button>
        </form>
      </section>
    </div>
  );
}

export const Account = () => <Suspense><Page /></Suspense>;
