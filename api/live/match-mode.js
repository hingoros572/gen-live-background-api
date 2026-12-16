const { RoomServiceClient } = require("livekit-server-sdk");
const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || "AIzaSyCoE-u18gD7wBg20dtLBtctQbM6KHzUFtk";

function send(res, status, body) {
  return res.status(status).setHeader("Content-Type", "application/json").json(body);
}
function parseMetadata(value) {
  try { return typeof value === "string" ? JSON.parse(value || "{}") : (value || {}); }
  catch (_) { return {}; }
}
async function verifyFirebaseUid(req) {
  const header = req.headers.authorization || req.headers.Authorization || "";
  const match = String(header).match(/^Bearer\\s+(.+)$/i);
  if (!match) return null;
  const response = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(FIREBASE_WEB_API_KEY), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: match[1] })
  });
  const data = await response.json();
  return response.ok && data.users && data.users[0] ? data.users[0].localId : null;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
    return send(res, 500, { error: "LiveKit environment variables are not configured." });
  }

  try {
    const uid = await verifyFirebaseUid(req);
    if (!uid) return send(res, 401, { error: "Firebase login required." });
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const roomName = String(body.roomName || "").trim();
    const mode = String(body.mode || "").trim();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(roomName)) return send(res, 400, { error: "A valid roomName is required." });
    if (!["1v1", "2v2"].includes(mode)) return send(res, 400, { error: "Match mode must be 1v1 or 2v2." });

    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
    const rooms = await service.listRooms([roomName]);
    const room = rooms && rooms[0];
    if (!room) return send(res, 404, { error: "Live room is no longer available." });
    const metadata = parseMetadata(room.metadata);
    if (metadata.ownerUid !== uid) return send(res, 403, { error: "Only the Live host can set match mode." });

    const participants = await service.listParticipants(roomName);
    const nonHostParticipants = (participants || []).filter(participant => {
      const participantMetadata = parseMetadata(participant.metadata);
      return participantMetadata.uid !== uid;
    });
    if (nonHostParticipants.length) {
      return send(res, 409, { error: "Match mode cannot be changed after other creators or viewers have joined. Set it before inviting partners." });
    }

    const updated = { ...metadata, matchMode: mode, matchConfiguredAt: Date.now() };
    await service.updateRoomMetadata(roomName, JSON.stringify(updated));
    return send(res, 200, {
      ok: true,
      mode,
      maxCreators: mode === "1v1" ? 2 : 4,
      teamCount: 2,
      creatorsPerTeam: mode === "1v1" ? 1 : 2
    });
  } catch (error) {
    console.error("Live match mode error:", error);
    return send(res, 500, { error: "Could not configure Live match mode." });
  }
};
