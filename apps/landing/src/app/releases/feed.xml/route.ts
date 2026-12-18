// RSS of the releases, for feed readers and anyone who wants to know when a version comes out
import { site } from "@/config/site";
import { listReleases } from "@/features/releases/source";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function GET() {
  const releases = await listReleases();
  const items = releases.map((r) => {
    const url = `${site.url}/releases/${r.version}`;
    return `<item><title>${esc(`${r.title} (${r.tag})`)}</title><link>${url}</link><guid isPermaLink="true">${url}</guid><pubDate>${new Date(`${r.date}T12:00:00Z`).toUTCString()}</pubDate><description>${esc(r.description)}</description></item>`;
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${site.name} releases</title><link>${site.url}/releases</link><atom:link href="${site.url}/releases/feed.xml" rel="self" type="application/rss+xml"/><description>${esc(`New versions of ${site.name}.`)}</description><language>en</language>${items.join("")}</channel></rss>`;
  return new Response(xml, { headers: { "Content-Type": "application/rss+xml; charset=utf-8" } });
}
