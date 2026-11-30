import type { Metadata } from "next";
import { Unbounded, Manrope, JetBrains_Mono, Noto_Sans_Sinhala } from "next/font/google";
import "./globals.css";

const unbounded = Unbounded({ subsets: ["latin"], weight: ["500", "700"], variable: "--font-unbounded" });
const body = Manrope({ subsets: ["latin"], variable: "--font-body" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-jet" });
const sinhala = Noto_Sans_Sinhala({ subsets: ["sinhala"], weight: ["400", "600", "700"], variable: "--font-sinhala-raw" });

export const metadata: Metadata = {
  title: "NightWave Studio",
  description: "Private control room for the NightWave music channel",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${unbounded.variable} ${body.variable} ${mono.variable} ${sinhala.variable}`}>
      <body className="min-h-dvh">
        <div className="sky" aria-hidden><div className="stars" /><div className="grain" /></div>
        {children}
      </body>
    </html>
  );
}
