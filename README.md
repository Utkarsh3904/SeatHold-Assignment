# SeatHold

A small booking app for a single 32-position theatre show. React renders the seat map, Express serves the four booking endpoints, and MongoDB stores holds and bookings.

## Run locally

Use Node.js 22.12 or newer, npm, and a running MongoDB server. By default, SeatHold runs at `http://127.0.0.1:3000` and uses the `seathold` database on `mongodb://127.0.0.1:27017`. For Atlas or custom settings, create a root `.env` and set `MONGODB_URI` and `MONGODB_DB`. Optional settings are `HOST`, `PORT`, and `SEATS_FILE`.

```sh
npm ci
npm run build
npm start
```

Open [localhost:3000](http://localhost:3000). For frontend development, run `npm run server` and `npm run dev` in separate terminals. Vite proxies requests to port 3000 by default. Set `API_TARGET` when starting Vite if the API uses a different port.

To book with the keyboard, press Tab to enter the seat map. Use the arrow keys to move and Space or Enter to select a seat. Tab to **Hold seats** and activate it with Space or Enter. Once the hold succeeds, focus moves to **Confirm**.

### Resetting the data

#### Switch to a new database

The root `.env` configures MongoDB with `MONGODB_URI` and selects the database with `MONGODB_DB`. Restarting with the same database preserves bookings. To start a separate demo, set `MONGODB_DB=seathold_demo` in the root `.env` and restart the app.

#### Reset the demo show

Run `npm run seed:reset -- seathold_demo` from the repository root. Use the same demo database name that the app is using. This clears all app-created holds and bookings for the demo show and keeps the supplied seat catalog. With the bundled seed, A7 and C2 remain booked and B6 and B8 remain disabled.

## Tests

```sh
npm test
npm run test:integration
npm run race
npm run audit:data
```

- `npm test` covers the lonely-seat rule and catalog cleanup without a database.
- `npm run test:integration` uses the configured MongoDB URI to test the real Express endpoints, including concurrent requests across two API instances, all-or-nothing holds, expiry, API restarts, repeat confirmation, and the supplied seed. It creates and removes its own test database.
- `npm run race` needs a running app. On a fresh database, it races 50 unique users for A5 and A6 together and releases the winning hold. This lets the race include A5 on the supplied seed, where holding A5 alone would leave A6 alone beside booked A7. Pass another eligible seat or comma-separated group with `npm run race -- http://localhost:3000 D5 50`. The integration suite also checks the PDF's A5-only example on a clean layout.
- `npm run audit:data` prints how the boot-time loader handles the supplied file. An optional file path can follow `--`.

## Formatting

Run `npm run format` to format the code and docs, or `npm run format:check` to check formatting. The supplied `seats.json` is excluded.

## Why two people cannot hold the same seat

The show has one MongoDB document containing its holds and confirmed bookings. The API reads the document, checks every requested seat and the lonely-seat rule, then writes the whole hold only if the document's version still matches. Each successful write increments that version. Two requests that read the same version cannot both write it. The other request rereads the latest state and either finds a conflict or tries again with its checks rerun.

A version can stay the same while a hold expires. The write also checks MongoDB's clock against the earliest active deadline used in the validation. If that deadline has passed, the API rereads and checks again. Seat reads and confirmation ignore expired holds even when the show has been idle. Holding and confirming multiple seats each use a single MongoDB write. [MongoDB write atomicity](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/)

## API

Send a nonempty `X-User-Id` header on every API request. The React app generates and saves its anonymous ID in `localStorage`. Use a different browser profile or private window to simulate a second person.

| Endpoint                       | Successful response                                                                                                                                    | Main errors                                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /seats`                   | 200 with the valid seat records, each `available`, `held`, or `booked`. The supplied file yields 30 records. An owned hold includes its ID and expiry. | 400 for a missing or invalid user ID.                                                                                            |
| `POST /holds`                  | 201 with `holdId` and `expiresAt`. Send JSON such as `{"seatIds":["C3","C4"]}`.                                                                        | 400 for invalid seat IDs or a new lonely seat. 409 for a held, booked, or blocked seat, or another active hold by the same user. |
| `POST /holds/{holdId}/confirm` | 200 with the booking ID, seats, and booking time. An owner's retry returns the original booking.                                                       | 403 for another user's hold. 410 for an expired, cancelled, or unknown hold.                                                     |
| `DELETE /holds/{holdId}`       | 204. The owner's active seats are released. An inactive hold belonging to the caller or an unknown ID is a no-op.                                      | 403 for another user's hold, including expired and cancelled holds.                                                              |

Errors have a JSON `error` message. `GET /seats` and successful hold creation include `X-Server-Time` for the countdown. The 32-position map labels omitted positions as unavailable. Only held seats, booked seats, and row ends count as boundaries for the lonely-seat rule. A seat that was already lonely does not invalidate a new request.

New hold IDs are opaque and signed with a key stored in MongoDB. Cancellation can still verify ownership after an expired hold is removed. The first startup after upgrading preserves ownership of legacy hold IDs that are still stored.

## Files and follow-up demo

- `backend/src/catalog.js` imports and validates the seed. See [DATA_ISSUES.md](DATA_ISSUES.md).
- `backend/src/booking.js` applies the booking rules and commits changes in MongoDB. See [DECISIONS.md](DECISIONS.md).
- `shared/seating.js` holds the shared seating and timing settings. `shared/lonely-seats.js` implements the lonely-seat rule for both the API and UI.
- `frontend/src/` contains the React map, controls, polling, and countdown.
- `backend/test/` and `scripts/race.js` provide the automated checks and race demo. See [AI_USAGE.md](AI_USAGE.md) for the development disclosure.

For a two-browser demo on a fresh database, hold C3 in one browser and watch it update in the other. Confirm the hold and show the booking remains after restarting the API. To demonstrate the lonely-seat warning, select D3 and D5 on a fresh row D. This leaves D4 alone. A small live-change exercise is to edit the hold duration in `shared/seating.js` and rerun the integration suite.

## Assignment coverage

| Section            | Implementation                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Scope and stack | One show using React, Express on Node.js, and MongoDB.                                                                                             |
| 2. Booking flow    | Four rows, one to four seats per request, two-minute holds, anonymous browser ID, and confirmation without payment.                                |
| 3. Backend         | Four exact API paths with ownership checks, atomic updates, and persistent bookings.                                                               |
| 4. Frontend        | Status legend, countdown, conflict and connection feedback, and polling every 2.5 seconds.                                                         |
| 5. Tricky rules    | Concurrent holds use MongoDB's conditional write. The shared rule detects newly isolated seats. The startup cleaner validates the supplied export. |
| 6. Bonuses         | Repeatable confirmation, server-based countdown, native keyboard controls.                                                                         |
| 7. Open questions  | Keep one active hold per user, reject every newly isolated seat, and keep the original deadline across restarts.                                   |
| 8. Deliverables    | Source, documentation, automated tests, and the race script are included. Repository publication is handled separately.                            |
| 9. AI disclosure   | The disclosure records what Codex did and the data-loader correction. The applicant's own code contribution is pending.                            |
| 10. Follow-up      | The two-browser demo and a small rule change above exercise the areas the interview covers.                                                        |
