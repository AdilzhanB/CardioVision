import type { Metadata } from "next";
import { hasAccounts } from "@/lib/supabase/config";
import { Upload } from "@/views/Upload";

export const metadata: Metadata = { title: "Upload" };
/** With a key the photo goes to the paid GPU service, which needs an account. Without one it goes to this computer. */
export default function Page() { const hosted = Boolean(process.env.DIGITIZER_KEY); return <Upload hosted={hosted} members={hosted && hasAccounts} />; }
