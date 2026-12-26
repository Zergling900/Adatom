import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
// Colors are CSS variables, so changing theme never rebuilds the editor.
export const syntaxTheme = syntaxHighlighting(
  HighlightStyle.define([
    {
      tag: [
        tags.keyword,
        tags.controlKeyword,
        tags.tagName,
        tags.special(tags.variableName),
        tags.macroName,
      ],
      color: "var(--brand)",
    },
    { tag: [tags.comment, tags.meta], color: "var(--muted)" },
    {
      tag: [tags.number, tags.bool, tags.atom, tags.literal],
      color: "var(--purple)",
    },
    {
      tag: [tags.attributeName, tags.string, tags.url, tags.link],
      color: "var(--info)",
    },
    { tag: [tags.invalid], color: "var(--danger)" },
    { tag: [tags.emphasis], fontStyle: "italic" },
    {
      tag: [tags.heading, tags.strong],
      fontWeight: "bold",
      color: "var(--brand)",
    },
    { tag: tags.strikethrough, textDecoration: "line-through" },
  ]),
);
