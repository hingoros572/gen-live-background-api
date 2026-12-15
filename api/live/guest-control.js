const { RoomServiceClient } = require("livekit-server-sdk");
const FIREBASE_WEB_API_KEY = process.env.FIREBASE_WEB_API_KEY || "AIzaSyCoE-u18gD7wBg20dtLBtctQbM6KHzUFtk";

function send(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json").json(body);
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
  if (!response.ok || !data.users || !data.users[0]) return null;
  return data.users[0].localId;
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
    const ownerUid = await verifyFirebaseUid(req);
    if (!ownerUid) return send(res, 401, { error: "Firebase login required." });
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const roomName = String(body.roomName || "").trim();
    const identity = String(body.identity || "").trim();
    const action = String(body.action || "").trim();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(roomName)) return send(res, 400, { error: "A valid roomName is required." });
    if (!identity || identity.length > 128) return send(res, 400, { error: "A valid guest identity is required." });
    if (!["grant", "mute", "unmute", "remove"].includes(action)) return send(res, 400, { error: "Unsupported guest action." });

    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
    const rooms = await service.listRooms([roomName]);
    const room = rooms && rooms[0];
    if (!room) return send(res, 404, { error: "Live room is no longer available." });
    const roomMetadata = parseMetadata(room.metadata);
    if (roomMetadata.ownerUid !== ownerUid) return send(res, 403, { error: "Only this Live host can control guests." });

    const participants = await service.listParticipants(roomName);
    const guest = (participants || []).find(item => item.identity === identity);
    if (!guest) return send(res, 404, { error: "Guest is no longer connected." });
    const guestMetadata = parseMetadata(guest.metadata);
    if (guestMetadata.uid === ownerUid || guestMetadata.role === "host") {
      return send(res, 403, { error: "Host controls cannot be applied to the host." });
    }

    if (action === "grant") {
      const existingGuest = (participants || []).find(item => {
        if (item.identity === identity) return false;
        const metadata = parseMetadata(item.metadata);
        return metadata.role === "guest";
      });
      if (existingGuest) return send(res, 409, { error: "Only one guest can join this Live at a time." });
      await service.updateParticipant(roomName, identity, JSON.stringify({ ...guestMetadata, role: "guest" }), {
        canPublish: true, canSubscribe: true, canPublishData: true
      });
    } else if (action === "remove") {
      await service.removeParticipant(roomName, identity);
    } else {
      const trackSid = String(body.trackSid || "").trim();
      if (!trackSid || trackSid.length > 128) return send(res, 400, { error: "Guest audio track is required." });
      const audioTrack = (guest.tracks || []).find(track => track.sid === trackSid && String(track.type || "").toLowerCase().includes("audio"));
      if (!audioTrack) return send(res, 404, { error: "Guest audio track was not found." });
      await service.mutePublishedTrack(roomName, identity, trackSid, action === "mute");
    }

    return send(res, 200, { ok: true, action, identity });
  } catch (error) {
    console.error("Live guest control error:", error);
    return send(res, 500, { error: "Could not apply the guest control." });
  }
};
