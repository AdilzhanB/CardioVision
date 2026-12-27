export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
/** Without these the site still works. ECGs then stay in the browser and there are no accounts. */
export const hasAccounts = Boolean(SUPABASE_URL && SUPABASE_KEY);
