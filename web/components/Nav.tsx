"use client";

import { ListIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/lib/session";
import { useStore } from "@/lib/store";
import { hasAccounts } from "@/lib/supabase/config";
import { ecgPath } from "@/lib/views";
import { openSearch } from "./Search";

export function useLinks() {
  const id = useStore((s) => s.ecg?.id ?? "photo");
  return [
    { href: "/library", root: "/library", name: "Library" }, { href: ecgPath(id), root: "/ecg", name: "Read" }, { href: "/practice", root: "/practice", name: "Practice" },
    { href: "/screening", root: "/screening", name: "Screening" }, { href: "/accuracy", root: "/accuracy", name: "Accuracy" },
  ];
}

function Account() {
  const { ready, email } = useSession();
  if (!hasAccounts) return null;
  if (!ready) return <span className="account-space" />;
  return email ? <Link className="avatar" href="/account" aria-label={`Account, ${email}`}>{email[0].toUpperCase()}</Link> : <Link className="button small" href="/sign-in">Sign in</Link>;
}

export function Nav() {
  const path = usePathname(), links = useLinks(), [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    document.body.style.overflow = "hidden"; window.addEventListener("keydown", close);
    return () => { document.body.style.overflow = ""; window.removeEventListener("keydown", close); };
  }, [menu]);
  return (
    <header className="nav"><div className="wrap nav-in">
      <a className="skip" href="#main">Skip to the page</a>
      <Link href="/" className="brand" onClick={() => setMenu(false)}>CardioVision</Link>
      <nav className="nav-links" aria-label="Main">
        {links.map((l) => {
          const on = path.startsWith(l.root);
          return (
            <Link key={l.root} href={l.href} aria-current={on ? "page" : undefined}>{l.name}
              {on && <motion.svg layoutId="nav-beat" className="nav-beat" viewBox="0 0 60 14" preserveAspectRatio="none" aria-hidden transition={{ type: "spring", stiffness: 380, damping: 34 }}><path d="M0 10H18Q21 6 24 10H27L29 12L32 1L35 13L37 10H42Q46 5 50 10H60" vectorEffect="non-scaling-stroke" /></motion.svg>}
            </Link>
          );
        })}
      </nav>
      <div className="nav-end">
        <button className="icon" onClick={openSearch} aria-label="Search, Control K"><MagnifyingGlassIcon size={20} /></button>
        <Account />
        <button className="icon menu-button" aria-expanded={menu} aria-label={menu ? "Close the menu" : "Open the menu"} onClick={() => setMenu(!menu)}>{menu ? <XIcon size={24} /> : <ListIcon size={24} />}</button>
      </div>
      <AnimatePresence>
        {menu && (
          <motion.nav className="menu" aria-label="Menu" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
            {links.map((l) => <Link key={l.root} href={l.href} aria-current={path.startsWith(l.root) ? "page" : undefined} onClick={() => setMenu(false)}>{l.name}</Link>)}
          </motion.nav>
        )}
      </AnimatePresence>
    </div></header>
  );
}

export function Footer() {
  const links = useLinks();
  return (
    <footer className="footer">
      <div className="wrap footer-in">
        <p className="footer-word">Research prototype. Not for diagnosis.</p>
        <nav aria-label="Footer">{links.map((l) => <Link key={l.root} href={l.href}>{l.name}</Link>)}</nav>
        <p>Baidalin Adilzhan and Kurmangali Nurasyl, NIS Almaty. ECGs from PTB-XL and heart from the Human Reference Atlas, both CC BY 4.0. <Link href="/accuracy#credits">All credits</Link></p>
      </div>
    </footer>
  );
}
