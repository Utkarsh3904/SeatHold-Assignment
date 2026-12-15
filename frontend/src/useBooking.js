// Keeps the React seat map, selection, and active hold in sync with the API.
import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_SEATS, POLL_INTERVAL_MS } from "../../shared/seating.js";
import { holdDeadline, request } from "./api.js";

const expiredMessage = "Your time ran out. The seats are free again.";

// Exposes booking state and actions to the UI.
export function useBooking() {
  const [seats, setSeats] = useState(null);
  const [selected, setSelected] = useState([]);
  const [hold, setHold] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [pending, setPending] = useState(false);
  const [offline, setOffline] = useState(false);
  const [notice, setNotice] = useState("");
  const currentHold = useRef(null);
  const inFlight = useRef(false);
  const refreshId = useRef(0);
  const refreshing = useRef(null);

  // Updates the active hold, its reference, and the countdown together.
  const updateHold = useCallback((next) => {
    currentHold.current = next;
    setHold(next);
    setRemaining(next ? Math.max(0, next.deadline - performance.now()) : 0);
  }, []);

  // Polls seat availability and restores any hold owned by this browser.
  const refresh = useCallback(async () => {
    if (inFlight.current || refreshing.current === refreshId.current) return;
    const id = ++refreshId.current;
    refreshing.current = id;
    try {
      const sample = await request("/seats");
      if (id !== refreshId.current) return;
      setSeats(sample.data);
      setOffline(false);
      const owned = sample.data.filter((seat) => seat.heldByMe);
      if (owned.length) {
        updateHold({
          id: owned[0].holdId,
          seatIds: owned.map((seat) => seat.id),
          expiresAt: owned[0].expiresAt,
          deadline: holdDeadline(owned[0], sample),
        });
        setSelected([]);
      } else if (currentHold.current) {
        const reachedDeadline = sample.serverTime >= Date.parse(currentHold.current.expiresAt);
        updateHold(null);
        setNotice(reachedDeadline ? expiredMessage : "Your hold is no longer active.");
      }
      // Keep a stale selection visible until the user tries Hold or deselects it.
      // The server can then explain exactly which requested seat changed.
    } catch {
      if (id === refreshId.current) setOffline(true);
    } finally {
      if (refreshing.current === id) refreshing.current = null;
    }
  }, [updateHold]);

  useEffect(() => {
    // Load seats on mount and start polling for changes.
    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      refreshId.current++;
    };
  }, [refresh]);

  useEffect(() => {
    if (!hold) return;
    // Updates the countdown and requests fresh seats at expiry.
    function tick() {
      const left = hold.deadline - performance.now();
      setRemaining(Math.max(0, left));
      if (left <= 0 && !inFlight.current) {
        setNotice(expiredMessage);
        refresh();
        clearInterval(interval);
      }
    }
    const interval = setInterval(tick, 150);
    return () => clearInterval(interval);
  }, [hold, refresh]);

  // Toggles a seat while enforcing the selection limit.
  function toggleSeat(id) {
    setNotice("");
    setSelected((previous) => {
      if (previous.includes(id)) return previous.filter((seatId) => seatId !== id);
      return previous.length < MAX_SEATS ? [...previous, id] : previous;
    });
  }

  // Runs one booking action at a time and refreshes after it finishes.
  async function perform(action, body) {
    if (inFlight.current) return;
    inFlight.current = true;
    refreshId.current++;
    setPending(true);
    setNotice("");
    try {
      await action(body);
      setOffline(false);
    } catch (error) {
      if (!error.status) setOffline(true);
      else if (error.status === 410) {
        const reachedDeadline = currentHold.current?.deadline <= performance.now();
        updateHold(null);
        setNotice(reachedDeadline ? expiredMessage : error.message);
      } else {
        const changedSeat = error.message.match(/^Seat ([A-D][1-8]) is already /)?.[1];
        if (changedSeat) {
          setSelected((previous) => previous.filter((id) => id !== changedSeat));
          setNotice("Sorry, seat " + changedSeat + " was just taken by someone else.");
        } else {
          setNotice(error.message);
        }
      }
    } finally {
      inFlight.current = false;
      setPending(false);
      refresh();
    }
  }

  // Sends the selection and starts the server-based countdown.
  function createHold() {
    return perform(
      async (seatIds) => {
        const sample = await request("/holds", { method: "POST", body: { seatIds } });
        updateHold({
          id: sample.data.holdId,
          seatIds,
          expiresAt: sample.data.expiresAt,
          deadline: holdDeadline(sample.data, sample),
        });
        setSelected([]);
      },
      [...selected]
    );
  }

  // Confirms the active hold and retries once after a connection error.
  function confirmHold() {
    if (!hold) return;
    return perform(async () => {
      const path = "/holds/" + hold.id + "/confirm";
      try {
        await request(path, { method: "POST" });
      } catch (error) {
        if (error.status) throw error;
        await request(path, { method: "POST" });
      }
      updateHold(null);
      setNotice("Booking confirmed!");
    });
  }

  // Releases the active hold and clears it from the UI.
  function cancelHold() {
    if (!hold) return;
    return perform(async () => {
      await request("/holds/" + hold.id, { method: "DELETE" });
      updateHold(null);
      setNotice("Your hold is closed.");
    });
  }

  return {
    seats,
    selected,
    hold,
    remaining,
    pending,
    offline,
    notice,
    toggleSeat,
    createHold,
    confirmHold,
    cancelHold,
  };
}
