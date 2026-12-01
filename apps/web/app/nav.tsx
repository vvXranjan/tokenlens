"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const GROUPS: { label: string; links: { href: string; text: string }[] }[] = [
  {
    label: "Monitor",
    links: [
      { href: "/", text: "Overview" },
      { href: "/incidents", text: "Incidents" },
      { href: "/approvals", text: "Approvals" },
      { href: "/guardrails", text: "Guardrails" },
    ],
  },
  {
    label: "Labs",
    links: [
      { href: "/agent-bench", text: "Agent bench" },
      { href: "/cache-lab", text: "Cache lab" },
      { href: "/rag", text: "RAG" },
      { href: "/inference-lab", text: "Inference lab" },
    ],
  },
  {
    label: "Project",
    links: [{ href: "/about", text: "About" }],
  },
];

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/" || pathname.startsWith("/runs/");
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Nav() {
  const pathname = usePathname() ?? "/";
  return (
    <nav className="nav" aria-label="Main">
      {GROUPS.map((g) => (
        <div className="nav-group" key={g.label}>
          <span className="nav-label">{g.label}</span>
          {g.links.map((l) => (
            <Link key={l.href} href={l.href} className={isActive(pathname, l.href) ? "active" : undefined} aria-current={isActive(pathname, l.href) ? "page" : undefined}>
              {l.text}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}
