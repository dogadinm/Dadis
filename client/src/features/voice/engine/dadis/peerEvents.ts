// Waiting for one peer connection. The caller limits the time and aborts the signal when it stops
// waiting, which removes every listener and timer.
const iceGraceMs = 500;
const mappedOrRelayCandidate = /^a=candidate:.* typ (?:srflx|relay)\b/m;

export function whenConnected(peer: RTCPeerConnection, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const check = () => {
      if (peer.connectionState === "connected") resolve();
    };
    peer.addEventListener("connectionstatechange", check, { signal });
  });
}

// Resolves when the local description contains the network routes worth sending to the server.
export function whenRouteFound(peer: RTCPeerConnection, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    let grace: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (peer.iceGatheringState === "complete") return resolve();
      // WebView2 may keep probing other interfaces long after STUN succeeds.
      // Only start the grace period once the SDP we can send includes a candidate.
      if (grace === undefined && mappedOrRelayCandidate.test(peer.localDescription?.sdp ?? "")) {
        grace = setTimeout(resolve, iceGraceMs);
      }
    };
    peer.addEventListener("icegatheringstatechange", check, { signal });
    peer.addEventListener("icecandidate", check, { signal });
    signal.addEventListener("abort", () => clearTimeout(grace), { once: true });
    // A reused receiver may already have candidates and emit no new events.
    check();
  });
}
