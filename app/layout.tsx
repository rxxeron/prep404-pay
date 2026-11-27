import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Prep404 Pay • bKash & Nagad Checkout",
  description: "Standalone web checkout portal for Prep404 subscription passes via bKash and Nagad.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#0B0F19] text-[#F9FAFB] antialiased">
        {children}
      </body>
    </html>
  );
}
