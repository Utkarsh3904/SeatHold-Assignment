import express from "express";
import { BookingError } from "./booking.js";

export function createApp(booking, frontendDir) {
  const app = express();
  const api = express.Router();
  app.disable("x-powered-by");

  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    req.userId = req.get("X-User-Id")?.trim();
    if (!req.userId || req.userId.length > 128) {
      return next(new BookingError(400, "Send a valid X-User-Id header."));
    }
    next();
  });
  api.use(express.json({ limit: "8kb" }));

  api.get("/seats", async (req, res) => {
    const { seats, serverNow } = await booking.getSeats(req.userId);
    res.set("X-Server-Time", serverNow.toISOString()).json(seats);
  });

  api.post("/holds", async (req, res) => {
    const hold = await booking.createHold(req.userId, req.body?.seatIds);
    res.set("X-Server-Time", hold.serverNow.toISOString()).status(201).json({
      holdId: hold.holdId,
      expiresAt: hold.expiresAt,
    });
  });

  api.post("/holds/:holdId/confirm", async (req, res) => {
    res.json(await booking.confirmHold(req.userId, req.params.holdId));
  });

  api.delete("/holds/:holdId", async (req, res) => {
    await booking.cancelHold(req.userId, req.params.holdId);
    res.sendStatus(204);
  });

  app.use((req, res, next) => {
    // Keep the assignment's exact API paths alongside the built React app.
    if (req.path === "/seats" || req.path === "/holds" || req.path.startsWith("/holds/")) {
      return api(req, res, next);
    }
    next();
  });

  if (frontendDir) app.use(express.static(frontendDir));
  app.use((_req, res) => res.status(404).json({ error: "This endpoint does not exist." }));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof BookingError)
      return res.status(error.status).json({ error: error.message });
    if (error.type === "entity.parse.failed")
      return res.status(400).json({ error: "Send a valid JSON body." });
    if (error.type === "entity.too.large")
      return res.status(413).json({ error: "The request body is too large." });
    if (error instanceof URIError && error.status === 400) {
      return res.status(400).json({ error: "The request path contains invalid URL encoding." });
    }
    if (error.type === "charset.unsupported" || error.type === "encoding.unsupported") {
      return res.status(415).json({ error: "The request body uses an unsupported encoding." });
    }
    console.error(error);
    res.status(500).json({ error: "The server could not complete your request." });
  });
  return app;
}
