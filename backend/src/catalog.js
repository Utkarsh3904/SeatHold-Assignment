// Reads the supplied seat export and reports catalog repairs or invalid records.
import { readFile } from "node:fs/promises";
import { SEATS_PER_ROW, ROWS } from "../../shared/seating.js";

export const defaultSeatsFile = new URL("../../seats.json", import.meta.url);
const validId = /^[A-D][1-8]$/;

// Trims and uppercases seat labels for consistent matching.
function normalize(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : value;
}

// Reads a positive price from a number or rupee string.
function positivePrice(value) {
  const text = typeof value === "string" ? value.trim() : null;
  const number =
    text !== null && /^(?:₹\s*)?\d+(?:\.\d+)?$/.test(text)
      ? Number(text.replace(/^₹\s*/, ""))
      : value;
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

// Converts a numeric seat label from text to a number.
function seatNumber(value) {
  return typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
}

// Flattens the legacy row export and supplies row prices for repairs.
function* legacyRecords(rows, issues) {
  for (const [index, group] of rows.entries()) {
    const row = normalize(group?.row);
    const label = "Row " + (row || "#" + (index + 1));
    if (!ROWS.includes(row)) {
      const ids = Array.isArray(group?.seats) ? group.seats.map((seat) => seat?.id).join(", ") : "";
      issues.push(
        label + ": outside the theatre layout. Skipped" + (ids ? " " + ids : " the row") + "."
      );
      continue;
    }
    if (!Array.isArray(group.seats)) {
      issues.push(label + ": missing seat records. Skipped.");
      continue;
    }
    if (group.seatCount !== SEATS_PER_ROW || group.seats.length !== group.seatCount) {
      issues.push(
        label +
          ": declared " +
          group.seatCount +
          " seats, found " +
          group.seats.length +
          " records. Checked each record against the eight-seat layout."
      );
    }

    const paise = positivePrice(group.basePricePaise);
    const rupees = positivePrice(group.basePrice);
    const basePrice = rupees ?? (paise === undefined ? undefined : paise / 100);
    if (basePrice === undefined) issues.push(label + ": missing or invalid base price.");
    else if (typeof group.basePrice === "string")
      issues.push(label + ": parsed the text base price as ₹" + basePrice + ".");
    else if (rupees === undefined)
      issues.push(label + ": converted " + paise + " paise to ₹" + basePrice + ".");

    for (const [position, record] of group.seats.entries()) {
      yield { record, row, basePrice, label: label + ", record " + (position + 1), legacy: true };
    }
  }
}

// Validates seats, merges duplicates, and preserves historical sales.
export function cleanCatalog(input, now = Date.now()) {
  const seats = new Map();
  const issues = [];
  const disputedSales = new Set();
  let records;
  if (Array.isArray(input)) {
    records = input.map((record, index) => ({
      record,
      row: record?.row,
      label: "Record " + (index + 1),
    }));
  } else if (Array.isArray(input?.rows)) {
    records = legacyRecords(input.rows, issues);
  } else {
    issues.push(
      "The file must contain a rows array or a flat seat array. No records were imported."
    );
    records = [];
  }

  for (const { record, row: inputRow, basePrice, label, legacy } of records) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      issues.push(label + ": invalid seat record. Skipped.");
      continue;
    }
    const row = normalize(inputRow);
    const rawNumber = legacy ? record.seat : record.number;
    const number = seatNumber(rawNumber);
    const validPosition =
      ROWS.includes(row) && Number.isInteger(number) && number >= 1 && number <= SEATS_PER_ROW;
    const derived = validPosition && record.id == null;
    const spelling = derived ? row + number : normalize(record.id);
    const id =
      typeof spelling === "string" ? spelling.replace(/^([A-D])-([1-8])$/, "$1$2") : spelling;
    const status = normalize(record.status ?? (legacy ? "" : "AVAILABLE"));
    const location = label + " (" + JSON.stringify(record.id ?? null) + ")";
    const repairs = [];

    if (!validPosition || typeof id !== "string" || !validId.test(id)) {
      issues.push(location + ": invalid or missing ID, row, or seat number. Skipped.");
      continue;
    }
    if (id !== row + number) {
      issues.push(location + ": ID disagrees with its row or seat number. Skipped.");
      if (status === "SOLD" && id.endsWith(String(number))) disputedSales.add(id);
      continue;
    }
    if (derived) repairs.push("id derived as " + id);
    else if (id !== record.id || row !== inputRow) repairs.push("normalized ID or row spelling");
    if (number !== rawNumber) repairs.push("converted text seat number to an integer");

    let price = positivePrice(record.price);
    if (price === undefined) {
      price = basePrice;
      if (price === undefined) {
        issues.push(
          location + ": " + (record.price == null ? "missing" : "invalid") + " price. Skipped."
        );
        continue;
      }
      if (Object.hasOwn(record, "price"))
        repairs.push("replaced invalid price with row base price ₹" + price);
    } else if (typeof record.price === "string") {
      repairs.push("parsed text price as ₹" + price);
    }

    const seat = { id, row, number, price };
    if (status === "SOLD") seat.initialState = "booked";
    else if (status === "BROKEN") seat.initialState = "unavailable";
    else if (status === "HOLD") {
      const expiry = Date.parse(record.holdExpiresAt);
      if (Number.isFinite(expiry) && expiry <= now) repairs.push("released an expired legacy hold");
      else {
        seat.initialState = "unavailable";
        repairs.push("blocked a legacy hold with no transferable owner");
      }
    } else if (status !== "AVAILABLE") {
      seat.initialState = "unavailable";
      repairs.push("blocked an unknown or missing status");
    }

    const previous = seats.get(id);
    if (previous) {
      if (seat.initialState === "booked" || (!previous.initialState && seat.initialState)) {
        previous.initialState = seat.initialState;
      }
      let detail = "duplicate; kept the first valid price and preserved any blocked or sold status";
      if (previous.price !== price)
        detail += " (₹" + previous.price + " instead of ₹" + price + ")";
      issues.push(location + ": " + [...repairs, detail].join(", ") + ".");
      continue;
    }

    if (repairs.length) issues.push(location + ": " + repairs.join(", ") + ".");
    if (status === "BROKEN") issues.push(location + ": broken seat. Blocked sales.");
    if (status === "SOLD") issues.push(location + ": legacy sale. Preserved as booked.");
    seats.set(id, seat);
  }

  for (const id of disputedSales) {
    const seat = seats.get(id);
    if (seat && !seat.initialState) {
      seat.initialState = "booked";
      issues.push(
        id +
          ": available record conflicts with a misplaced sold record. Kept the canonical price and marked it booked."
      );
    }
  }

  const missing = ROWS.flatMap((row) =>
    Array.from({ length: SEATS_PER_ROW }, (_, index) => row + (index + 1))
  ).filter((id) => !seats.has(id));
  if (missing.length)
    issues.push("No valid record for " + missing.join(", ") + ". These seats cannot be sold.");
  return {
    seats: [...seats.values()].sort((left, right) => left.id.localeCompare(right.id)),
    issues,
  };
}

// Loads the JSON seed and reports errors without inventing seats.
export async function loadCatalog(file = process.env.SEATS_FILE || defaultSeatsFile) {
  let records;
  try {
    records = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    const { seats, issues } = cleanCatalog([]);
    return {
      seats,
      issues: ["Could not read seat data (" + error.message + "). Sales are disabled.", ...issues],
    };
  }
  return cleanCatalog(records);
}
