// SEO: Next Metadata and JSON-LD. Pure: the pages use it and the tests check it.
import type { Metadata } from "next";
import { site } from "../../config/site.ts";

export const abs = (path: string) => (path === "/" ? site.url : site.url + path);
const WEBSITE = { "@id": `${site.url}/#website` };
const AUTHOR = { "@id": `${site.url}/#author` };
const APP = { "@id": `${site.url}/#app` };

/**
 * Metadata of one page. Next replaces `openGraph` whole when inheriting: that is why it is complete here and not in the
 * layout. The image comes from each route's opengraph-image.tsx. `published`: the page is an article (a release).
 */
export function pageMetadata({ path, title, description = site.description, absoluteTitle, published }: { path: string; title: string; description?: string; absoluteTitle?: boolean; published?: string }): Metadata {
  const og = { url: abs(path), title, description, siteName: site.name, locale: "en_US" };
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: abs(path), types: { "application/rss+xml": [{ url: "/releases/feed.xml", title: `${site.name} releases` }] } },
    openGraph: published ? { ...og, type: "article", publishedTime: published, authors: [site.author.url] } : { ...og, type: "website" },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** The home page: the site, the app and who makes it. `latest`: the newest version ("3.0.0") */
export function siteJsonLd(latest: { version: string; date: string }) {
  return {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", ...WEBSITE, url: abs("/"), name: site.name, description: site.description, inLanguage: "en", publisher: AUTHOR },
      { "@type": "Person", ...AUTHOR, name: site.author.name, url: site.author.url },
      {
        "@type": "SoftwareApplication",
        ...APP,
        name: site.name,
        description: site.description,
        url: abs("/"),
        image: abs("/opengraph-image"),
        applicationCategory: "BusinessApplication",
        applicationSubCategory: "Workflow automation",
        operatingSystem: "Windows, macOS, Linux",
        softwareVersion: latest.version,
        datePublished: latest.date,
        downloadUrl: abs("/download"),
        installUrl: abs("/download"),
        releaseNotes: abs(`/releases/${latest.version}`),
        license: `https://spdx.org/licenses/${site.license}-only.html`,
        isAccessibleForFree: true,
        offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
        author: AUTHOR,
        codeRepository: site.github,
      },
    ],
  };
}

type Crumb = { path: string; title: string };

/** An inner page, with its breadcrumbs back to the home page. `parent`: the section in between, if any */
export function pageJsonLd({ type = "WebPage", path, title, description, parent, published }: { type?: "WebPage" | "CollectionPage" | "TechArticle"; path: string; title: string; description: string; parent?: Crumb; published?: string }) {
  const crumbs = [{ path: "/", title: site.name }, ...(parent ? [parent] : []), { path, title }];
  const page = { "@id": `${abs(path)}#webpage`, url: abs(path), name: title, description, inLanguage: "en", isPartOf: WEBSITE };
  return {
    "@context": "https://schema.org",
    "@graph": [
      type === "TechArticle"
        ? { "@type": "TechArticle", ...page, headline: title, datePublished: published, author: AUTHOR, publisher: AUTHOR, about: APP }
        : { "@type": type, ...page, about: APP },
      { "@type": "BreadcrumbList", itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.title, item: abs(c.path) })) },
    ],
  };
}

/** JSON for <script type="application/ld+json">: escapes "<" so no text can close the script */
export const toJsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");
