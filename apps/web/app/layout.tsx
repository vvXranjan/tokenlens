import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TokenLens",
  description: "Agent cost and waste auditor",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
