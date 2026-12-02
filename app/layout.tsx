import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import "./globals.css";

const display = Archivo({ subsets: ["latin", "vietnamese"], variable: "--font-display", display: "swap" });

export const metadata: Metadata = {
  title: "Startup QR Scanner",
  description: "Personal App helper for scanning official QR codes.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Startup QR Scanner",
    statusBarStyle: "black-translucent"
  }
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#d7263d" },
    { media: "(prefers-color-scheme: dark)", color: "#c81f35" }
  ]
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={display.variable}>
      <body className="font-display">{children}</body>
    </html>
  );
}
