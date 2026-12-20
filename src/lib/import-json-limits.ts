/**
 * Limits for untrusted diagram JSON (file import, JSON panel apply, viewer payloads).
 * Aligned with viewer remote/inline caps.
 */
export const IMPORT_MAX_JSON_BYTES = 5 * 1024 * 1024;

/** Nesting depth for `subDiagrams` trees (root = 0). */
export const IMPORT_MAX_SUB_DIAGRAM_DEPTH = 48;

export function formatImportMaxJsonSizeMb(): string {
  return `${IMPORT_MAX_JSON_BYTES / 1024 / 1024}MB`;
}

export function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

export function assertImportJsonSize(bytes: number): void {
  if (bytes > IMPORT_MAX_JSON_BYTES) {
    throw new Error(`JSON size exceeds maximum import limit of ${formatImportMaxJsonSizeMb()}`);
  }
}

export function assertImportJsonTextWithinLimit(text: string): void {
  assertImportJsonSize(getUtf8ByteLength(text));
}

/** Count decoded body bytes even when a server omits Content-Length or compresses the response. */
export async function readImportJsonResponse(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    if (!response.headers.has("content-encoding")) {
      assertImportJsonSize(Number(response.headers.get("content-length")));
    }
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      bytes += value.byteLength;
      assertImportJsonSize(bytes);
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Walk a parsed JSON value and ensure `subDiagrams` nesting does not exceed {@link IMPORT_MAX_SUB_DIAGRAM_DEPTH}.
 */
export function assertSubDiagramDepthWithinLimit(
  value: unknown,
  depth = 0,
  path = "diagram"
): void {
  if (depth > IMPORT_MAX_SUB_DIAGRAM_DEPTH) {
    throw new Error(
      `Diagram nesting exceeds maximum depth of ${IMPORT_MAX_SUB_DIAGRAM_DEPTH} (at ${path})`
    );
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return;

  const { subDiagrams: subs, userDefinedObjects } = value as Record<string, unknown>;
  // Reusable templates can carry their own child diagrams. Count those edges
  // too, before recursive schema validation or insertion into a nested canvas.
  if (userDefinedObjects && typeof userDefinedObjects === "object" && !Array.isArray(userDefinedObjects)) {
    for (const [key, entry] of Object.entries(userDefinedObjects)) {
      const template = entry?.template;
      if (template?.subDiagrams) {
        assertSubDiagramDepthWithinLimit({ subDiagrams: template.subDiagrams }, depth, `${path}.userDefinedObjects.${key}.template`);
      }
    }
  }
  if (!subs || typeof subs !== "object" || Array.isArray(subs)) return;

  for (const [key, sub] of Object.entries(subs as Record<string, unknown>)) {
    assertSubDiagramDepthWithinLimit(sub, depth + 1, `${path}.subDiagrams.${key}`);
  }
}

/** Parse diagram JSON text with size and nesting guards (call before Zod / flatten). */
export function parseImportJsonText(text: string): unknown {
  assertImportJsonTextWithinLimit(text);
  const parsed: unknown = JSON.parse(text);
  assertSubDiagramDepthWithinLimit(parsed);
  return parsed;
}
