"use client";

import { ListIcon, MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useSession } from "@/lib/session";
import { hasAccounts } from "@/lib/supabase/config";
import { openSearch } from "./Search";

/** One entry per job: read a new ECG, open an old one, train yourself, check the model. */
const LINKS = [
  { href: "/upload", roots: ["/upload"], name: "Upload" }, { href: "/library", roots: ["/library", "/ecg"], name: "Library" },
  { href: "/practice", roots: ["/practice"], name: "Practice" }, { href: "/accuracy", roots: ["/accuracy", "/screening"], name: "Accuracy" },
];
const isOn = (path: string, link: (typeof LINKS)[number]) => link.roots.some((r) => path.startsWith(r));

function Account() {
  const { ready, email } = useSession();
  if (!hasAccounts) return null;
  if (!ready) return <span className="account-space" />;
  return email ? <Link className="avatar" href="/account" aria-label={`Account, ${email}`}>{email[0].toUpperCase()}</Link> : <Link className="button small" href="/sign-in">Sign in</Link>;
}

export function Nav() {
  const path = usePathname(), [menu, setMenu] = useState(false), island = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") setMenu(false); };
    const outside = (e: PointerEvent) => { if (!island.current?.contains(e.target as Node)) setMenu(false); };
    window.addEventListener("keydown", close); window.addEventListener("pointerdown", outside);
    return () => { window.removeEventListener("keydown", close); window.removeEventListener("pointerdown", outside); };
  }, [menu]);
  return (
    <header className="nav"><a className="skip" href="#main">Skip to the page</a><div className="island" ref={island}>
      <Link href="/" className="brand" onClick={() => setMenu(false)}>CardioVision</Link>
      <nav className="nav-links" aria-label="Main">
        {LINKS.map((l) => {
          const on = isOn(path, l);
          return (
            <Link key={l.href} href={l.href} aria-current={on ? "page" : undefined}>{l.name}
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
          <motion.nav className="menu" aria-label="Menu" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.16 }}>
            {LINKS.map((l) => <Link key={l.href} href={l.href} aria-current={isOn(path, l) ? "page" : undefined} onClick={() => setMenu(false)}>{l.name}</Link>)}
          </motion.nav>
        )}
      </AnimatePresence>
    </div></header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer-in">
        <p className="footer-word">Research prototype. Not for diagnosis.</p>
        <nav aria-label="Footer">{LINKS.map((l) => <Link key={l.href} href={l.href}>{l.name}</Link>)}</nav>
        <p>© 2026 CardioVision. <Link href="/accuracy#credits">Data and model credits</Link></p>
      </div>
    </footer>
  );
}
