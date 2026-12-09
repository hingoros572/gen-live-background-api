const { AccessToken, RoomServiceClient } = require("livekit-server-sdk");

function send(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json").json(body);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  const configured = {
    LIVEKIT_URL: Boolean(String(LIVEKIT_URL || "").trim()),
    LIVEKIT_API_KEY: Boolean(String(LIVEKIT_API_KEY || "").trim()),
    LIVEKIT_API_SECRET: Boolean(String(LIVEKIT_API_SECRET || "").trim())
  };
  const missingVariables = Object.keys(configured).filter((name) => !configured[name]);
  if (missingVariables.length) {
    // Diagnostic only: report variable names, never their values.
    return send(res, 500, {
      error: "LiveKit environment variables are not configured.",
      configured,
      missingVariables
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const roomName = String(body.roomName || "").trim();
    const role = body.role === "host" ? "host" : "viewer";
    const displayName = String(body.displayName || (role === "host" ? "Host" : "Viewer")).trim().slice(0, 40);

    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(roomName)) {
      return send(res, 400, { error: "Room name must be 3-64 characters (letters, numbers, _ or -)." });
    }

    const identity = (role === "host" ? "host-" : "viewer-") + require("crypto").randomUUID();
    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);

    if (role === "host") {
      try {
        await service.createRoom({ name: roomName, emptyTimeout: 300, maxParticipants: 100 });
      } catch (error) {
        // A room may already exist if the host reconnects.
        const message = String(error && error.message || error).toLowerCase();
        if (!message.includes("already") && !message.includes("exist")) throw error;
      }
    }

    const token = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
      identity,
      name: displayName,
      ttl: "2h",
      metadata: JSON.stringify({ role })
    });
    token.addGrant({
      roomJoin: true,
      room: roomName,
      canPublish: role === "host",
      canSubscribe: true,
      canPublishData: role === "host"
    });

    return send(res, 200, {
      serverUrl: LIVEKIT_URL.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:"),
      token: await token.toJwt(),
      roomName,
      identity,
      role
    });
  } catch (error) {
    console.error("Live token error:", error);
    return send(res, 500, { error: "Could not create a LiveKit access token." });
  }
};