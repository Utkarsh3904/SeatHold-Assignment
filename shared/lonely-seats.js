// Checks for newly isolated seats using the same rule in the UI and API.
import { ROWS, SEATS_PER_ROW } from "./seating.js";

const layout = ROWS.map((row) =>
  Array.from({ length: SEATS_PER_ROW }, (_, index) => row + (index + 1))
);

// Only reject gaps created by this request. Blocked positions are not taken seats.
export function findNewLonelySeats(availableIds, takenIds, requestedIds) {
  const available = new Set(availableIds);
  const before = new Set(takenIds);
  const requested = new Set(requestedIds);
  const after = new Set([...before, ...requested]);

  // Checks whether both neighbors are occupied or outside the row.
  function isAlone(taken, row, index) {
    return (
      (index === 0 || taken.has(row[index - 1])) &&
      (index === row.length - 1 || taken.has(row[index + 1]))
    );
  }

  return layout.flatMap((row) =>
    row.filter(
      (id, index) =>
        available.has(id) &&
        !requested.has(id) &&
        isAlone(after, row, index) &&
        !isAlone(before, row, index)
    )
  );
}
