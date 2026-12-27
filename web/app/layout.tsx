import type { Metadata, Viewport } from "next";
import { Golos_Text, Sofia_Sans_Extra_Condensed } from "next/font/google";
import { Site } from "@/components/Site";
import "./globals.css";

const golos = Golos_Text({ subsets: ["latin", "cyrillic"], variable: "--font-golos" });
const sofia = Sofia_Sans_Extra_Condensed({ subsets: ["latin", "cyrillic"], variable: "--font-sofia" });

export const metadata: Metadata = {
  title: { default: "CardioVision", template: "%s | CardioVision" },
  description: "Turn a photo of a paper ECG into a signal you can measure, score and question.",
};
export const viewport: Viewport = { themeColor: "#fdf1f2", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${golos.variable} ${sofia.variable}`}>
      <body><Site>{children}</Site></body>
    </html>
  );
}
