import type { Metadata, Viewport } from "next";
import "./globals.css";
import Navbar from "@/components/Navbar";

export const metadata: Metadata = {
  title: "MootCourt AI — practise courtroom advocacy",
  description:
    "Argue Pakistani criminal cases against an AI prosecutor and judge. Every argument is checked against the actual law.",
  manifest: "/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#152238",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Navbar />
        <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-6">{children}</main>
      </body>
    </html>
  );
}
