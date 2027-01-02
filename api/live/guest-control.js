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
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return send(res, 405, { error: "Use POST." });
  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = process.env;
  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) return send(res, 500, { error: "LiveKit environment variables are not configured." });
  try {
    const ownerUid = await verifyFirebaseUid(req);
    if (!ownerUid) return send(res, 401, { error: "Firebase login required." });
    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const roomName = String(body.roomName || "").trim();
    const identity = String(body.identity || "").trim();
    const action = String(body.action || "").trim();
    const trackKind = String(body.trackKind || "audio").toLowerCase();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(roomName)) return send(res, 400, { error: "A valid roomName is required." });
    const service = new RoomServiceClient(LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET);
    if (String(req.query?.operation || body.operation || "") === "match-mode") {
      const mode = String(body.mode || "").trim();
      if (!["1v1", "2v2"].includes(mode)) return send(res, 400, { error: "Match mode must be 1v1 or 2v2." });
      const matchRooms = await service.listRooms([roomName]);
      const matchRoom = matchRooms && matchRooms[0];
      if (!matchRoom) return send(res, 404, { error: "Live room is no longer available." });
      const matchMetadata = parseMetadata(matchRoom.metadata);
      if (matchMetadata.ownerUid !== ownerUid) return send(res, 403, { error: "Only the Live host can set match mode." });
      const matchParticipants = await service.listParticipants(roomName);
      const nonHostParticipants = (matchParticipants || []).filter(participant => {
        const participantMetadata = parseMetadata(participant.metadata);
        return participantMetadata.uid !== ownerUid;
      });
      if (nonHostParticipants.length) return send(res, 409, { error: "Match mode cannot be changed after other creators or viewers have joined. Set it before inviting partners." });
      await service.updateRoomMetadata(roomName, JSON.stringify({ ...matchMetadata, matchMode: mode, matchConfiguredAt: Date.now() }));
      return send(res, 200, { ok: true, mode, maxCreators: mode === "1v1" ? 2 : 4, teamCount: 2, creatorsPerTeam: mode === "1v1" ? 1 : 2 });
    }
    if (!identity || identity.length > 128) return send(res, 400, { error: "A valid guest identity is required." });
    if (!["grant", "mute", "unmute", "mute_camera", "unmute_camera", "remove"].includes(action)) return send(res, 400, { error: "Unsupported guest action." });
    const rooms = await service.listRooms([roomName]);
    const room = rooms && rooms[0];
    if (!room) return send(res, 404, { error: "Live room is no longer available." });
    const roomMetadata = parseMetadata(room.metadata);
    if (roomMetadata.ownerUid !== ownerUid) return send(res, 403, { error: "Only this Live host can control guests." });
    const isMulti = roomMetadata.broadcastType === "multi-broadcast";
    const participants = await service.listParticipants(roomName);
    const guest = (participants || []).find(item => item.identity === identity);
    if (!guest) return send(res, 404, { error: "Guest is no longer connected." });
    const guestMetadata = parseMetadata(guest.metadata);
    if (guestMetadata.uid === ownerUid || guestMetadata.role === "host") return send(res, 403, { error: "Host controls cannot be applied to the host." });

    if (action === "grant") {
      const guests = (participants || []).filter(item => {
        const metadata = parseMetadata(item.metadata);
        return item.identity !== identity && (metadata.role === "guest" || metadata.role === "multi-guest");
      });
      const currentRole = guestMetadata.role;
      if (currentRole !== "guest" && currentRole !== "multi-guest" && guests.length >= (isMulti ? 11 : 1)) {
        return send(res, 409, { error: isMulti ? "This broadcast already has 11 guests." : "Only one guest can join this Live at a time." });
      }
      await service.updateParticipant(roomName, identity, JSON.stringify({ ...guestMetadata, role: isMulti ? "multi-guest" : "guest" }), {
        canPublish: true, canSubscribe: true, canPublishData: true
      });
    } else if (action === "remove") {
      await service.removeParticipant(roomName, identity);
    } else {
      const videoAction = action === "mute_camera" || action === "unmute_camera";
      const expected = videoAction ? "video" : trackKind;
      const shouldMute = action === "mute" || action === "mute_camera";
      if (!["audio", "video"].includes(expected)) return send(res, 400, { error: "Track kind must be audio or video." });
      const track = (guest.tracks || []).find(item => {
        const type = String(item.type || "").toLowerCase();
        return item.sid === String(body.trackSid || "") && type.includes(expected);
      });
      if (!track) return send(res, 404, { error: expected === "video" ? "Guest camera track was not found." : "Guest microphone track was not found." });
      await service.mutePublishedTrack(roomName, identity, track.sid, shouldMute);
    }
    return send(res, 200, { ok: true, action, identity, broadcastType: roomMetadata.broadcastType || "camera-live" });
  } catch (error) {
    console.error("Live guest control error:", error);
    return send(res, 500, { error: "Could not apply the guest control." });
  }
};
