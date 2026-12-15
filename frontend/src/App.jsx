// Renders the seat map, selection summary, and booking controls.
import { findNewLonelySeats } from "../../shared/lonely-seats.js";
import { useEffect, useRef, useState } from "react";
import { ROWS, SEATS_PER_ROW, MAX_SEATS } from "../../shared/seating.js";
import { useBooking } from "./useBooking.js";

const numbers = Array.from({ length: SEATS_PER_ROW }, (_, index) => index + 1);
const seatStyles = [
  ["available", "Available"],
  ["selected", "Selected"],
  ["mine", "Held by you"],
  ["held", "Held by someone else"],
  ["booked", "Booked"],
  ["unavailable", "Unavailable"],
];
const stateLabels = Object.fromEntries(seatStyles);
const directions = new Map([
  ["ArrowLeft", [0, -1]],
  ["ArrowRight", [0, 1]],
  ["ArrowUp", [-1, 0]],
  ["ArrowDown", [1, 0]],
]);

// Displays each seat and manages keyboard focus within the grid.
function SeatGrid({ seats, selected, hold, pending, toggleSeat }) {
  const seatButtons = useRef(new Map());
  const [focusedSeat, setFocusedSeat] = useState(null);
  const byId = new Map(seats?.map((seat) => [seat.id, seat]));
  const enabledSeats = new Set();
  if (!pending && !hold) {
    for (const id of selected) enabledSeats.add(id);
    if (selected.length < MAX_SEATS) {
      for (const seat of byId.values()) {
        if (seat.state === "available") enabledSeats.add(seat.id);
      }
    }
  }
  const tabSeat = enabledSeats.has(focusedSeat) ? focusedSeat : enabledSeats.values().next().value;

  // Moves with the arrow keys and skips seats that cannot be focused.
  function moveFocus(event, row, number) {
    const direction = directions.get(event.key);
    if (!direction || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();

    const [rowStep, seatStep] = direction;
    let nextRow = ROWS.indexOf(row) + rowStep;
    let nextSeat = number + seatStep;
    while (nextRow >= 0 && nextRow < ROWS.length && nextSeat >= 1 && nextSeat <= SEATS_PER_ROW) {
      const id = ROWS[nextRow] + nextSeat;
      if (enabledSeats.has(id)) {
        seatButtons.current.get(id)?.focus();
        return;
      }
      nextRow += rowStep;
      nextSeat += seatStep;
    }
  }

  return (
    <div
      className="seat-map"
      role="group"
      aria-label="Theatre seat map"
      aria-describedby="keyboard-guide"
    >
      <div className="screen">
        <span>SCREEN</span>
      </div>
      <div className="seating">
        <div className="seat-row column-numbers" aria-hidden="true">
          <span />
          {numbers.map((number) => (
            <span key={number}>{number}</span>
          ))}
        </div>
        {ROWS.map((row) => (
          <div className="seat-row" role="group" aria-label={"Row " + row} key={row}>
            <span className="row-letter" aria-hidden="true">
              {row}
            </span>
            {numbers.map((number) => {
              const id = row + number;
              const seat = byId.get(id);
              const isSelected = selected.includes(id);
              let state = seat?.state || "unavailable";
              if (seat?.heldByMe) state = "mine";
              if (state === "available" && isSelected) state = "selected";
              return (
                <button
                  type="button"
                  key={id}
                  className={"seat seat--" + state}
                  ref={(button) => {
                    if (button) seatButtons.current.set(id, button);
                    else seatButtons.current.delete(id);
                  }}
                  data-seat-id={id}
                  aria-label={"Seat " + id + ", " + stateLabels[state]}
                  aria-pressed={
                    state === "available" || state === "selected" ? isSelected : undefined
                  }
                  disabled={!enabledSeats.has(id)}
                  tabIndex={id === tabSeat ? 0 : -1}
                  onFocus={() => setFocusedSeat(id)}
                  onKeyDown={(event) => moveFocus(event, row, number)}
                  onClick={() => toggleSeat(id)}
                >
                  {id}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <ul className="legend" aria-label="Seat status legend">
        {seatStyles.map(([state, label]) => (
          <li key={state}>
            <span aria-hidden="true" className={"swatch seat--" + state} />
            {label}
          </li>
        ))}
      </ul>
      <p className="keyboard-guide" id="keyboard-guide">
        <strong>Keyboard controls</strong>
        <br />
        Press <kbd>Tab</kbd> to enter the seat map. Use the arrow keys to move and <kbd>Space</kbd>{" "}
        or <kbd>Enter</kbd> to select or deselect. Press <kbd>Tab</kbd> to reach Hold seats, then{" "}
        <kbd>Space</kbd> or <kbd>Enter</kbd> to hold and confirm.
      </p>
    </div>
  );
}

// Formats the time remaining as minutes and seconds.
function formatTime(milliseconds) {
  const seconds = Math.ceil(milliseconds / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

// Connects booking state to the map, messages, and action buttons.
export function App() {
  const booking = useBooking();
  const { seats, selected, hold, remaining, pending, offline, notice } = booking;
  const primaryButton = useRef(null);
  const focusAfterHold = useRef(false);
  const available =
    seats?.filter((seat) => seat.state === "available").map((seat) => seat.id) || [];
  const taken =
    seats
      ?.filter((seat) => seat.state === "held" || seat.state === "booked")
      .map((seat) => seat.id) || [];
  const lonely = selected.every((id) => available.includes(id))
    ? findNewLonelySeats(available, taken, selected)
    : [];
  const warning =
    lonely.length > 0
      ? "This would leave " +
        (lonely.length === 1 ? "seat " : "seats ") +
        lonely.join(", ") +
        " alone."
      : "";
  const chosen = hold?.seatIds || [...selected].sort();

  // Moves keyboard focus to Confirm after a hold succeeds.
  useEffect(() => {
    if (!pending && focusAfterHold.current) {
      focusAfterHold.current = false;
      primaryButton.current?.focus();
    }
  }, [hold, pending]);

  // Starts the hold and records whether to move keyboard focus afterward.
  function handleHold(event) {
    focusAfterHold.current = event.detail === 0;
    booking.createHold();
  }

  return (
    <>
      <header className="site-header">
        <div className="wordmark">
          <img className="brand-mark" src="/cinema-glasses.png" alt="" width="56" height="32" />
          SeatHold
        </div>
      </header>
      <main>
        <h1>Choose your seats</h1>
        <p className="intro">Select up to four seats. Your hold lasts two minutes.</p>
        <div className="booking-layout">
          <SeatGrid {...booking} />
          <section className="summary" aria-label="Booking summary">
            <h2>{hold ? "Your hold" : "Your selection"}</h2>
            <div className="selection" aria-live="polite">
              {chosen.length ? (
                <ul className="seat-tags" aria-label="Chosen seats">
                  {chosen.map((id) => (
                    <li key={id}>{id}</li>
                  ))}
                </ul>
              ) : (
                <p>{seats || offline ? "Choose seats from the map." : "Loading seats…"}</p>
              )}
            </div>
            {hold && (
              <div className="hold-time" role="timer" aria-label="Time left to confirm">
                {formatTime(remaining)} left
              </div>
            )}
            <div className="feedback" aria-live="polite">
              {offline && <p className="warning">Can't connect to the server.</p>}
              {notice && <p>{notice}</p>}
              {warning && <p className="warning">{warning}</p>}
            </div>
            {hold ? (
              <>
                <button
                  ref={primaryButton}
                  className="primary primary--confirm"
                  onClick={booking.confirmHold}
                  disabled={pending || remaining <= 0}
                >
                  Confirm
                </button>
                <button className="secondary" onClick={booking.cancelHold} disabled={pending}>
                  Cancel hold
                </button>
              </>
            ) : (
              <button
                ref={primaryButton}
                className="primary"
                onClick={handleHold}
                disabled={pending || !selected.length || lonely.length > 0}
              >
                Hold seats
              </button>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
