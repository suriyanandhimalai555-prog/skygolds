import { useEffect, useState, useCallback } from "react";
import { getSocket } from "../lib/socket";
import { getLatestPrices } from "../api/prices";
import type { PriceBroadcast } from "../types";

const POLL_INTERVAL_MS = 10_000;

export function usePrice() {
  const [prices, setPrices] = useState<PriceBroadcast | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  const poll = useCallback(async () => {
    try {
      const data = await getLatestPrices();
      setPrices(data);
    } catch {
      // silently ignore polling errors — UI shows stale state
    }
  }, []);

  // Socket.io primary feed
  useEffect(() => {
    const socket = getSocket();

    const onConnect = () => setIsConnected(true);
    const onDisconnect = () => setIsConnected(false);
    const onPrice = (data: PriceBroadcast) => setPrices(data);

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("price", onPrice);

    // Reflect current socket state immediately
    setIsConnected(socket.connected);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("price", onPrice);
    };
  }, []);

  // Polling fallback when socket is not connected
  useEffect(() => {
    if (isConnected) return;

    poll();
    const interval = setInterval(poll, POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [isConnected, poll]);

  return { prices, isConnected };
}
