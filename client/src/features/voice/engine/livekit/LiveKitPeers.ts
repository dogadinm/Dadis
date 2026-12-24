import type { Room } from "livekit-client";
import type { ConnectionMonitor } from "../../../diagnostics/Diagnostics";

// Hands the WebRTC connections of a room to the diagnostics, each of them once.
export class LiveKitPeers {
  private readonly known = new WeakSet<object>();

  constructor(private readonly monitor?: ConnectionMonitor) {}

  // Call it on every change of the connection: after a long outage the SDK opens new ones.
  report(room: Room) {
    // The SDK has no public access to them. Without it only the statistics are lost.
    const connections = room.engine?.pcManager;
    for (const peer of [connections?.publisher, connections?.subscriber]) {
      if (!peer || this.known.has(peer)) continue;
      this.known.add(peer);
      this.monitor?.peer({
        get connectionState() {
          return peer.getConnectionState();
        },
        getStats: async () => (await peer.getStats()) ?? new Map(),
      });
    }
  }
}
