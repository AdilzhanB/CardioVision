import { create } from "zustand";
import { supabase } from "./supabase/client";
import { hasAccounts } from "./supabase/config";

/** email is null when signed out. ready turns true once that is known. */
export const useSession = create<{ ready: boolean; email: string | null; user: string | null }>(() => ({ ready: !hasAccounts, email: null, user: null }));

let watching: Promise<void> | null = null;
/** Follows sign-in and sign-out. Resolves once the first answer is known. */
export const watchSession = () => (watching ??= !hasAccounts ? Promise.resolve() : supabase().then((client) => new Promise<void>((done) => {
  client.auth.onAuthStateChange((_, session) => {
    useSession.setState({ ready: true, email: session?.user.email ?? null, user: session?.user.id ?? null });
    done();
  });
})));
