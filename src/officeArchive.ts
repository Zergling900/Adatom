// Read only a requested, size-bounded XML member into memory. Do not
// extract files to disk or consult any relationship or external resource.
type Member = {
  size: number;
  method: number;
  start: number;
  length: number;
  crc: number;
};
function expect(
  ok: unknown,
  msg = "Office 文件损坏、已加密或格式不受支持",
): asserts ok {
  if (!ok) throw Error(msg);
}
const decoder = new TextDecoder("utf-8", { fatal: true });
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
export function archive(buffer: ArrayBuffer, word = false) {
  const view = new DataView(buffer),
    bytes = new Uint8Array(buffer);
  const u16 = (p: number) => view.getUint16(p, true),
    u32 = (p: number) => view.getUint32(p, true);
  let end = bytes.length - 22;
  while (
    end >= 0 &&
    end >= bytes.length - 65557 &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)
  )
    end--;
  expect(
    end >= 0 &&
      end >= bytes.length - 65557 &&
      u16(end + 4) === 0 &&
      u16(end + 6) === 0,
  );
  const n = u16(end + 10),
    directory = u32(end + 16);
  expect(n <= 4096 && directory + u32(end + 12) <= end);
  const members = new Map<string, Member>();
  let at = directory;
  for (let i = 0; i < n; i++) {
    expect(at + 46 <= end && u32(at) === 0x02014b50);
    const offset = u32(at + 42),
      len = u16(at + 28),
      length = u32(at + 20),
      size = u32(at + 24),
      method = u16(at + 10);
    expect(
      at + 46 + len <= end &&
        offset + 30 <= directory &&
        u32(offset) === 0x04034b50,
    );
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + len));
    const start = offset + 30 + u16(offset + 26) + u16(offset + 28);
    expect(
      start + length <= directory && !members.has(name) && !(u16(at + 8) & 1),
    );
    members.set(name, { length, size, method, start, crc: u32(at + 16) });
    at += 46 + len + u16(at + 30) + u16(at + 32);
  }
  async function xml(name: string) {
    const m = members.get(name);
    expect(
      m,
      word
        ? "没有找到 Word 正文，请检查文件是否下载完整。"
        : "工作簿缺少必要的工作表或索引",
    );
    expect(
      m.size <= 8 * 1024 * 1024,
      word
        ? "Word 正文数据超过 8 MiB，请分章节附加。"
        : "单张工作表或共享文本超过 8 MiB，建议导出 CSV 预览",
    );
    const compressed = bytes.subarray(m.start, m.start + m.length);
    let data: Uint8Array = compressed;
    if (m.method === 8) {
      const reader = new Blob([compressed])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"))
        .getReader();
      data = new Uint8Array(m.size);
      let p = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          expect(p + value.length <= m.size);
          data.set(value, p);
          p += value.length;
        }
        expect(p === m.size);
      } finally {
        await reader.cancel().catch(() => {});
      }
    } else expect(m.method === 0 && m.length === m.size);
    let checksum = 0xffffffff;
    for (const b of data)
      checksum = (checksum >>> 8) ^ crcTable[(checksum ^ b) & 255];
    expect((checksum ^ 0xffffffff) >>> 0 === m.crc);
    const raw = decoder.decode(data);
    expect(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(raw));
    const doc = new DOMParser().parseFromString(raw, "application/xml");
    expect(!doc.querySelector("parsererror"));
    return doc;
  }
  return { xml, has: (path: string) => members.has(path) };
}
