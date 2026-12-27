import type { Metadata, Viewport } from "next";
import { Golos_Text } from "next/font/google";
import "./globals.css";

const golos = Golos_Text({ subsets: ["latin", "cyrillic"], variable: "--font-golos" });

export const metadata: Metadata = {
  title: "CardioVision",
  description: "Turn a photo of a paper ECG into a signal you can measure, score and question.",
};
export const viewport: Viewport = { themeColor: "#f7e4e6", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={golos.variable}>
      <body>{children}</body>
    </html>
  );
}
