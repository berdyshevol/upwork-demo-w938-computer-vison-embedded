import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FadeGuard — Vision Haircut Region Tracker",
  description:
    "Browser demo of the FadeGuard computer-vision pipeline: head-anchored hairline boundary tracking, ON/OFF clipper-region classification, and the simulated Arduino serial signal.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
