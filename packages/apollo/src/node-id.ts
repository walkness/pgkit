export type NodeIdEncoder = (value: unknown) => string | null;

function encodeUtf8Base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Browser-safe implementations of PostGraphile's built-in Node ID codecs. */
export const postGraphileNodeIdEncoders: Readonly<Record<string, NodeIdEncoder>> = {
  base64JSON(value) {
    return encodeUtf8Base64(JSON.stringify(value));
  },
  pipeString(value) {
    return Array.isArray(value) ? value.join("|") : null;
  },
  raw(value) {
    return typeof value === "string" ? value : null;
  },
};
