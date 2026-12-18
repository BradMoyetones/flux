// Pieces shared by the list and each release
import type { ReleaseMeta } from "./entry.ts";

/** The main changes, as cards; the ones with a section link to it */
export function Highlights({ release, base = "" }: { release: ReleaseMeta; base?: string }) {
  return (
    <ul className="cl-highlights">
      {release.highlights.map((h) => {
        const body = (
          <>
            <span className="cl-highlight-title">{h.title}</span>
            <span className="cl-highlight-text">{h.text}</span>
          </>
        );
        return <li key={h.title}>{h.to ? <a href={`${base}#${h.to}`} className="cl-highlight">{body}</a> : <div className="cl-highlight">{body}</div>}</li>;
      })}
    </ul>
  );
}
