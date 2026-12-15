// Tests the real Express API against MongoDB using temporary test collections.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { MongoClient } from "mongodb";
import { createApp } from "../src/app.js";
import { createBookingService } from "../src/booking.js";
import { cleanCatalog, loadCatalog } from "../src/catalog.js";
import { HOLD_MS, ROWS, SEATS_PER_ROW } from "../../shared/seating.js";

const client = new MongoClient(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017", {
  serverSelectionTimeoutMS: 4000,
  writeConcern: { w: "majority", j: true },
});
const database = client.db("seathold_test_" + randomUUID().replaceAll("-", ""));
const runCommand = promisify(execFile);
const catalog = ROWS.flatMap((row) =>
  Array.from({ length: SEATS_PER_ROW }, (_, index) => ({
    id: row + (index + 1),
    row,
    number: index + 1,
    price: 500,
  }))
);

let connected = false;
let collection;
let listeners = [];
let baseUrl;

// Connects to MongoDB before running the suite.
before(async () => {
  await client.connect();
  connected = true;
});
// Starts each test with a fresh show collection and API.
beforeEach(async () => {
  collection = database.collection("show_" + randomUUID().replaceAll("-", ""));
  baseUrl = await startApi();
});
// Closes the HTTP listeners opened by the test.
afterEach(async () => {
  await Promise.all(listeners.map(stopApi));
  listeners = [];
});
// Drops the temporary test database and closes its client.
after(async () => {
  if (connected) await database.dropDatabase();
  await client.close();
});

// Starts an isolated API on an available loopback port.
async function startApi(seats = catalog) {
  const booking = createBookingService(collection, seats);
  await booking.initialize();
  const server = createApp(booking).listen(0, "127.0.0.1");
  listeners.push(server);
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

// Closes the test API and waits for its listener to stop.
async function stopApi(server) {
  if (!server.listening) return;
  server.close();
  await once(server, "close");
}

// Sends a request as a chosen test user and parses the response.
async function api(path, { user = "owner", method = "GET", body, origin = baseUrl } = {}) {
  const headers = {};
  if (user) headers["X-User-Id"] = user;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(origin + path, {
    method,
    headers,
    body: body && JSON.stringify(body),
  });
  return {
    status: response.status,
    serverTime: response.headers.get("X-Server-Time"),
    data: response.status === 204 ? undefined : await response.json(),
  };
}

// Requests a hold through the public API.
function hold(seatIds, user, origin) {
  return api("/holds", { method: "POST", body: { seatIds }, user, origin });
}

// Confirms an existing hold through the API.
function confirm(holdId, user) {
  return api("/holds/" + holdId + "/confirm", { method: "POST", user });
}

// Cancels a hold through the API.
function cancel(holdId, user) {
  return api("/holds/" + holdId, { method: "DELETE", user });
}

test("50 callers across two API instances get exactly one 201 and 49 conflicts", async () => {
  const secondUrl = await startApi();
  const results = await Promise.all(
    Array.from({ length: 50 }, (_, index) =>
      hold(["A5"], "racer-" + index, index % 2 ? secondUrl : baseUrl)
    )
  );
  assert.equal(results.filter((result) => result.status === 201).length, 1);
  assert.equal(results.filter((result) => result.status === 409).length, 49);
  const saved = await collection.findOne();
  assert.equal(saved.holds.length, 1);
  assert.deepEqual(saved.holds[0].seatIds, ["A5"]);
});

test("50 callers racing for A5 and A6 on the supplied seed get one atomic hold", async () => {
  const { seats } = await loadCatalog(new URL("../../seats.json", import.meta.url));
  const [firstUrl, secondUrl] = await Promise.all([startApi(seats), startApi(seats)]);
  const results = await Promise.all(
    Array.from({ length: 50 }, (_, index) =>
      hold(["A5", "A6"], "seed-racer-" + index, index % 2 ? secondUrl : firstUrl)
    )
  );
  assert.equal(results.filter((result) => result.status === 201).length, 1);
  assert.equal(results.filter((result) => result.status === 409).length, 49);
  const saved = await collection.findOne();
  assert.equal(saved.holds.length, 1);
  assert.deepEqual(saved.holds[0].seatIds, ["A5", "A6"]);
});

test("an unavailable seat causes the entire multi-seat request to fail", async () => {
  assert.equal((await hold(["A2", "A1"], "first")).status, 201);
  assert.equal((await hold(["A3", "A2"], "second")).status, 409);
  const { data } = await api("/seats", { user: "second" });
  assert.equal(data.find((seat) => seat.id === "A3").state, "available");
});

test("concurrent holds for separate seats recheck the whole row after a write", async () => {
  const results = await Promise.all([hold(["C3"], "left"), hold(["C5"], "right")]);
  assert.deepEqual(results.map((result) => result.status).sort(), [201, 400]);
  assert.match(results.find((result) => result.status === 400).data.error, /C4/);
});

test("the API rejects selecting three of the final four seats and allows all four", async () => {
  const first = await hold(["A1", "A2", "A3", "A4"], "first");
  assert.equal(first.status, 201);
  const rejected = await hold(["A5", "A6", "A7"], "second");
  assert.equal(rejected.status, 400);
  assert.match(rejected.data.error, /A8/);
  assert.equal((await hold(["A5", "A6", "A7", "A8"], "second")).status, 201);
});

test("one active hold per user and cancellation frees seats for someone else", async () => {
  const first = await hold(["B3"]);
  const second = await hold(["C3"]);
  assert.equal(first.status, 201);
  assert.equal(second.status, 409);
  const repeated = await hold(["B3"]);
  assert.equal(repeated.status, 409);
  assert.match(repeated.data.error, /your current hold/);
  assert.equal((await cancel(first.data.holdId, "stranger")).status, 403);
  assert.equal((await cancel(first.data.holdId)).status, 204);
  assert.equal((await cancel(first.data.holdId)).status, 204);
  assert.equal((await cancel(first.data.holdId, "stranger")).status, 403);
  assert.equal((await hold(["B3"], "stranger")).status, 201);
});

test("malformed paths and request bodies return JSON client errors", async () => {
  const path = await api("/holds/%FF/confirm", { method: "POST" });
  assert.equal(path.status, 400);
  assert.match(path.data.error, /URL encoding/);

  for (const [body, contentType, status] of [
    ["{", "application/json", 400],
    [JSON.stringify({ seatIds: ["A".repeat(9000)] }), "application/json", 413],
    ["{}", "application/json; charset=iso-8859-1", 415],
  ]) {
    const response = await fetch(baseUrl + "/holds", {
      method: "POST",
      headers: { "X-User-Id": "owner", "Content-Type": contentType },
      body,
    });
    assert.equal(response.status, status);
    assert.equal(typeof (await response.json()).error, "string");
  }
});

test("expired holds are available and cannot be confirmed without a cleanup request", async () => {
  const held = await hold(["B3"]);
  assert.equal(Date.parse(held.data.expiresAt) - Date.parse(held.serverTime), HOLD_MS);
  // Put the stored deadline in the past to exercise expiry without a two-minute wait.
  await collection.updateOne(
    {},
    {
      $set: { "holds.0.expiresAt": new Date(0) },
      $inc: { version: 1 },
    }
  );
  assert.equal((await confirm(held.data.holdId)).status, 410);
  assert.equal((await cancel(held.data.holdId, "stranger")).status, 403);
  assert.equal((await cancel(held.data.holdId)).status, 204);
  const { data } = await api("/seats");
  assert.equal(data.find((seat) => seat.id === "B3").state, "available");
  assert.equal((await hold(["B3"])).status, 201);
  assert.ok(!(await collection.findOne()).holds.some((hold) => hold.id === held.data.holdId));
  await stopApi(listeners.at(-1));
  baseUrl = await startApi();
  const rejected = await cancel(held.data.holdId, "stranger");
  assert.equal(rejected.status, 403);
  assert.deepEqual(rejected.data, { error: "This hold belongs to another user." });
  assert.equal((await cancel(held.data.holdId)).status, 204);
  const [nonce, owner, signature] = held.data.holdId.split(".");
  const changedSignature = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
  assert.equal((await cancel([nonce, owner, changedSignature].join("."), "stranger")).status, 204);
});

test("an existing unsigned hold retains ownership after migration and expiry cleanup", async () => {
  const id = randomUUID();
  await collection.updateOne(
    {},
    {
      $unset: { holdKey: "", legacyHoldOwners: "" },
      $set: { holds: [{ id, userId: "legacy-owner", seatIds: ["B3"], expiresAt: new Date(0) }] },
    }
  );
  await stopApi(listeners.at(-1));
  baseUrl = await startApi();
  assert.equal((await hold(["B3"])).status, 201);
  assert.ok(!(await collection.findOne()).holds.some((hold) => hold.id === id));
  assert.equal((await cancel(id, "stranger")).status, 403);
  assert.equal((await cancel(id, "legacy-owner")).status, 204);
});

test("holds and bookings survive restarting the API, and confirm is safe to retry", async () => {
  const held = await hold(["D3", "D4"]);
  assert.equal(held.status, 201);
  const stranger = await api("/seats", { user: "stranger" });
  const strangerSeat = stranger.data.find((seat) => seat.id === "D3");
  assert.equal(strangerSeat.state, "held");
  assert.equal(strangerSeat.heldByMe, false);
  assert.equal(strangerSeat.holdId, undefined);

  await stopApi(listeners.at(-1));
  baseUrl = await startApi();
  const restored = (await api("/seats")).data.find((seat) => seat.id === "D3");
  assert.equal(restored.holdId, held.data.holdId);
  assert.equal(restored.expiresAt, held.data.expiresAt);
  assert.equal((await confirm(held.data.holdId, "stranger")).status, 403);

  const [first, retry] = await Promise.all([confirm(held.data.holdId), confirm(held.data.holdId)]);
  assert.equal(first.status, 200);
  assert.deepEqual(retry, first);
  assert.equal((await cancel(held.data.holdId)).status, 204);

  await stopApi(listeners.at(-1));
  baseUrl = await startApi();
  const { data } = await api("/seats");
  assert.equal(data.filter((seat) => seat.state === "booked").length, 2);
  assert.equal((await collection.findOne()).holds.length, 1);
  assert.equal((await hold(["D3"], "stranger")).status, 409);
});

test("the API accepts only valid, unique seat IDs and requires a user header", async () => {
  const { seats } = cleanCatalog([{ id: "A1", row: "A", number: 1, price: 500 }]);
  const cleanedUrl = await startApi(seats);
  assert.equal((await api("/seats", { user: "" })).status, 400);
  for (const requested of [
    [],
    ["A1", "A1"],
    ["A9"],
    [{ $ne: null }],
    ["A1", "A2", "A3", "A4", "A5"],
  ]) {
    assert.equal((await hold(requested)).status, 400);
  }
  assert.equal((await hold(["A3"], "owner", cleanedUrl)).status, 400);
  const { data } = await api("/seats", { origin: cleanedUrl });
  assert.equal(data.length, 1);
  assert.deepEqual(
    data.filter((seat) => seat.state === "available").map((seat) => seat.id),
    ["A1"]
  );
  assert.equal((await hold(["A1"], "$user-value", cleanedUrl)).status, 201);
});

test("the supplied seed preserves historical sales and keeps unsafe records unavailable", async () => {
  const { seats, issues } = await loadCatalog(new URL("../../seats.json", import.meta.url));
  const origin = await startApi(seats);
  const { data } = await api("/seats", { origin });
  const byId = new Map(data.map((seat) => [seat.id, seat]));
  const expectedIds = catalog.map((seat) => seat.id).filter((id) => !["B6", "B8"].includes(id));
  assert.equal(data.length, 30);
  assert.deepEqual(
    data.map((seat) => seat.id),
    expectedIds
  );
  assert.deepEqual([...new Set(data.map((seat) => seat.state))].sort(), ["available", "booked"]);
  assert.equal(data.filter((seat) => seat.state === "available").length, 28);
  assert.deepEqual(
    data.filter((seat) => seat.state === "booked").map((seat) => seat.id),
    ["A7", "C2"]
  );
  assert.ok(issues.some((issue) => issue.includes("id derived as D6")));
  assert.ok(issues.some((issue) => /C2:.*conflicts.*marked it booked/.test(issue)));
  assert.equal(byId.get("A2").price, 550);
  assert.equal(byId.get("A5").price, 500);
  assert.equal(byId.get("B4").number, 4);
  assert.equal(byId.get("B4").price, 400);
  assert.equal(byId.get("C2").price, 300);
  assert.equal(byId.get("C4").price, 300);
  assert.equal(byId.get("C5").state, "available");
  assert.equal(byId.get("D1").price, 200);
  assert.equal(byId.get("D3").state, "available");
  assert.equal(byId.get("D6").price, 200);
  assert.equal(byId.get("D6").state, "available");
  assert.equal((await hold(["A7"], "owner", origin)).status, 409);
  const sold = await hold(["A1", "C2"], "owner", origin);
  assert.equal(sold.status, 409);
  assert.deepEqual(sold.data, { error: "Seat C2 is already booked." });
  const blocked = await hold(["A1", "B6"], "owner", origin);
  assert.equal(blocked.status, 409);
  assert.deepEqual(blocked.data, { error: "Seat B6 is unavailable for sale." });
  assert.equal(
    (await api("/seats", { origin })).data.find((seat) => seat.id === "A1").state,
    "available"
  );
  for (const id of ["B8", "D9", "E1", "E2"]) {
    assert.equal(byId.has(id), false);
    assert.equal((await hold([id], "owner", origin)).status, 400);
  }
  assert.equal((await hold(["B4"], "owner", origin)).status, 201);
  const holds = await api("/seats", { origin });
  assert.deepEqual([...new Set(holds.data.map((seat) => seat.state))].sort(), [
    "available",
    "booked",
    "held",
  ]);
  assert.equal(holds.data.find((seat) => seat.id === "B5").state, "available");
  assert.equal((await hold(["A5"], "another-user", origin)).status, 400);
  assert.equal((await hold(["D3", "D5"], "another-user", origin)).status, 400);
});

test("terminal reset clears only the named demo show and restores the seed inventory", async () => {
  const demo = client.db("seathold_demo_test_" + randomUUID().replaceAll("-", ""));
  const catalogFile = new URL("../../seats.json", import.meta.url);
  const { seats } = await loadCatalog(catalogFile);
  const command = fileURLToPath(new URL("../../scripts/reset-demo.js", import.meta.url));
  const env = { ...process.env, SEATS_FILE: fileURLToPath(catalogFile) };
  const demoShows = demo.collection("shows");
  const booking = createBookingService(demoShows, seats);

  try {
    await booking.initialize();
    await demoShows.insertOne({ _id: "unrelated-show", metadata: "preserve" });
    const { holdId } = await booking.createHold("owner", ["B3"]);
    await booking.confirmHold("owner", holdId);
    await booking.createHold("owner", ["A1"]);
    await assert.rejects(
      runCommand(process.execPath, [command, database.databaseName], { env }),
      /explicit demo database name/
    );
    assert.equal(
      (await booking.getSeats("owner")).seats.find((seat) => seat.id === "B3").state,
      "booked"
    );

    const result = await runCommand(process.execPath, [command, demo.databaseName], { env });
    assert.match(result.stdout, /28 available seats, 2 legacy bookings/);
    const state = (await booking.getSeats("owner")).seats;
    assert.equal(state.filter((seat) => seat.state === "available").length, 28);
    assert.deepEqual(
      state.filter((seat) => seat.state === "booked").map((seat) => seat.id),
      ["A7", "C2"]
    );
    assert.deepEqual(await demoShows.findOne({ _id: "unrelated-show" }), {
      _id: "unrelated-show",
      metadata: "preserve",
    });
  } finally {
    await demo.dropDatabase();
  }
});
