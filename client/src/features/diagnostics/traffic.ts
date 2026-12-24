// The part of RTCPeerConnection that is measured. An SDK may hide the connection itself.
export type MeasuredPeer = Pick<RTCPeerConnection, "connectionState" | "getStats">;

export interface Traffic {
  readonly sentBytes: number;
  readonly receivedBytes: number;
  readonly rttMs: number | null;
  // Share of incoming audio packets lost since the current connection opened.
  readonly lossPercent: number | null;
  // How audio reaches the server: host, srflx, prflx or relay. Never an address.
  readonly route: string | null;
}

export const noTraffic: Traffic = {
  sentBytes: 0,
  receivedBytes: 0,
  rttMs: null,
  lossPercent: null,
  route: null,
};

interface PeerTotals {
  sent: number;
  received: number;
  packets: number;
  lost: number;
  rtt?: number;
  route?: string;
}

async function readPeer(peer: MeasuredPeer): Promise<PeerTotals> {
  const totals: PeerTotals = { sent: 0, received: 0, packets: 0, lost: 0 };
  const report = await peer.getStats();
  report.forEach((entry) => {
    if (entry.type === "transport") {
      totals.sent += entry.bytesSent ?? 0;
      totals.received += entry.bytesReceived ?? 0;
      const pair = report.get(entry.selectedCandidatePairId);
      if (!pair) return;
      if (pair.currentRoundTripTime !== undefined) totals.rtt = pair.currentRoundTripTime * 1000;
      totals.route = report.get(pair.localCandidateId)?.candidateType;
    } else if (entry.type === "inbound-rtp" && entry.kind === "audio") {
      totals.packets += entry.packetsReceived ?? 0;
      totals.lost += Math.max(0, entry.packetsLost ?? 0);
    }
  });
  return totals;
}

// Adds up every connection of this run, including those replaced by a reconnect.
export class TrafficMeter {
  private readonly peers = new Map<MeasuredPeer, PeerTotals | undefined>();
  private sent = 0;
  private received = 0;

  get active() {
    return this.peers.size > 0;
  }

  add(peer: MeasuredPeer) {
    this.peers.set(peer, undefined);
  }

  async sample(): Promise<Traffic> {
    await Promise.all(
      Array.from(this.peers.keys(), async (peer) => {
        // A closed peer has no more statistics. Keep its last known totals.
        if (peer.connectionState === "closed") return this.retire(peer);
        try {
          const totals = await readPeer(peer);
          if (this.peers.has(peer)) this.peers.set(peer, totals);
        } catch {
          // A failed reading must never affect the call.
        }
      }),
    );
    const current = [...this.peers.values()].filter((totals) => totals !== undefined);
    const sum = (key: "sent" | "received" | "packets" | "lost") =>
      current.reduce((total, peer) => total + peer[key], 0);
    const rtts = current.flatMap((peer) => peer.rtt ?? []);
    const lost = sum("lost");
    const expected = sum("packets") + lost;
    return {
      sentBytes: this.sent + sum("sent"),
      receivedBytes: this.received + sum("received"),
      rttMs: rtts.length ? Math.round(Math.max(...rtts)) : null,
      lossPercent: expected ? (lost / expected) * 100 : null,
      route: current.find((peer) => peer.route)?.route ?? null,
    };
  }

  private retire(peer: MeasuredPeer) {
    const last = this.peers.get(peer);
    this.peers.delete(peer);
    this.sent += last?.sent ?? 0;
    this.received += last?.received ?? 0;
  }
}
