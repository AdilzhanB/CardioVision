import { ViewTransition } from "react";

/** Pages fade into each other. A strip picked in the Library grows into place, see Library.tsx. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <ViewTransition enter="page-in" exit="page-out" default="none">{children}</ViewTransition>;
}
