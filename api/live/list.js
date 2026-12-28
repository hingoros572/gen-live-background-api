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
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return send(res, 405, { error: "Use GET." });
  try {
    const uid = await verifyFirebaseUid(req);
    if (!uid) return send(res, 401, { error: "Firebase login required." });
    const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
    if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) return send(res, 500, { error: "LiveKit environment variables are not configured." });
    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
    const rooms = await service.listRooms();
    const sessions = [];
    for (const room of (rooms || []).slice(0, 100)) {
      const metadata = parseMetadata(room.metadata);
      if (!metadata.ownerUid) continue;
      let participants = [];
      try {
        participants = await service.listParticipants(room.name);
      } catch (roomError) {
        // A room can disappear between listRooms() and listParticipants().
        // Skip that stale room instead of failing the entire LIVE directory.
        console.warn("Skipping unavailable LIVE room:", room.name, roomError?.message || roomError);
        continue;
      }
      const hostActive = (participants || []).some(participant => {
        const participantMetadata = parseMetadata(participant.metadata);
        return participantMetadata.role === "host" && participantMetadata.uid === metadata.ownerUid;
      });
      if (hostActive) sessions.push({
        roomName: room.name, ownerId: metadata.ownerUid,
        ownerName: metadata.ownerName || "Creator",
        profileImage: metadata.profileImage || "",
        startedAt: metadata.startedAt || 0,
        viewerCount: (participants || []).length,
        broadcastType: metadata.broadcastType || "camera-live"
      });
    }
    sessions.sort((a, b) => b.startedAt - a.startedAt);
    return send(res, 200, { sessions });
  } catch (error) {
    console.error("Live list error:", error);
    return send(res, 500, { error: "Could not load live sessions." });
  }
};
