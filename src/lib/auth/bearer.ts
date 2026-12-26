import { createHash, timingSafeEqual } from "node:crypto";

function sha256Buffer(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Authorization: Bearer <token> を期待シークレットと定数時間で比較する。
 * 鍵長差異によるタイミング漏洩を防ぐため SHA-256（固定 32 byte）同士を比較する。
 */
export function verifyBearerSecret(
  request: Request,
  expectedSecret: string | undefined
): boolean {
  const expected = expectedSecret?.trim() ?? "";
  if (!expected) {
    return false;
  }

  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return false;
  }

  const provided = match[1].trim();
  if (!provided) {
    return false;
  }

  return timingSafeEqual(sha256Buffer(expected), sha256Buffer(provided));
}
