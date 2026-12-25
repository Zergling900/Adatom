// @vitest-environment jsdom
import { expect, test } from "vitest";
import { render } from "@testing-library/react";
import MarkdownView from "../src/MarkdownView";
test("renders notes and math without executing HTML or fetching external assets", () => {
  const { container } = render(
    <MarkdownView
      text={
        "**sample**\n\n$E=mc^2$\n\n![image](https://example.org/image.png)\n\n<script>bad()</script>\n\n[link](https://example.org)"
      }
    />,
  );
  expect(container.querySelector("strong")?.textContent).toBe("sample");
  expect(container.querySelector(".katex")).toBeTruthy();
  expect(container.querySelector("script,img,iframe,a[href]")).toBeNull();
});
