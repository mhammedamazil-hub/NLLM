import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Marginalia — research workspace",
  description:
    "A private, browser-only research notebook: import sources, chat with your own AI provider, and build study artifacts. Your data stays in your browser.",
  applicationName: "Marginalia",
};

export const viewport: Viewport = {
  themeColor: "#0b0d14",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="h-full">
      <body className="no-webgl-bg h-full antialiased">{children}</body>
    </html>
  );
}
