import type { Metadata } from "next";
import { hasAccounts } from "@/lib/supabase/config";
import { Library } from "@/views/Library";

export const metadata: Metadata = { title: "Library" };
/** With a key the photo goes to the paid GPU service, which needs an account. Without one it goes to this computer. */
export default function Page() { const hosted = Boolean(process.env.DIGITIZER_KEY); return <Library hosted={hosted} members={hosted && hasAccounts} />; }
