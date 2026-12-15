// Signs hold IDs so ownership can still be checked after a hold is removed.
import { createHmac, timingSafeEqual } from "node:crypto";

// Creates a keyed signature scoped to one purpose.
function digest(key, purpose, value) {
  return createHmac("sha256", key).update(purpose).update("\0").update(value).digest("base64url");
}

// Binds the user ID to this hold's unique nonce.
function ownerTag(key, nonce, userId) {
  return digest(key, "owner", nonce + "." + userId);
}

// Combines the nonce and owner tag into a signed hold ID.
export function createHoldId(key, nonce, userId) {
  const payload = nonce + "." + ownerTag(key, nonce, userId);
  return payload + "." + digest(key, "hold", payload);
}

// Checks whether a valid signed ID belongs to another user.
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
