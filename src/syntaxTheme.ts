import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
// Colors are CSS variables, so changing theme never rebuilds the editor.
export const syntaxTheme = syntaxHighlighting(
  HighlightStyle.define([
    {
      tag: [tags.keyword, tags.controlKeyword, tags.tagName, tags.macroName],
      class: "srcCommand",
    },
    { tag: tags.comment, class: "srcComment" },
    { tag: [tags.meta, tags.bracket], class: "srcBracket" },
    { tag: [tags.special(tags.variableName), tags.operator], class: "srcMath" },
    {
      tag: [tags.number, tags.bool, tags.atom, tags.literal],
      class: "srcNumber",
    },
    {
      tag: [tags.attributeName, tags.string, tags.url],
      class: "srcArgument",
    },
    { tag: tags.link, class: "srcReference" },
    { tag: [tags.invalid], color: "var(--danger)" },
    { tag: [tags.emphasis], fontStyle: "italic" },
    {
      tag: tags.heading,
      class: "srcCommand srcHeading",
    },
    { tag: tags.strong, fontWeight: "bold" },
    { tag: tags.strikethrough, textDecoration: "line-through" },
  ]),
);
