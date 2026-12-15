// Handles browser identity, API requests, and server-based hold deadlines.
const storageKey = "seathold.userId";

// Gets or creates the anonymous ID stored by this browser.
function getUserId() {
  const existing = localStorage.getItem(storageKey);
  if (existing) return existing;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const userId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  localStorage.setItem(storageKey, userId);
  return userId;
}

// Distinguishes HTTP errors from connection failures.
export class RequestError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// Sends a timed API request and reads the response and server clock.
export async function request(path, { method = "GET", body } = {}) {
  const start = performance.now();
  let response;
  let data;
  try {
    const headers = { "X-User-Id": getUserId() };
    if (body) headers["Content-Type"] = "application/json";
    response = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(7000),
    });
    if (response.status !== 204) data = await response.json();
  } catch {
    throw new RequestError("Can't connect to the server.");
  }

  if (!response.ok) throw new RequestError(data.error || "The request failed.", response.status);
  const received = performance.now();
  const serverTime = Date.parse(response.headers.get("X-Server-Time"));
  return { data, serverTime, received, transitEstimate: (received - start) / 2 };
}

// Translate the server deadline into elapsed browser time so clock skew cannot move it.
export function holdDeadline(hold, sample) {
  return (
    sample.received + (Date.parse(hold.expiresAt) - sample.serverTime) - sample.transitEstimate
  );
}
