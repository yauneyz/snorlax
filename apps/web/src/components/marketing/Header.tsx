import Link from "next/link";
import { BrandLink } from "@/components/brand/BrandLink";
import { DevBadge } from "@/components/DevBadge";
import { AccountEntryLink } from "@/components/marketing/AccountEntryLink";

export function Header() {
  return (
    <header className="site-header">
      <div className="brand-row">
        <BrandLink href="/" />
        <DevBadge />
      </div>
      <nav className="site-nav">
        <Link href="/physical-website-blocker">How it works</Link>
        <Link href="/pricing">Pricing</Link>
        <AccountEntryLink />
        <Link href="/download" className="site-nav__cta">
          Get Talysman free
        </Link>
      </nav>
    </header>
  );
}
