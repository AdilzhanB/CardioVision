import type { Metadata } from "next";
import { Screening } from "@/views/Screening";

export const metadata: Metadata = { title: "Screening" };
export default function Page() { return <Screening />; }
