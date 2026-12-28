import { crc32, inflateRawSync } from "node:zlib";

/** The file isn't something we can read. The message is shown to the user. */
export class UploadError extends Error {}

const MAX_FILE = 30 * 1024 * 1024;

/** Reads chosen files from a zip in memory. Nothing is written to disk. */
export function readZip(zip: Buffer, wanted: (name: string) => boolean): Map<string, string> {
  const damaged = () => new UploadError("That zip file is damaged or isn't a zip.");
  try {
    // The end record is within the last 64 KB, after any comment.
    const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
    if (end < 0) throw damaged();
    const count = zip.readUInt16LE(end + 10);
    let at = zip.readUInt32LE(end + 16);
    const files = new Map<string, string>();

    for (let i = 0; i < count; i++) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw damaged();
      const flags = zip.readUInt16LE(at + 8);
      const method = zip.readUInt16LE(at + 10);
      const checksum = zip.readUInt32LE(at + 16);
      const packed = zip.readUInt32LE(at + 20);
      const size = zip.readUInt32LE(at + 24);
      const nameLength = zip.readUInt16LE(at + 28);
      const local = zip.readUInt32LE(at + 42);
      const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
      at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      if (!wanted(name)) continue;

      if (flags & 1) throw new UploadError("That zip file is password protected.");
      if (size > MAX_FILE) throw new UploadError("That export is too large to read.");
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const raw = zip.subarray(start, start + packed);
      if (method !== 0 && method !== 8) throw damaged();
      const data = method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_FILE }) : raw;
      if (data.length !== size || crc32(data) !== checksum) throw damaged();
      files.set(name, data.toString("utf8"));
    }
    return files;
  } catch (error) {
    throw error instanceof UploadError ? error : damaged();
  }
}
