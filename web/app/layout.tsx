import type { Metadata, Viewport } from "next";
import { Onest } from "next/font/google";
import { Site } from "@/components/Site";
import "./globals.css";

const onest = Onest({ subsets: ["latin", "cyrillic"], variable: "--font-onest" });

export const metadata: Metadata = {
  title: { default: "CardioVision", template: "%s | CardioVision" },
  description: "Turn a photo of a paper ECG into a signal you can measure, score and question.",
};
export const viewport: Viewport = { themeColor: "#ffffff", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={onest.variable}>
      <body><Site>{children}</Site></body>
    </html>
  );
}
