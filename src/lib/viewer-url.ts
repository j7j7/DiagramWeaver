// Old links used btoa directly on Latin-1 text. Mark new non-ASCII payloads
// with a UTF-8 BOM so even ambiguous legacy byte sequences stay unchanged.
const UTF8_BOM = '\xef\xbb\xbf';

export function encodeViewerJson(json: string) {
  const bytes = new TextEncoder().encode(json);
  if (bytes.length === json.length) return { encoded: btoa(json), jsonSize: bytes.length };

  let binary = UTF8_BOM;
  // Chunk large diagrams to stay below the browser's function argument limit.
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return { encoded: btoa(binary), jsonSize: bytes.length };
}

export function decodeViewerJson(encoded: string): string {
  const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
  if (!binary.startsWith(UTF8_BOM)) return binary;
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
