import type { Metadata } from "next";
import { Suspense } from "react";
import { SignIn } from "@/views/SignIn";

export const metadata: Metadata = { title: "Create an account" };
export default function Page() { return <Suspense><SignIn mode="up" /></Suspense>; }
