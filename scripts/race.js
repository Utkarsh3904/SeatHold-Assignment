// Tests concurrent hold requests and releases the single winning hold.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const base = new URL(process.argv[2] || "http://localhost:3000");
const seatIds = (process.argv[3] || "A5,A6").split(",").map((id) => id.trim());
const count = Number(process.argv[4] || 50);

try {
  assert.ok(Number.isInteger(count) && count >= 2 && count <= 100, "Use 2 to 100 requests.");
  const prefix = "race-" + randomUUID();
  // Send the same seat request as several independent users.
  const jobs = Array.from({ length: count }, (_, index) => {
    const headers = { "X-User-Id": prefix + "-" + index, "Content-Type": "application/json" };
    return fetch(new URL("/holds", base), {
      method: "POST",
      headers,
      body: JSON.stringify({ seatIds }),
      signal: AbortSignal.timeout(12000),
    }).then(async (response) => ({
      status: response.status,
      body: await response.json(),
      headers,
    }));
  });

  const results = await Promise.all(jobs);
  const winners = results.filter((result) => result.status === 201);
  const conflicts = results.filter((result) => result.status === 409);
  console.log(
    seatIds.join("+") + " → " + winners.length + " hold(s), " + conflicts.length + " conflict(s)."
  );
  // Release the hold so the race leaves the seats available.
  for (const result of winners) {
    const response = await fetch(new URL("/holds/" + result.body.holdId, base), {
      method: "DELETE",
      headers: result.headers,
      signal: AbortSignal.timeout(7000),
    });
    assert.equal(response.status, 204, "Could not release the test hold.");
  }
  const unexpected = results.find((result) => result.status !== 201 && result.status !== 409);
  if (unexpected) console.error("Unexpected response", unexpected.status, unexpected.body.error);
  assert.equal(winners.length, 1, "Expected one winner. Use a free seat or a fresh database.");
  assert.equal(conflicts.length, count - 1, "Every other request must return 409.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
