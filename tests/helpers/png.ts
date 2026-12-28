const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const headerChunk = [0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52];
const bigEndian = (value: number) => [0, 0, value >> 8, value & 255];

// The start of a PNG file, which holds its size, as a data URL.
export function createPng(width: number, height = width) {
  const bytes = Buffer.from([...signature, ...headerChunk, ...bigEndian(width), ...bigEndian(height), 8, 6]);
  return `data:image/png;base64,${bytes.toString("base64")}`;
}
