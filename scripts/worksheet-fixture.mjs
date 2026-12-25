import { crc32, deflateRawSync } from "node:zlib";
// Small, in-memory OOXML-like fixtures. Test both ZIP encodings.
export function archive(files, compress) {
  const local = [],
    central = [];
  let size = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content),
      body = compress ? deflateRawSync(data) : data;
    const h = Buffer.alloc(30),
      path = Buffer.from(name);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(compress ? 8 : 0, 8);
    h.writeUInt32LE(crc32(data), 14);
    h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(data.length, 22);
    h.writeUInt16LE(path.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50);
    h.copy(c, 6, 4, 30);
    c.writeUInt32LE(size, 42);
    central.push(c, path);
    local.push(h, path, body);
    size += 30 + path.length + body.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(Buffer.concat(central).length, 12);
  end.writeUInt32LE(size, 16);
  return Uint8Array.from(Buffer.concat([...local, ...central, end])).buffer;
}
export const docs = {
  "xl/workbook.xml":
    '<workbook xmlns:r="urn:test"><sheets><sheet name="Results" r:id="r1"/><sheet name="private" state="hidden" r:id="r2"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels":
    '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml" Type="x/worksheet"/><Relationship Id="r2" Target="worksheets/sheet1.xml" Type="x/worksheet"/></Relationships>',
  "xl/sharedStrings.xml": "<sst><si><t>Distance</t></si></sst>",
  "xl/worksheets/sheet1.xml":
    '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>能量</t></is></c></row><row><c r="A2"><v>1.5</v></c><c r="C2"><f>1+2</f><v>3</v></c></row></sheetData></worksheet>',
};

export function sheetFixture() {
  const rows = Array.from({ length: 14 }, (_, i) => {
    const n = i + 2;
    return (
      '<row><c r="A' +
      n +
      '"><v>' +
      i +
      '</v></c><c r="B' +
      n +
      '"><v>' +
      (-2 + 0.08 * (i - 6) ** 2).toFixed(3) +
      "</v></c></row>"
    );
  });
  return new Uint8Array(
    archive(
      {
        ...docs,
        "xl/workbook.xml": docs["xl/workbook.xml"].replace(
          "</sheets>",
          '<sheet name="Sweep" r:id="r3"/></sheets>',
        ),
        "xl/_rels/workbook.xml.rels": docs[
          "xl/_rels/workbook.xml.rels"
        ].replace(
          "</Relationships>",
          '<Relationship Id="r3" Target="worksheets/sheet3.xml" Type="x/worksheet"/></Relationships>',
        ),
        "xl/worksheets/sheet3.xml":
          '<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Step</t></is></c><c r="B1" t="inlineStr"><is><t>Energy (eV)</t></is></c></row>' +
          rows.join("") +
          "</sheetData></worksheet>",
      },
      true,
    ),
  );
}
