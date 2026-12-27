import type { Metadata } from "next";
import { EcgView } from "@/views/EcgView";

export const metadata: Metadata = { title: "Overview" };
export default function Page() { return <EcgView slug="" />; }
