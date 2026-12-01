import type { Metadata } from "next";
import Link from "next/link";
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
          <nav>
            <Link href="/">Overview</Link>
            <Link href="/incidents">Incidents</Link>
            <Link href="/approvals">Approvals</Link>
            <Link href="/guardrails">Guardrails</Link>
            <Link href="/cache-lab">Cache lab</Link>
            <Link href="/rag">RAG</Link>
            <Link href="/inference-lab">Inference lab</Link>
          </nav>
        </header>
        <main className="page">{children}</main>
      </body>
    </html>
  );
}
