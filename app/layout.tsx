import type { Metadata } from "next";
import { DM_Sans, Hind_Siliguri, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import ConsentBanner from "./components/ConsentBanner";
import { ObservabilityBootstrap } from "./components/ObservabilityBootstrap";

const display = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["700", "800"], variable: "--font-display" });
const body = DM_Sans({ subsets: ["latin"], weight: ["400", "500", "700"], variable: "--font-body" });
const bangla = Hind_Siliguri({ subsets: ["bengali"], weight: ["400", "600"], variable: "--font-bangla" });

export const metadata: Metadata = {
  title: "Prep404 Pay • Secure checkout",
  description: "Upgrade your Prep404 plan with bKash, Nagad, Rocket or card.",
  icons: { icon: "/favicon.ico" },
  robots: { index: false, follow: false, nocache: true },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${bangla.variable}`}>
      <body className="min-h-screen antialiased"><ObservabilityBootstrap />{children}
        <ConsentBanner />
      </body>
    </html>
  );
}
