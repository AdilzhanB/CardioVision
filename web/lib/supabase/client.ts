import type { SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "./config";

let client: Promise<SupabaseClient> | null = null;

/** The browser client, loaded only when somebody needs an account. */
export const supabase = () => (client ??= import("@supabase/ssr").then((m) => m.createBrowserClient(SUPABASE_URL, SUPABASE_KEY)));
