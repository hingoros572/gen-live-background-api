const { RoomServiceClient } = require("livekit-server-sdk");
const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || "AIzaSyCoE-u18gD7wBg20dtLBtctQbM6KHzUFtk";
function send(res, status, body) { res.status(status).setHeader("Content-Type", "application/json").json(body); }
function parseMetadata(value) { try { return typeof value === "string" ? JSON.parse(value || "{}") : (value || {}); } catch (_) { return {}; } }
async function verifyFirebaseUid(req) {
  const header = req.headers.authorization || req.headers.Authorization || "";
  const match = String(header).match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(FIREBASE_WEB_API_KEY), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: match[1] })
  });
  const data = await response.json();
  return response.ok && data.users && data.users[0] ? data.users[0].localId : null;
}
module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Live-Admin-Key");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });
  const uid = await verifyFirebaseUid(req);
  const adminKey = process.env.LIVE_ENGINE_ADMIN_KEY;
  const isAdmin = !!adminKey && req.headers["x-live-admin-key"] === adminKey;
  if (!uid && !isAdmin) return send(res, 401, { error: "Firebase login required." });
  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) return send(res, 500, { error: "LiveKit environment variables are not configured." });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const roomName = String(body.roomName || "").trim();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(roomName)) return send(res, 400, { error: "A valid roomName is required." });
    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
    const rooms = await service.listRooms([roomName]);
    const room = rooms && rooms[0];
    if (!room) return send(res, 200, { ok: true, message: "Live room already ended.", roomName });
    const metadata = parseMetadata(room.metadata);
    if (!isAdmin && metadata.ownerUid !== uid) return send(res, 403, { error: "Only the creator can end this live." });
    await service.deleteRoom(roomName);
    return send(res, 200, { ok: true, message: "Live room ended.", roomName });
  } catch (error) {
    console.error("Live end error:", error);
    return send(res, 500, { error: "Could not end the live room." });
  }
};