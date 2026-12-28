import { crc32, deflateRawSync } from "node:zlib";

/** Builds a zip file in memory. */
export function makeZip(files: Record<string, string>): Buffer {
  const bodies: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8");
    const packed = deflateRawSync(data);
    const fileName = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(fileName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(fileName.length, 28);
    central.writeUInt32LE(offset, 42);
    bodies.push(local, fileName, packed);
    directory.push(central, fileName);
    offset += local.length + fileName.length + packed.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...bodies, ...directory, end]);
}

interface SampleRow {
  name: string;
  year?: number;
  date?: string;
  rating?: number;
  tags?: string;
}

const quote = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** An export in Letterboxd's layout. Rows with a date go in the diary. */
export function makeExport(rows: SampleRow[]): Buffer {
  const lines = (header: string, body: string[]) => [header, ...body, ""].join("\r\n");
  const start = (r: SampleRow) => `2026-01-01,${quote(r.name)},${r.year ?? ""},https://boxd.it/abc`;
  const films = [...new Map(rows.map((r) => [`${r.name}${r.year}`, r])).values()];
  return makeZip({
    "profile.csv": "Email Address\r\nprivate@example.com\r\n",
    "watched.csv": lines("Date,Name,Year,Letterboxd URI", films.map(start)),
    "ratings.csv": lines("Date,Name,Year,Letterboxd URI,Rating", films.filter((r) => r.rating).map((r) => `${start(r)},${r.rating}`)),
    "diary.csv": lines(
      "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date",
      rows.filter((r) => r.date).map((r) => `${start(r)},${r.rating ?? ""},,${quote(r.tags ?? "")},${r.date}`),
    ),
  });
}
