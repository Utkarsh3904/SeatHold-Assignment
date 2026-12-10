import { fileURLToPath } from "node:url";
import { MongoClient } from "mongodb";
import { createApp } from "./app.js";
import { createBookingService } from "./booking.js";
import { loadCatalog } from "./catalog.js";

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
const client = new MongoClient(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017", {
  serverSelectionTimeoutMS: 5000,
  writeConcern: { w: "majority", j: true },
});

try {
  const { seats, issues } = await loadCatalog();
  for (const issue of issues) console.warn("[seats.json]", issue);
  const collection = client.db(process.env.MONGODB_DB || "seathold").collection("shows");
  const booking = createBookingService(collection, seats);
  await booking.initialize();

  const frontendDir = fileURLToPath(new URL("../../frontend/dist", import.meta.url));
  const server = await new Promise((resolve, reject) => {
    const listener = createApp(booking, frontendDir).listen(port, host);
    listener.once("listening", () => resolve(listener));
    listener.once("error", reject);
  });

  console.log("SeatHold is listening on port " + server.address().port);
  function shutdown() {
    server.close(async () => {
      await client.close();
    });
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch (error) {
  console.error("SeatHold could not start.", error.message);
  await client.close();
  process.exitCode = 1;
}
