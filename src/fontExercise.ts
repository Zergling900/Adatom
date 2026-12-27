// Used by the disposable, isolated desktop QA builds only.
import { readFonts } from "./typography";
export async function exercisePicker(snapshot?: () => Promise<void>) {
  const find = <T extends HTMLElement = HTMLElement>(q: string) =>
    document.querySelector<T>(q);
  async function until(test: () => unknown, label: string) {
    const deadline = Date.now() + 15000;
    do {
      await new Promise((r) => setTimeout(r, 45));
      if (test()) return;
    } while (Date.now() < deadline);
    throw Error("Typography check failed: " + label);
  }
  async function press(q: string) {
    await until(() => {
      const b = find<HTMLButtonElement>(q);
      return b && !b.disabled;
    }, q);
    find(q)!.click();
  }
  await press(".ty-entry");
  await until(
    () => document.querySelectorAll(".ty-list button").length > 5,
    "system families",
  );
  await press(".ty-groups button:nth-child(3)");
  await until(() => find(".ty-list button"), "monospaced families");
  await press(".ty-tabs button:last-child");
  await press(".ty-list button");
  await press('.ty-step button[aria-label="放大字号"]');
  await until(
    () => find("textarea[aria-label='字体预览']")?.style.fontSize === "14px",
    "size preview",
  );
  for (const sel of [
    ".ty-dialog",
    ".ty-footer",
    ".ty-save",
    ".ty-search",
    ".ty-tabs",
  ]) {
    const area = find(sel)!.getBoundingClientRect();
    if (
      area.left < -1 ||
      area.top < -1 ||
      area.bottom > innerHeight + 1 ||
      area.right > innerWidth + 1 ||
      area.width < 20
    )
      throw Error("clipped font control " + sel);
  }
  await snapshot?.();
  await press(".ty-save");
  await until(() => !find(".ty-dialog"), "settings commit");
  const p = await readFonts();
  if (
    !p.code.family ||
    p.code.size !== 14 ||
    p.ui.size !== 14 ||
    !document.documentElement.style.getPropertyValue("--picked-code")
  )
    throw Error("code font not applied");
  await press(".ty-entry");
  await until(
    () => find(".ty-tabs")?.textContent?.includes(p.code.family),
    "persisted family",
  );
  await press(".ty-footer button:first-child");
  await press(".ty-save");
  await until(() => !find(".ty-dialog"), "restore defaults");
  if (
    (await readFonts()).code.family ||
    document.documentElement.style.getPropertyValue("--picked-code")
  )
    throw Error("font defaults not restored");
}
