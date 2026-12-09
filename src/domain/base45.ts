// RFC 9285. Space and colon are data, including at the ends of a QR chunk.
const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:'

export function encodeBase45(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 2) {
    const pair = i + 1 < bytes.length
    const value = pair ? 256 * bytes[i]! + bytes[i + 1]! : bytes[i]!
    text += alphabet.charAt(value % 45) + alphabet.charAt(Math.floor(value / 45) % 45)
    if (pair) text += alphabet.charAt(Math.floor(value / 2025))
  }
  return text
}

export function decodeBase45(text: string): Uint8Array<ArrayBuffer> {
  if (text.length % 3 === 1) throw new Error('Invalid Base45 length')
  const bytes = new Uint8Array(Math.floor((text.length * 2) / 3))
  let offset = 0
  for (let i = 0; i < text.length; i += 3) {
    const pair = i + 2 < text.length
    const low = alphabet.indexOf(text.charAt(i))
    const mid = alphabet.indexOf(text.charAt(i + 1))
    const high = pair ? alphabet.indexOf(text.charAt(i + 2)) : 0
    const value = low + mid * 45 + high * 2025
    if (low < 0 || mid < 0 || high < 0 || value > (pair ? 65535 : 255))
      throw new Error('Invalid Base45 group')
    if (pair) bytes[offset++] = Math.floor(value / 256)
    bytes[offset++] = value % 256
  }
  return bytes
}
