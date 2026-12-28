// ASCII only so that string offsets equal byte offsets.
export function sample(count = 2) {
  const pages = Array.from({ length: count }, (_, i) => i + 1);
  const fontObject = 3 + 2 * count;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count " +
      count +
      " /Kids [" +
      pages.map((n) => 1 + 2 * n + " 0 R").join(" ") +
      "] >>",
  ];
  for (const n of pages) {
    const text =
      "BT /F1 24 Tf 48 660 Td (Adatom sample page " +
      n +
      ") Tj ET" +
      " BT /F1 18 Tf 48 458 Td (The work function is 4.5 eV.) Tj ET";
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 512 720] /Resources << /Font << /F1 " +
        fontObject +
        " 0 R >> >> /Contents " +
        (2 * n + 2) +
        " 0 R >>",
      "<< /Length " + text.length + " >>\nstream\n" + text + "\nendstream",
    );
  }
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  let pdf = "%PDF-1.4\n";
  const rows = ["0000000000 65535 f "];
  objects.forEach((body, i) => {
    rows.push(String(pdf.length).padStart(10, "0") + " 00000 n ");
    pdf += i + 1 + " 0 obj\n" + body + "\nendobj\n";
  });
  const offset = pdf.length;
  pdf += "xref\n0 " + rows.length + "\n" + rows.join("\n") + "\n";
  pdf +=
    "trailer\n<< /Size " +
    rows.length +
    " /Root 1 0 R >>\nstartxref\n" +
    offset +
    "\n%%EOF\n";
  return new TextEncoder().encode(pdf);
}
