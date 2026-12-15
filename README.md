# SeatHold

A small booking app for a single 32-position theatre show. React renders the seat map, Express serves the four booking endpoints, and MongoDB stores holds and bookings.

## Quick Start

### Run from a fresh clone

Use Node.js 22.12 or newer and npm. From the project root, run:

```sh
npm install
npm start
```

Open [SeatHold on port 3000](http://127.0.0.1:3000). `npm start` builds the frontend and starts the API. With no `MONGODB_URI`, the app tries local MongoDB on port 27017 for about two seconds. If it cannot connect, it starts an embedded standalone MongoDB that saves bookings in `.data/mongo`. The first install or startup may need internet access to download the MongoDB binary.

### Run with Docker

Run `docker compose up` from the project root and open [SeatHold on port 3000](http://127.0.0.1:3000). The Compose volume preserves the embedded database. This path has not been tested end to end with Docker.

### Use your own MongoDB or Atlas

Set `MONGODB_URI` in your shell and optionally set `MONGODB_DB` to override `seathold`. Then run `npm install` and `npm start`. A configured URI takes priority over the other database options. If that connection fails, the app reports an error and exits. You can also put these settings in a private root `.env` file, which is ignored by Git.

For frontend development, run `npm run server` and `npm run dev` in separate terminals. Vite proxies requests to port 3000 by default. Set `API_TARGET` when starting Vite if the API uses a different port.

To book with the keyboard, press Tab to enter the seat map. Use the arrow keys to move and Space or Enter to select a seat. Tab to **Hold seats** and activate it with Space or Enter. Once the hold succeeds, focus moves to **Confirm**.

### Resetting the data

#### Embedded database

Stop SeatHold and delete the `.data` folder from the project root. Run `npm start` again to begin with the seed inventory.

#### Docker volume

For a disposable demo, run `docker compose down -v` to delete the data volume, then `docker compose up` to start fresh.

#### Local MongoDB or Atlas

For a separate demo, set `MONGODB_DB=seathold_demo` in `.env` and restart. To clear that demo, run `npm run seed:reset -- seathold_demo` from the project root using the same MongoDB connection. The reset clears app-created holds and bookings. With the supplied seed, A7 and C2 start booked and B6 and B8 remain disabled.

To clear the `seathold` database instead, run `npm run seed:reset -- seathold --confirm`. This deletes the show's app-created holds and bookings on the configured MongoDB server. The command requires an explicit database name and refuses to reset `seathold` without `--confirm`.

## Tests

```sh
npm test
npm run test:integration
npm run race
npm run audit:data
```

- `npm test` covers the lonely-seat rule and catalog cleanup without a database.
- `npm run test:integration` uses `MONGODB_URI` or a running MongoDB on port 27017. It tests the real Express endpoints, including concurrent requests across two API instances, all-or-nothing holds, expiry, API restarts, repeat confirmation, and the supplied seed. It creates and removes its own test databases.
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

- `backend/src/database.js` selects a configured, local, or embedded MongoDB connection.
- `backend/src/catalog.js` imports and validates the seed. See [DATA_ISSUES.md](DATA_ISSUES.md).
- `backend/src/booking.js` applies the booking rules and commits changes in MongoDB. See [DECISIONS.md](DECISIONS.md).
- `shared/seating.js` holds the shared seating and timing settings. `shared/lonely-seats.js` implements the lonely-seat rule for both the API and UI.
- `frontend/src/` contains the React map, controls, polling, and countdown.
- `seats.json` is the supplied seat export that the catalog validates.
- `package.json` defines dependencies and npm commands. `package-lock.json` pins the resolved dependency versions.
- `frontend/public/cinema-glasses.png` is the SeatHold logo and browser tab icon.
- `backend/test/` contains the automated checks. `scripts/` contains the race, seed audit, and reset commands. See the AI usage disclosure for how AI was used.

For a two-browser demo on a fresh database, hold C3 in one browser and watch it update in the other. Confirm the hold and show the booking remains after restarting the API. To demonstrate the lonely-seat warning, select D3 and D5 on a fresh row D. This leaves D4 alone. A small live-change exercise is to edit the hold duration in `shared/seating.js` and rerun the integration suite.

## Known limits

- The app serves one show. The supplied seed makes A5 alone ineligible because holding it would leave A6 isolated beside booked A7. The real-seed race holds A5 and A6 together.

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
| 8. Deliverables    | Source, documentation, automated tests, and the race script are included.                                                                          |
| 9. AI disclosure   | The disclosure describes the tools, corrections, and applicant contributions.                                                                      |
| 10. Follow-up      | The two-browser demo and a small rule change above exercise the areas the interview covers.                                                        |
