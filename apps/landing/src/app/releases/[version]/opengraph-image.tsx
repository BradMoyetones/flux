import { notFound } from "next/navigation";
import { longDate } from "@/features/docs/dates";
import { getReleaseMeta, listVersions } from "@/features/releases/source";
import { ogAlt, ogImage, ogSize, ogType } from "@/features/seo/og";

export const alt = ogAlt;
export const size = ogSize;
export const contentType = ogType;

export async function generateStaticParams() {
  return (await listVersions()).map((version) => ({ version }));
}

export default async function Image({ params }: { params: Promise<{ version: string }> }) {
  const { version } = await params;
  if (!(await listVersions()).includes(version)) notFound();
  const meta = await getReleaseMeta(version);
  return ogImage(meta.title, `${meta.tag} · ${longDate(meta.date)}`);
}
