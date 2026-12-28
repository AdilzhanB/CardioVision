import Link from "next/link";

/** The two pages about the model itself. */
export function ModelTabs({ on }: { on: "results" | "clinic" }) {
  return (
    <nav className="segmented" aria-label="About the model">
      <Link href="/accuracy" aria-current={on === "results" ? "page" : undefined}>Test results</Link>
      <Link href="/screening" aria-current={on === "clinic" ? "page" : undefined}>In a clinic</Link>
    </nav>
  );
}
