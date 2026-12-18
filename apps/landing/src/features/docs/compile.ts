// Compiles a Markdown document (no Next or JSX, so node --test can run it): GFM tables, ids on the headings (rehype-slug),
// coloured code and a table of contents of the h2–h4. Plain Markdown, not MDX: release notes write {{templates}} and <tags>.
import * as runtime from "react/jsx-runtime";
import { evaluate } from "@mdx-js/mdx";
import remarkGfm from "remark-gfm";
import rehypeSlug from "rehype-slug";
import rehypeShiki from "@shikijs/rehype";

export interface TocItem {
  depth: number;
  id: string;
  title: string;
}

// Just enough of hast to walk the tree without depending on its types
interface HNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { id?: unknown };
  children?: HNode[];
}
const text = (n: HNode): string => n.value ?? n.children?.map(text).join("") ?? "";

/** Collects the h2–h4 (already with an id) into `out` */
const rehypeToc = (out: TocItem[]) => () => (tree: HNode) => {
  const walk = (n: HNode) => {
    const depth = /^h([2-4])$/.exec(n.tagName ?? "")?.[1];
    if (depth && typeof n.properties?.id === "string") {
      out.push({ depth: Number(depth), id: n.properties.id as string, title: text(n) });
    } else n.children?.forEach(walk);
  };
  walk(tree);
};

/** Markdown → its table of contents and the component of the body */
export async function compileDoc(source: string) {
  const toc: TocItem[] = [];
  const mod = await evaluate(source, {
    ...runtime,
    format: "md",
    remarkPlugins: [remarkGfm],
    // Coloured code: the light theme inline and the dark one in --shiki-dark (docs.css switches it with .dark)
    rehypePlugins: [rehypeSlug, rehypeToc(toc), [rehypeShiki, { themes: { light: "github-light", dark: "github-dark" } }]],
  });
  return { toc, Content: mod.default };
}
