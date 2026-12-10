/**
 * Хеш версии текста — тот же формат, что `file_version` backend (`blockcode.core.upg.file_version`):
 * `"sha256:" + первые 16 hex SHA-256 от UTF-8 текста`. Используется для `generated_hash` и сравнения
 * с `FileMeta.version` без запроса к серверу.
 */

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export async function fileVersion(content: string): Promise<string> {
  const data = new TextEncoder().encode(content);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < 8; i++) out += HEX[bytes[i]];
  return `sha256:${out}`;
}
