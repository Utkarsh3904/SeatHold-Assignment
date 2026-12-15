// Stores holds and bookings together in the MongoDB document for one show.
import { findNewLonelySeats } from "../../shared/lonely-seats.js";
import { randomBytes, randomUUID } from "node:crypto";
import { HOLD_MS, MAX_SEATS } from "../../shared/seating.js";
import { createHoldId, isForeignHoldId } from "./hold-id.js";

export const SHOW_ID = "main-show";

// Carries the HTTP status for a booking rule failure.
export class BookingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Indexes occupied seats by ID for quick lookup.
function occupiedSeats(holds) {
  return new Map(holds.flatMap((hold) => hold.seatIds.map((id) => [id, hold])));
}

// Builds booking operations from the seat catalog and show collection.
export function createBookingService(collection, catalog) {
  const seatsById = new Map(catalog.map((seat) => [seat.id, seat]));
  const canSell = new Set(catalog.filter((seat) => !seat.initialState).map((seat) => seat.id));
  const seatsInService = catalog.filter((seat) => seat.initialState !== "unavailable");
  const legacyBookings = seatsInService
    .filter((seat) => seat.initialState === "booked")
    .map((seat) => seat.id);

  // Keeps confirmed bookings and valid holds that have yet to expire.
  function activeHolds(show) {
    return show.holds.filter(
      (hold) =>
        hold.bookedAt ||
        (hold.expiresAt > show.serverNow && hold.seatIds.every((id) => canSell.has(id)))
    );
  }

  // Reads the show and MongoDB's current time in one query.
  async function readShow() {
    const show = await collection
      .aggregate([{ $match: { _id: SHOW_ID } }, { $set: { serverNow: "$$NOW" } }])
      .next();
    if (!show) throw new Error("Show has not been initialized.");
    return show;
  }

  // Applies a change only if the show version and hold deadlines still match.
  async function mutate(change) {
    // A retry rechecks ownership, availability and the lonely-seat rule from scratch.
    while (true) {
      const show = await readShow();
      const holds = activeHolds(show);
      const { result, nextHolds } = change(holds, show);
      if (!nextHolds) return result(show.serverNow);

      // A hold can expire without a write. Guard the snapshot's time as well as its version.
      // Only one writer can commit this version. Other writers reread and validate again.
      const filter = { _id: SHOW_ID, version: show.version };
      const expiryTimes = holds
        .filter((hold) => !hold.bookedAt)
        .map((hold) => hold.expiresAt.getTime());
      if (expiryTimes.length) {
        filter.$expr = { $lt: ["$$NOW", new Date(Math.min(...expiryTimes))] };
      }

      const saved = await collection.findOneAndUpdate(
        filter,
        [{ $set: { holds: nextHolds, version: { $add: ["$version", 1] }, updatedAt: "$$NOW" } }],
        { returnDocument: "after", projection: { version: 0 } }
      );

      if (saved) return result(saved.updatedAt, saved.holds);
    }
  }

  return {
    // Creates the show document and fills in missing fields on older documents.
    async initialize() {
      try {
        await collection.updateOne(
          { _id: SHOW_ID },
          [
            {
              $set: {
                version: { $ifNull: ["$version", 0] },
                holds: { $ifNull: ["$holds", []] },
                holdKey: { $ifNull: ["$holdKey", randomBytes(32).toString("base64url")] },
                // One-time migration of preexisting IDs so their ownership survives pruning too.
                legacyHoldOwners: {
                  $ifNull: [
                    "$legacyHoldOwners",
                    {
                      $map: {
                        input: { $ifNull: ["$holds", []] },
                        as: "hold",
                        in: { id: "$$hold.id", userId: "$$hold.userId" },
                      },
                    },
                  ],
                },
              },
            },
          ],
          { upsert: true }
        );
      } catch (error) {
        // Another instance may have inserted the same show during startup.
        if (error.code !== 11000) throw error;
      }
    },

    // Combines the catalog with live bookings and caller-specific hold details.
    async getSeats(userId) {
      const show = await readShow();
      const occupied = occupiedSeats(activeHolds(show));
      const seats = seatsInService.map(({ initialState, ...seat }) => {
        const hold = occupied.get(seat.id);
        if (initialState) return { ...seat, state: initialState };
        if (!hold) return { ...seat, state: "available" };
        if (hold.bookedAt) return { ...seat, state: "booked" };
        if (hold.userId !== userId) return { ...seat, state: "held", heldByMe: false };
        return {
          ...seat,
          state: "held",
          heldByMe: true,
          holdId: hold.id,
          expiresAt: hold.expiresAt,
        };
      });
      return { seats, serverNow: show.serverNow };
    },

    // Validates the request and reserves all requested seats together.
    async createHold(userId, seatIds) {
      if (!Array.isArray(seatIds) || seatIds.length < 1 || seatIds.length > MAX_SEATS) {
        throw new BookingError(400, "Select between 1 and " + MAX_SEATS + " seats.");
      }
      for (const id of seatIds) {
        if (typeof id !== "string" || !seatsById.has(id)) {
          throw new BookingError(400, "Every seat ID must match a seat in this show.");
        }
        if (seatsById.get(id).initialState === "unavailable") {
          throw new BookingError(409, "Seat " + id + " is unavailable for sale.");
        }
      }
      if (new Set(seatIds).size !== seatIds.length) {
        throw new BookingError(400, "Each seat can only be selected once.");
      }

      const nonce = randomUUID();
      return mutate((holds, show) => {
        if (holds.some((hold) => !hold.bookedAt && hold.userId === userId)) {
          throw new BookingError(
            409,
            "Confirm or cancel your current hold before holding more seats."
          );
        }
        const occupied = occupiedSeats(holds);
        for (const seatId of seatIds) {
          if (seatsById.get(seatId).initialState === "booked") {
            throw new BookingError(409, "Seat " + seatId + " is already booked.");
          }
          const existing = occupied.get(seatId);
          if (existing) {
            throw new BookingError(
              409,
              "Seat " + seatId + " is already " + (existing.bookedAt ? "booked." : "held.")
            );
          }
        }
        const available = [...canSell].filter((id) => !occupied.has(id));
        const taken = [...legacyBookings, ...[...occupied.keys()].filter((id) => canSell.has(id))];
        const lonely = findNewLonelySeats(available, taken, seatIds);
        if (lonely.length) {
          const label = lonely.length === 1 ? "seat " : "seats ";
          throw new BookingError(400, "This would leave " + label + lonely.join(", ") + " alone.");
        }

        const id = createHoldId(show.holdKey, nonce, userId);
        return {
          nextHolds: {
            $concatArrays: [
              { $literal: holds },
              [
                {
                  id: { $literal: id },
                  userId: { $literal: userId },
                  seatIds: { $literal: seatIds },
                  expiresAt: { $add: ["$$NOW", HOLD_MS] },
                },
              ],
            ],
          },
          // Returns the deadline written by MongoDB.
          result: (serverNow, savedHolds) => ({
            holdId: id,
            expiresAt: savedHolds.find((hold) => hold.id === id).expiresAt,
            serverNow,
          }),
        };
      });
    },

    // Books an owned hold and returns the same booking on retries.
    async confirmHold(userId, holdId) {
      return mutate((holds) => {
        const hold = holds.find((candidate) => candidate.id === holdId);
        if (!hold) throw new BookingError(410, "This hold has expired or is no longer active.");
        if (hold.userId !== userId)
          throw new BookingError(403, "This hold belongs to another user.");

        // Builds the response from either the new booking or an earlier confirmation.
        const result = (_serverNow, savedHolds) => {
          const booking = savedHolds
            ? savedHolds.find((candidate) => candidate.id === holdId)
            : hold;
          return {
            bookingId: booking.id,
            seatIds: booking.seatIds,
            bookedAt: booking.bookedAt,
          };
        };
        if (hold.bookedAt) return { result };

        const nextHolds = holds.map((candidate) =>
          candidate.id === holdId
            ? { $mergeObjects: [{ $literal: hold }, { bookedAt: "$$NOW" }] }
            : { $literal: candidate }
        );
        return { result, nextHolds };
      });
    },

    // Releases an owned, unconfirmed hold and allows repeat cancellations.
    async cancelHold(userId, holdId) {
      return mutate((holds, show) => {
        const hold = holds.find((candidate) => candidate.id === holdId);
        const result = () => undefined;
        const owner =
          hold?.userId ??
          show.legacyHoldOwners.find((candidate) => candidate.id === holdId)?.userId;
        if (
          owner === undefined ? isForeignHoldId(show.holdKey, holdId, userId) : owner !== userId
        ) {
          throw new BookingError(403, "This hold belongs to another user.");
        }
        if (!hold || hold.bookedAt) return { result };
        return {
          result,
          nextHolds: { $literal: holds.filter((candidate) => candidate.id !== holdId) },
        };
      });
    },
  };
}
