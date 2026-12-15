// Starts the catalog, database, and HTTP server for SeatHold.
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { createBookingService } from "./booking.js";
import { loadCatalog } from "./catalog.js";
import { openDatabase } from "./database.js";

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
let connection;

try {
  const { seats, issues } = await loadCatalog();
  for (const issue of issues) console.warn("[seats.json]", issue);
  connection = await openDatabase(process.env.MONGODB_URI);
  const collection = connection.client.db(process.env.MONGODB_DB || "seathold").collection("shows");
  const booking = createBookingService(collection, seats);
  await booking.initialize();

  const frontendDir = fileURLToPath(new URL("../../frontend/dist", import.meta.url));
  const server = await new Promise((resolve, reject) => {
    const listener = createApp(booking, frontendDir).listen(port, host);
    listener.once("listening", () => resolve(listener));
    listener.once("error", reject);
  });

  console.log("SeatHold is listening on port " + server.address().port);
  console.log("Open http://127.0.0.1:" + server.address().port);
  // Stops accepting requests and closes the database connection.
  function shutdown() {
    server.close(async () => {
      await connection.close();
    });
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
} catch (error) {
  console.error(
    "SeatHold could not start.",
    connection ? error.code || "Check the database and port." : error.message
  );
  await connection?.close();
  process.exitCode = 1;
}
