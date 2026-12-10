import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_SEATS, POLL_INTERVAL_MS } from "../../shared/seating.js";
import { holdDeadline, request } from "./api.js";

const expiredMessage = "Your time ran out. The seats are free again.";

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

  const updateHold = useCallback((next) => {
    currentHold.current = next;
    setHold(next);
    setRemaining(next ? Math.max(0, next.deadline - performance.now()) : 0);
  }, []);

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
    refresh();
    const interval = setInterval(refresh, POLL_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      refreshId.current++;
    };
  }, [refresh]);

  useEffect(() => {
    if (!hold) return;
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

  function toggleSeat(id) {
    setNotice("");
    setSelected((previous) => {
      if (previous.includes(id)) return previous.filter((seatId) => seatId !== id);
      return previous.length < MAX_SEATS ? [...previous, id] : previous;
    });
  }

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
