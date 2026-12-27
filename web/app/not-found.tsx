import Link from "next/link";

export default function NotFound() {
  return <div className="wrap view solo"><h1>No signal here</h1><p className="lede">This address does not match a page.</p><div><Link className="button primary" href="/library">Go to the library</Link></div></div>;
}
