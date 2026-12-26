import { lazy, Suspense } from "react";
import type { PageLinks } from "./MarkdownView";
const MarkdownView = lazy(() => import("./MarkdownView"));
export function NoteBody({
  text,
  plain = false,
  links,
}: {
  text: string;
  plain?: boolean;
  links?: PageLinks;
}) {
  const source = <div className="prose">{text}</div>;
  return plain ? (
    source
  ) : (
    <Suspense fallback={source}>
      <MarkdownView text={text} links={links} />
    </Suspense>
  );
}
