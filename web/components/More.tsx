"use client";

import { PlusIcon } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";

/** Detail that waits until it is asked for. Closed content is not drawn, so charts and 3D scenes cost nothing. */
export function More({ title, id, start = false, children }: { title: string; id?: string; start?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <details className="more" id={id} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{title}<PlusIcon size={20} aria-hidden /></summary>
      {open && <div className="more-body">{children}</div>}
    </details>
  );
}
