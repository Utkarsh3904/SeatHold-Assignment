// Checks the lonely-seat rule and catalog cleanup without a database.
import assert from "node:assert/strict";
import test from "node:test";
import { findNewLonelySeats } from "../../shared/lonely-seats.js";
import { cleanCatalog, loadCatalog } from "../src/catalog.js";

const rowA = Array.from({ length: 8 }, (_, index) => "A" + (index + 1));

test("the PDF example rejects A3 and accepts A2 or A2 plus A3", () => {
  const available = rowA.slice(1);
  assert.deepEqual(findNewLonelySeats(available, ["A1"], ["A3"]), ["A2"]);
  assert.deepEqual(findNewLonelySeats(available, ["A1"], ["A2"]), []);
  assert.deepEqual(findNewLonelySeats(available, ["A1"], ["A2", "A3"]), []);
});

test("both row ends count and the rule never wraps into a different row", () => {
  assert.deepEqual(findNewLonelySeats([...rowA, "B1", "B2"], [], ["A2", "A7"]), ["A1", "A8"]);
  assert.deepEqual(findNewLonelySeats([...rowA, "B1", "B2"], [], ["A8"]), []);
});

test("an existing lonely seat does not invalidate a different selection", () => {
  assert.deepEqual(
    findNewLonelySeats(["A1", "A4", "A5", "A6"], ["A2", "A3", "A7", "A8"], ["A4"]),
    []
  );
});

test("every choice of three from the last four contiguous seats leaves a gap", () => {
  const available = ["A3", "A4", "A5", "A6"];
  for (const freeSeat of available) {
    assert.deepEqual(
      findNewLonelySeats(
        available,
        ["A1", "A2", "A7", "A8"],
        available.filter((id) => id !== freeSeat)
      ),
      [freeSeat]
    );
  }
});

test("a missing or unusable position is different from a held or booked neighbor", () => {
  const available = ["B1", "B2", "B3", "B4", "B5", "B7"];
  assert.deepEqual(findNewLonelySeats(available, [], ["B4"]), []);
  assert.deepEqual(findNewLonelySeats(available, ["B6"], ["B4"]), ["B5"]);
});

test("catalog repairs safe values and skips duplicate or unsafe records", () => {
  const { seats, issues } = cleanCatalog([
    { id: " a1 ", row: "a", number: 1, price: "500" },
    { id: "A1", row: "A", number: 1, price: 900 },
    { id: "A2", row: "A", number: 2, price: -500 },
    { id: "A3", row: "A", number: 3 },
    { id: "A4", row: "A", number: 7, price: 500 },
    { id: "E1", row: "E", number: 1, price: 500 },
    { id: "A9", row: "A", number: 9, price: 500 },
    null,
  ]);
  assert.deepEqual(seats, [{ id: "A1", row: "A", number: 1, price: 500 }]);
  for (const problem of [
    "duplicate",
    "invalid price",
    "missing price",
    "disagrees",
    "invalid or missing ID",
    "invalid seat record",
  ]) {
    assert.ok(
      issues.some((issue) => issue.includes(problem)),
      problem
    );
  }
});

test("an unreadable file produces no sellable seats and an actionable message", async () => {
  const { seats, issues } = await loadCatalog(new URL("./missing-seats.json", import.meta.url));
  assert.deepEqual(seats, []);
  assert.match(issues[0], /Could not read seat data/);
});

test("seat ID repair requires valid coordinates and a stray sale cannot create a seat", () => {
  const { seats, issues } = cleanCatalog({
    rows: [
      {
        row: "A",
        basePrice: 500,
        seatCount: 8,
        seats: [
          { seat: "1", status: "AVAILABLE" },
          { id: null, seat: 9, status: "AVAILABLE" },
          { id: "B2", seat: 2, status: "SOLD" },
          { id: "B3", seat: 4, status: "SOLD" },
        ],
      },
      {
        row: "B",
        basePrice: 400,
        seatCount: 8,
        seats: [{ id: "B3", seat: 3, status: "AVAILABLE" }],
      },
    ],
  });
  assert.deepEqual(seats, [
    { id: "A1", row: "A", number: 1, price: 500 },
    { id: "B3", row: "B", number: 3, price: 400 },
  ]);
  assert.ok(issues.some((issue) => issue.includes("id derived as A1")));
});
