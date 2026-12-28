import type { Metadata } from "next";
import { Suspense } from "react";
import { SignIn } from "@/views/SignIn";

export const metadata: Metadata = { title: "Reset your password" };
export default function Page() { return <Suspense><SignIn mode="reset" /></Suspense>; }
