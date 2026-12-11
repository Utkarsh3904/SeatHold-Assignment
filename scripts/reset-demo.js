import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { SHOW_ID } from "../backend/src/booking.js";
import { loadCatalog } from "../backend/src/catalog.js";

const [database] = process.argv.slice(2);
if (!/^seathold_demo(?:_[a-z0-9]+)*$/.test(database ?? "") || process.argv.length !== 3) {
  console.error("Usage: npm run seed:reset -- seathold_demo");
  console.error("Choose an explicit demo database name, such as seathold_demo or seathold_demo_2.");
  process.exit(1);
}

const client = new MongoClient(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017", {
  serverSelectionTimeoutMS: 5000,
  writeConcern: { w: "majority", j: true },
});

try {
  const { seats } = await loadCatalog();
  if (!seats.length)
    throw new Error("The seat catalog contains no valid records. Check seats.json or SEATS_FILE.");

  const shows = client.db(database).collection("shows");
  await shows.updateOne(
    { _id: SHOW_ID },
    [
      {
        $set: {
          version: { $add: [{ $ifNull: ["$version", 0] }, 1] },
          holds: [],
          holdKey: randomBytes(32).toString("base64url"),
          legacyHoldOwners: [],
          updatedAt: "$$NOW",
        },
      },
    ],
    { upsert: true }
  );

  const available = seats.filter((seat) => !seat.initialState).length;
  const booked = seats.filter((seat) => seat.initialState === "booked").length;
  console.log(
    "Reset " +
      database +
      ". Seed inventory: " +
      available +
      " available seats, " +
      booked +
      " legacy bookings."
  );
} catch (error) {
  console.error("Could not reset the demo show:", error.message);
  process.exitCode = 1;
} finally {
  await client.close();
}
