// Build an uncompressed POSIX tar using short ASCII paths assigned by the exporter.
export function caseArchive(files) {
  const encoder = new TextEncoder();
  const parts = [];
  for (const { path, content } of files) {
    const header = new Uint8Array(512);
    const write = (offset, value) => header.set(encoder.encode(value), offset);
    const octal = (value, length) => value.toString(8).padStart(length - 1, "0") + "\0";
    const name = encoder.encode(path);
    if (name.length > 100 || content.size >= 8 ** 11) {
      throw new Error("Archive entry is too large");
    }
    header.set(name);
    write(100, octal(0o644, 8));
    write(108, octal(0, 8));
    write(116, octal(0, 8));
    write(124, octal(content.size, 12));
    write(136, octal(Math.floor(Date.now() / 1000), 12));
    write(148, "        ");
    write(156, "0");
    write(257, "ustar\0");
    write(263, "00");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    write(148, octal(checksum, 7) + " ");
    const padding = (512 - content.size % 512) % 512;
    parts.push(header, content, new Uint8Array(padding));
  }
  parts.push(new Uint8Array(1024));
  return new Blob(parts, { type: "application/x-tar" });
}
