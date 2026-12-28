"use client";

import { Command } from "cmdk";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { create } from "zustand";
import { useStore } from "@/lib/store";
import { ecgPath, VIEWS } from "@/lib/views";

const useOpen = create(() => ({ open: false }));
export const openSearch = () => useOpen.setState({ open: true });

const PAGES = [["/upload", "Upload", "Photo or CSV of a new ECG"], ["/library", "Library", "Saved ECGs and examples"], ["/practice", "Practice", "You against the model"], ["/accuracy", "Accuracy", "Test results, limits and credits"], ["/screening", "In a clinic", "What a threshold means for 1,000 people"]];

export function Search() {
  const open = useOpen((s) => s.open), router = useRouter();
  const library = useStore((s) => s.library), saved = useStore((s) => s.saved), ecg = useStore((s) => s.ecg);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); useOpen.setState((s) => ({ open: !s.open })); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const go = (href: string) => () => { useOpen.setState({ open: false }); router.push(href); };
  return (
    <Command.Dialog open={open} onOpenChange={(v) => useOpen.setState({ open: v })} label="Search pages and ECGs" className="palette" overlayClassName="palette-back">
      <Command.Input placeholder="Find a page or an ECG" />
      <Command.List>
        <Command.Empty>Nothing matches. Try “rhythm” or “infarction”.</Command.Empty>
        <Command.Group heading="Pages">{PAGES.map(([href, name, hint]) => <Command.Item key={href} value={`${name} ${hint}`} onSelect={go(href)}><span>{name}</span><small>{hint}</small></Command.Item>)}</Command.Group>
        <Command.Group heading={ecg ? ecg.title : "Reading an ECG"}>{VIEWS.map((v) => <Command.Item key={v.slug} value={`read ${v.name} ${v.hint}`} onSelect={go(ecgPath(ecg?.id ?? "photo", v.slug))}><span>{v.name}</span><small>{v.hint}</small></Command.Item>)}</Command.Group>
        {saved.length > 0 && <Command.Group heading="Your ECGs">{saved.map((s) => <Command.Item key={s.id} value={`saved ${s.title} ${s.id}`} onSelect={go(ecgPath(s.id))}><span>{s.title}</span></Command.Item>)}</Command.Group>}
        <Command.Group heading="Examples">{library.map((c) => <Command.Item key={c.id} value={`example ${c.title}`} onSelect={go(ecgPath(c.id))}><span>{c.title}</span></Command.Item>)}</Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}
