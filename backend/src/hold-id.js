import { createHmac, timingSafeEqual } from "node:crypto";

function digest(key, purpose, value) {
  return createHmac("sha256", key).update(purpose).update("\0").update(value).digest("base64url");
}

function ownerTag(key, nonce, userId) {
  return digest(key, "owner", nonce + "." + userId);
}

export function createHoldId(key, nonce, userId) {
  const payload = nonce + "." + ownerTag(key, nonce, userId);
  return payload + "." + digest(key, "hold", payload);
}

export function isForeignHoldId(key, id, userId) {
  // A signed ID can still be checked after its hold record has been removed.
  const parts = /^([a-f0-9-]{36})\.([\w-]{43})\.([\w-]{43})$/.exec(id);
  if (!parts) return false;
  const [, nonce, tag, signature] = parts;
  const expected = digest(key, "hold", nonce + "." + tag);
  return (
    timingSafeEqual(Buffer.from(signature), Buffer.from(expected)) &&
    !timingSafeEqual(Buffer.from(tag), Buffer.from(ownerTag(key, nonce, userId)))
  );
}
