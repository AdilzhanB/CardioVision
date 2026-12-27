import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { VIEWS } from "@/lib/views";
import { EcgView } from "@/views/EcgView";

type Props = { params: Promise<{ view: string }> };
const find = async ({ params }: Props) => { const { view } = await params; return VIEWS.find((v) => v.slug && v.slug === view); };

export async function generateMetadata(props: Props): Promise<Metadata> { return { title: (await find(props))?.name ?? "Page not found" }; }
export default async function Page(props: Props) {
  const view = await find(props);
  if (!view) notFound();
  return <EcgView slug={view.slug} />;
}
