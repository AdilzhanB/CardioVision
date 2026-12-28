import { Gate } from "@/components/Gate";

/** Shared by the account pages, so the recorder keeps running while the form changes. */
export default function Layout({ children }: { children: React.ReactNode }) { return <Gate>{children}</Gate>; }
