const { AccessToken, RoomServiceClient } = require("livekit-server-sdk");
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
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  const missing = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"].filter(key => !String(process.env[key] || "").trim());
  if (missing.length) return send(res, 500, { error: "LiveKit environment variables are not configured.", missingVariables: missing });

  try {
    const uid = await verifyFirebaseUid(req);
    if (!uid) return send(res, 401, { error: "Firebase login required. Please sign in again." });
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const roomName = String(body.roomName || "").trim();
    const role = body.role === "host" ? "host" : "viewer";
    const requestedType = String(body.broadcastType || "camera-live");
    const broadcastType = ["camera-live", "multi-broadcast", "mobile-gaming"].includes(requestedType) ? requestedType : "camera-live";
    const displayName = String(body.displayName || (role === "host" ? "Creator" : "Viewer")).trim().slice(0, 40) || "User";
    const ownerName = String(body.ownerName || displayName).trim().slice(0, 40) || "Creator";
    const profileImage = /^https:\/\//i.test(String(body.profileImage || "")) ? String(body.profileImage).slice(0, 1500) : "";
    const giftingLevel = Math.max(1, Math.min(999, Number(body.giftingLevel || body.giftLevel || body.receiverLevel || 1) || 1));
    const giftScore = Math.max(0, Number(body.giftScore || body.giftingScore || body.receiverScore || 0) || 0);
    const nextGiftLevelScore = Math.max(1, Number(body.nextGiftLevelScore || 100) || 100);
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(roomName)) return send(res, 400, { error: "Room name must be 3-64 characters (letters, numbers, _ or -)." });

    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
    let rooms = await service.listRooms([roomName]);
    let room = rooms && rooms[0];
    if (role === "host") {
      if (!room) {
        const metadata = JSON.stringify({ ownerUid: uid, ownerName, profileImage, giftingLevel, giftScore, nextGiftLevelScore, startedAt: Date.now(), broadcastType });
        try {
          room = await service.createRoom({ name: roomName, metadata, emptyTimeout: 300, maxParticipants: broadcastType === "multi-broadcast" ? 12 : 100 });
        } catch (error) {
          rooms = await service.listRooms([roomName]); room = rooms && rooms[0];
          if (!room) throw error;
        }
      }
      const roomMetadata = parseMetadata(room.metadata);
      if (roomMetadata.ownerUid !== uid) return send(res, 403, { error: "This room belongs to another creator." });
      if (roomMetadata.broadcastType && roomMetadata.broadcastType !== broadcastType) return send(res, 409, { error: "This room was created for a different broadcast mode." });
    } else {
      if (!room) return send(res, 404, { error: "This live is no longer available." });
      const roomMetadata = parseMetadata(room.metadata);
      if (!roomMetadata.ownerUid) return send(res, 403, { error: "This live session is not verified." });
      const participants = await service.listParticipants(roomName);
      const activeHost = (participants || []).some(participant => {
        const metadata = parseMetadata(participant.metadata);
        return metadata.role === "host" && metadata.uid === roomMetadata.ownerUid;
      });
      if (!activeHost) return send(res, 409, { error: "Creator is not live right now." });
    }

    const roomMetadata = parseMetadata(room.metadata);
    const identity = (role === "host" ? "host-" : "viewer-") + uid.slice(0, 12) + "-" + require("crypto").randomUUID();
    const token = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, {
      identity, name: displayName, ttl: "2h",
      metadata: JSON.stringify({ uid, role, displayName, profileImage, ...(role === "host" ? { giftingLevel, giftScore, nextGiftLevelScore } : {}) })
    });
    token.addGrant({ roomJoin: true, room: roomName, canPublish: role === "host", canSubscribe: true, canPublishData: true });
    return send(res, 200, {
      serverUrl: LIVEKIT_URL.replace(/^https:/i, "wss:").replace(/^http:/i, "ws:"),
      token: await token.toJwt(), roomName, identity, role,
      ownerId: roomMetadata.ownerUid, ownerName: roomMetadata.ownerName || ownerName,
      profileImage: roomMetadata.profileImage || "", giftingLevel: roomMetadata.giftingLevel || 1,
      giftScore: roomMetadata.giftScore || 0, nextGiftLevelScore: roomMetadata.nextGiftLevelScore || 100,
      startedAt: roomMetadata.startedAt || Date.now(), broadcastType: roomMetadata.broadcastType || "camera-live"
    });
  } catch (error) {
    console.error("Live token error:", error);
    return send(res, 500, { error: "Could not create a LiveKit access token." });
  }
};
