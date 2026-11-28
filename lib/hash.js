/**
 * 极小的哈希工具：只用来做「内容变没变」的指纹。
 * FNV-1a 32 位——不是加密哈希，不用于安全判断，也不用于校验摘要可信度。
 */

/**
 * @param {string} text
 * @returns {string} 8 位十六进制
 */
export function fnv1a(text) {
  let hash = 0x811c9dc5;
  const value = String(text ?? "");
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * 对一组有序片段求指纹（用于「本次装配的完整内容」）。
 * @param {string[]} parts
 */
export function hashParts(parts) {
  return fnv1a(parts.map((part) => `${part.length}:${part}`).join("|"));
}
