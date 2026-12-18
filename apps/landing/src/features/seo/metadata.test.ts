import assert from "node:assert/strict";
import { test } from "node:test";
import { site } from "../../config/site.ts";
import { pageJsonLd, pageMetadata, siteJsonLd, toJsonLd } from "./metadata.ts";

test("every page has a canonical URL and a complete Open Graph", () => {
  for (const path of ["/", "/releases/3.0.0"]) {
    const m = pageMetadata({ path, title: "Title" });
    const og = m.openGraph as Record<string, string>;
    assert.equal(m.alternates?.canonical, path === "/" ? site.url : `${site.url}${path}`);
    assert.equal(og.url, m.alternates?.canonical);
    assert.ok(og.title && og.description && og.siteName === site.name && og.locale === "en_US");
  }
});

test("a release is an article with its date", () => {
  const og = pageMetadata({ path: "/releases/3.0.0", title: "Flux 3.0", published: "2026-12-17" }).openGraph as Record<string, string>;
  assert.equal(og.type, "article");
  assert.equal(og.publishedTime, "2026-12-17");
});

test("the app is free, for three systems, and points to its notes and downloads", () => {
  const app = siteJsonLd({ version: "3.0.0", date: "2026-12-17" })["@graph"][2] as Record<string, unknown>;
  assert.equal(app["@type"], "SoftwareApplication");
  assert.equal(app.softwareVersion, "3.0.0");
  assert.equal(app.releaseNotes, `${site.url}/releases/3.0.0`);
  assert.equal(app.downloadUrl, `${site.url}/download`);
  assert.deepEqual(app.offers, { "@type": "Offer", price: 0, priceCurrency: "USD" });
});

test("breadcrumbs go through the section back to the home page", () => {
  const crumbs = pageJsonLd({ path: "/releases/3.0.0", title: "Flux 3.0", description: "x", parent: { path: "/releases", title: "Releases" } })["@graph"][1] as { itemListElement: { item: string }[] };
  assert.deepEqual(crumbs.itemListElement.map((i) => i.item), [site.url, `${site.url}/releases`, `${site.url}/releases/3.0.0`]);
});

test("toJsonLd cannot close the <script>", () => {
  assert.doesNotMatch(toJsonLd({ a: "</script><script>alert(1)</script>" }), /<\/script>/i);
});
