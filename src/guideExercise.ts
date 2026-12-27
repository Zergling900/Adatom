// Called only by the isolated desktop tests. Do not touch the real clipboard.
export async function exerciseGuide(
  sample: string,
  shot?: () => Promise<void>,
) {
  const guide = document.querySelector<HTMLDetailsElement>(
    "details.plugin-guide",
  );
  if (!guide || guide.open || guide.querySelector("pre"))
    throw Error("Guide must start collapsed");
  guide.open = true;
  const end = Date.now() + 8000;
  while (!guide.querySelector("pre") && Date.now() < end)
    await new Promise((r) => setTimeout(r, 45));
  const section = guide.querySelector<HTMLDetailsElement>("details");
  if (!section) throw Error("Cannot load the bundled guide");
  section.open = true;
  section.scrollIntoView({ block: "start" });
  await new Promise((r) => setTimeout(r, 100));
  const pre = section.querySelector("pre");
  if (!pre || !pre.textContent || JSON.parse(pre.textContent).schema !== sample)
    throw Error("Invalid offline JSON sample");
  for (const box of [guide, pre])
    if (!box.clientWidth || box.scrollWidth > box.clientWidth + 2)
      throw Error("Plugin guide overflows");
  if (shot) await shot();
  section.open = false;
  guide.open = false;
}
