import Link from "next/link";
import type { ReactNode } from "react";

/** Last substantive edit of the draft legal pages. */
export const LEGAL_DRAFT_DATE = "23 December 2026";

const PAGES = [
  { href: "/legal/terms", label: "Terms of use" },
  { href: "/legal/privacy-policy", label: "Privacy policy" },
  { href: "/legal/risk-disclosure", label: "Risk disclosure" },
];

/**
 * Shared frame for the draft legal pages. Every page carries the same DRAFT
 * notice: these texts are working drafts for the owner's lawyer, not
 * reviewed legal documents.
 */
export function LegalPage({
  title,
  current,
  children,
}: {
  title: string;
  current: string;
  children: ReactNode;
}) {
  return (
    <main id="main" className="wrap">
      <article className="docs legal-page">
        <p className="legal-draft" role="note">
          <strong>Draft for legal review.</strong> This text has not been
          reviewed by a lawyer and is not final. It describes the Sepolia
          testnet preview as built on {LEGAL_DRAFT_DATE}.
        </p>
        <h1>{title}</h1>
        {children}
        <nav aria-label="Legal pages" className="legal-nav">
          {PAGES.map((page) => (
            <Link
              key={page.href}
              href={page.href}
              aria-current={page.href === current ? "page" : undefined}
            >
              {page.label}
            </Link>
          ))}
        </nav>
      </article>
    </main>
  );
}
