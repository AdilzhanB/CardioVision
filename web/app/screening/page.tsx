import type { Metadata } from "next";
import { Screening } from "@/views/Screening";

export const metadata: Metadata = { title: "In a clinic" };
export default function Page() { return <Screening />; }
