import Link from "next/link";

export default function NotFound() {
  return <div className="wrap view solo"><h1>No signal here</h1><p className="lede">This address does not match a page.</p><div><Link className="button primary" href="/">Go to the start</Link></div></div>;
}
