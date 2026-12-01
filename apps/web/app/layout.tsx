import type { Metadata } from "next";
import Link from "next/link";
import { isDemoReadOnly } from "../src/lib/auth";
import { Nav } from "./nav";
import "./globals.css";

export const metadata: Metadata = {
  title: "TokenLens",
  description: "Agent cost and waste auditor",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">TokenLens</Link>
          <Nav />
        </header>
        {isDemoReadOnly() && (
          <div className="demo-banner">
            Read-only demo. Agents named demo-* are synthetic (estimated usage); smolagents-support runs are a real benchmark. Settings and the
            proxy are disabled.{" "}
            <Link href="/about">What is TokenLens?</Link>
          </div>
        )}
        <main className="page">{children}</main>
      </body>
    </html>
  );
}
