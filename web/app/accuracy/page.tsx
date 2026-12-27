import type { Metadata } from "next";
import { Accuracy } from "@/views/Accuracy";

export const metadata: Metadata = { title: "Accuracy" };
export default function Page() { return <Accuracy />; }
