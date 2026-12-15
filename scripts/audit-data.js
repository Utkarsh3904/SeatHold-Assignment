// Checks the seat seed and prints how its records were handled.
import { loadCatalog } from "../backend/src/catalog.js";

const { seats, issues } = await loadCatalog(process.argv[2]);
console.log(
  seats.filter((seat) => !seat.initialState).length +
    " initially available, " +
    seats.filter((seat) => seat.initialState === "booked").length +
    " legacy bookings, " +
    seats.filter((seat) => seat.initialState === "unavailable").length +
    " blocked catalog seats."
);
for (const issue of issues) console.log("- " + issue);
