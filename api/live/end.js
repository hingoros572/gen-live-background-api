const { RoomServiceClient } = require("livekit-server-sdk");

function send(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json").json(body);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Live-Admin-Key");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

  const adminKey = process.env.LIVE_ENGINE_ADMIN_KEY;
  if (!adminKey) return send(res, 500, { error: "LIVE_ENGINE_ADMIN_KEY is not configured." });
  if (req.headers["x-live-admin-key"] !== adminKey) {
    return send(res, 401, { error: "Admin key is incorrect." });
  }

  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
    return send(res, 500, { error: "LiveKit environment variables are not configured." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const roomName = String(body.roomName || "").trim();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(roomName)) {
      return send(res, 400, { error: "A valid roomName is required." });
    }
    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
    await service.deleteRoom(roomName);
    return send(res, 200, { ok: true, message: "Live room ended.", roomName });
  } catch (error) {
    console.error("Live end error:", error);
    return send(res, 500, { error: "Could not end the live room." });
  }
};