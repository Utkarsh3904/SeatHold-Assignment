# AI Usage

This file was drafted with AI help and then edited by me. It only describes things that actually happened during this project.

## 1. Which AI tools I used, and for what

- **Claude** helped me read the assignment, reason through the three open decisions, plan the seat-data cleanup, and write prompts for the coding agent.
- **Codex** implemented the backend, frontend, tests and docs from those prompts. I tested the app in two browsers, and asked Codex to audit its own work twice: once against the real seat data, and once against the whole PDF.
- **OpenAI image generation** created the grayscale cinema-glasses logo from the design I described. [Delete this line if it is not true.]

## 2. Where the AI was wrong or incomplete

### It dropped two valid seats
The first audit showed only **28 seats** and only A7 booked, while my plan expected 30 seats with two booked. The gap came from two seats:

- **D6** has `id: null` in the file, but its row (D) and seat number (6) identify it. Codex rejected the whole record, so a real seat disappeared.
- **C2** appears twice: once normally in row C, and once as a stray record marked "sold" inside row B. Codex discarded the stray record and hid C2 completely. That was safe, but not accurate: if two records disagree, the safer "sold" status should win, so the seat can never be sold twice.

Nothing crashed and the screen looked fine, so only the numbers revealed it. I asked Codex to derive D6 from its row and number, and to keep C2's ₹300 price while letting the sold status win. The corrected API returns **30 seats, with A7 and C2 booked and D6 available at ₹200**.

### A passing concurrency test that was too easy
The first race test (50 people holding A5) passed, but only on a clean test layout. In the real data A7 starts booked, so holding A5 alone would leave A6 stranded, and the lonely-seat rule rejects it. A green test therefore did not prove the rule works on the supplied data. The standalone race script now sends 50 requests for **A5 and A6 together** on the real seed, and the result is one successful hold and 49 conflicts.

### It invented data, and misread the file format
I had not given Codex the real `seats.json` at first, so it built on its own demo data instead of asking for the file. When I supplied the real file, the audit showed that the PDF's sample was a flat list, but the real export is grouped by row. The importer was rewritten and tested against the actual file.

### It skipped the reset command
My plan included a way to reset the demo data. Codex did not create it, and I only noticed when I asked how to clear a fully booked demo. Codex then added a terminal-only reset that requires an explicit demo database name, so it cannot wipe the main database by accident.

### What the final strict audit found
A last audit against the PDF found two real gaps. The API returned "unavailable" placeholders as if they were seats, although the PDF only allows available, held or booked. Also, cancelling someone else's hold returned 204 once that hold had expired. The API now returns only the three allowed statuses, and cancelling someone else's hold gives 403 even after expiry.

### Setup issue (not an AI mistake)
When I moved to MongoDB Atlas, the connection failed because the cluster hostname in the connection string was incomplete. A DNS check showed it, and Codex corrected it and confirmed the connection without printing the password. [Edit this if the AI was actually the cause.]

**What I learned:** the AI can fill gaps with fake data, skip things I asked for, silently drop valid records, and write tests that only pass in an easy setup. Comparing its numbers with the real data and the PDF caught each of these. A passing test suite alone was not enough.

## 3. What I did myself, and why

- I went through the supplied `seats.json` and the audit results myself, and used the gap between the expected and actual seat counts to find the D6 and C2 problems. [Be ready to explain every anomaly in the file in your own words.]
- I tested the app by hand in two browsers: holding, confirming, the lonely-seat warning, expiry, and double-clicking Confirm.
- I asked for the keyboard behaviour to be made usable: arrow keys move between seats, Space or Enter selects a seat, and an on-screen guide explains the booking flow.
- I chose the look: the grayscale glasses logo, the black and charcoal theme, muted gold for selection, and green for holds and the Confirm button, so each state is easy to recognise.
- **One change I wrote by hand:** [Add one real thing you edited yourself in the code, for example the wording of the keyboard guide, a colour in the CSS, or a message text, and why you changed it.]

## 4. Known limits

- Bookings persist in MongoDB, as the assignment asks. For a fresh demo I can select a new database with `MONGODB_DB`, or run `npm run seed:reset -- seathold_demo`. The public booking page has no reset control, because any user could then wipe other people's bookings.
- B6 and B8 are drawn as disabled positions on the seat map. For the lonely-seat rule, only held or booked neighbours and row ends count as boundaries. [Check that this matches the code, the README and DATA_ISSUES.md.]
- A5 on its own is rejected on the supplied data, because it would leave A6 alone next to the sold A7. The concurrency rule is tested with the clean-layout A5 test and with the real-seed A5 + A6 race.
- Docker: the compose file is included but was not run end to end. [Remove this if you have since tested it.]
