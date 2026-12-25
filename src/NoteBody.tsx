import { lazy, Suspense } from "react";
const MarkdownView = lazy(() => import("./MarkdownView"));
export function NoteBody({
  text,
  plain = false,
}: {
  text: string;
  plain?: boolean;
}) {
  const source = <div className="prose">{text}</div>;
  return plain ? (
    source
  ) : (
    <Suspense fallback={source}>
      <MarkdownView text={text} />
    </Suspense>
  );
}
