/** SHA-256 of the file bytes as lower-case hex, used to recognise a byte-identical re-upload (R13). */
export async function hashBytes(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
