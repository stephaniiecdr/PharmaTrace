export async function hashFile(file) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Browser ini tidak menyediakan Web Crypto untuk menghitung SHA-256.");
  }
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  return `0x${Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("")}`;
}
