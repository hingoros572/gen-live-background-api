const crypto = require("crypto");
const { db, dbTransaction, verifyUser, json, cors } = require("./_lib/firebase");

const LEVELS = [
  { level: 1, name: "Spark", minXp: 0 },
  { level: 2, name: "Pulse", minXp: 100 },
  { level: 3, name: "Orbit", minXp: 300 },
  { level: 4, name: "Nova", minXp: 700 },
  { level: 5, name: "Supernova", minXp: 1500 },
  { level: 6, name: "Cosmic Icon", minXp: 3000 }
];
const ACHIEVEMENTS = {
  first_publish: { title: "First Signal", xp: 25 },
  five_publishes: { title: "Rising Creator", xp: 50 },
  first_collab: { title: "Connected DNA", xp: 50 },
  ten_collabs: { title: "Creative Network", xp: 150 },
  community_100: { title: "Community Signal", xp: 100 },
  community_1000: { title: "Creator Beacon", xp: 300 }
};
const PALETTES = [
  { name: "Solar Crown", primary: "#e7b94b", secondary: "#ff315f", accent: "#ff4fc8" },
  { name: "Neon Pulse", primary: "#38d996", secondary: "#25f4ee", accent: "#7b61ff" },
  { name: "Royal Flame", primary: "#ff4fc8", secondary: "#ff315f", accent: "#e7b94b" },
  { name: "Ocean Signal", primary: "#25f4ee", secondary: "#477bff", accent: "#38d996" },
  { name: "Violet Orbit", primary: "#a78bfa", secondary: "#ff4fc8", accent: "#25f4ee" }
];

function hash32(value, seed) {
  let hash = seed >>> 0;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
function levelForXp(value) {
  const xp = Math.max(0, Math.floor(Number(value) || 0));
  let current = LEVELS[0], next = null;
  for (const item of LEVELS) {
    if (xp >= item.minXp) current = item;
    else { next = item; break; }
  }
  return {
    xp, level: current.level, stage: current.name,
    nextLevel: next ? next.level : null,
    xpForNextLevel: next ? next.minXp : null,
    progress: next ? Math.min(1, (xp - current.minXp) / (next.minXp - current.minXp)) : 1
  };
}
function createRecord(uid) {
  const seedHex = hash32(uid, 0x27d4eb2d);
  const seed = parseInt(seedHex, 16) >>> 0;
  return {
    schemaVersion: 1,
    dnaId: ("GVDNA-" + hash32(uid, 0x811c9dc5) + hash32(uid, 0x9e3779b9)).toUpperCase(),
    ownerUid: uid,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    identity: {
      avatarSeed: seedHex,
      signatureSeed: hash32(uid, 0x165667b1),
      pattern: seed % 8,
      palette: PALETTES[seed % PALETTES.length]
    },
    evolution: { ...levelForXp(0), totalPublishedVideos: 0, collaborations: 0 },
    privacy: { showDnaBadge: true, showEvolution: true },
    signature: { enabled: false, styleVersion: 1 },
    achievements: {}
  };
}
async function ensureRecord(uid) {
  const result = await dbTransaction("/creatorDNA/" + uid, current => current || createRecord(uid));
  if (!result.value || !result.value.dnaId) throw new Error("Creator DNA record initialize nahi ho saka.");
  return result.value;
}
async function award(uid, achievementId, eventKey) {
  const definition = ACHIEVEMENTS[achievementId];
  if (!definition) throw new Error("Invalid achievement.");
  const result = await dbTransaction("/creatorDNA/" + uid, current => {
    if (!current) return;
    current.evolution = current.evolution || {};
    current.achievements = current.achievements || {};
    current.processedEvents = current.processedEvents || {};
    if (current.achievements[achievementId] || current.processedEvents[eventKey]) return;
    const xp = Math.max(0, Number(current.evolution.xp) || 0) + definition.xp;
    current.evolution = {
      ...current.evolution,
      ...levelForXp(xp)
    };
    current.achievements[achievementId] = {
      title: definition.title, xp: definition.xp, unlockedAt: Date.now()
    };
    current.processedEvents[eventKey] = true;
    current.updatedAt = Date.now();
    return current;
  });
  return result.committed;
}
function safeUid(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}
module.exports = async function creatorDna(req, res) {
  cors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return json(res, 405, { error: "Use POST." });
  try {
    const user = await verifyUser(req);
    if (!user) return json(res, 401, { error: "Login required." });
    const body = req.body || {};
    const action = String(body.action || "profile");

    if (action === "profile") {
      await ensureRecord(user.uid);
      const followers = await db("/followers/" + user.uid) || {};
      const count = Object.keys(followers).length;
      if (count >= 100) await award(user.uid, "community_100", "followers-milestone:100");
      if (count >= 1000) await award(user.uid, "community_1000", "followers-milestone:1000");
      const record = await db("/creatorDNA/" + user.uid);
      return json(res, 200, { record, followerCount: count });
    }

    if (action === "settings") {
      const privacy = body.privacy || {}, signature = body.signature || {};
      for (const [key, value] of Object.entries(privacy)) {
        if (!["showDnaBadge", "showEvolution"].includes(key) || typeof value !== "boolean") return json(res, 400, { error: "Invalid DNA privacy setting." });
      }
      for (const [key, value] of Object.entries(signature)) {
        if (key !== "enabled" || typeof value !== "boolean") return json(res, 400, { error: "Invalid DNA signature setting." });
      }
      await ensureRecord(user.uid);
      const result = await dbTransaction("/creatorDNA/" + user.uid, current => ({
        ...current,
        privacy: { showDnaBadge: true, showEvolution: true, ...(current.privacy || {}), ...privacy },
        signature: { enabled: false, styleVersion: 1, ...(current.signature || {}), ...signature },
        updatedAt: Date.now()
      }));
      return json(res, 200, { record: result.value });
    }

    if (action === "published") {
      const postId = String(body.postId || "");
      if (!/^[A-Za-z0-9_-]{1,160}$/.test(postId)) return json(res, 400, { error: "Valid post ID required." });
      const post = await db("/posts/" + postId);
      if (!post || String(post.ownerId || post.userId || "") !== user.uid) return json(res, 403, { error: "Published post ownership could not be verified." });
      await ensureRecord(user.uid);
      const claim = await dbTransaction("/creatorDnaPublishedPosts/" + user.uid + "/" + postId, current => current || { postId, createdAt: Date.now() });
      if (!claim.committed) {
        const current = await db("/creatorDNA/" + user.uid);
        return json(res, 200, { ok: true, duplicate: true, totalPublishedVideos: Number(current?.evolution?.totalPublishedVideos) || 0 });
      }
      const updated = await dbTransaction("/creatorDNA/" + user.uid, current => {
        if (!current) return;
        current.evolution = current.evolution || {};
        current.evolution.totalPublishedVideos = Math.max(0, Number(current.evolution.totalPublishedVideos) || 0) + 1;
        current.updatedAt = Date.now();
        return current;
      });
      const count = Number(updated.value?.evolution?.totalPublishedVideos) || 0;
      let achievementAwarded = false;
      if (count === 1) achievementAwarded = await award(user.uid, "first_publish", "publish:" + postId);
      else if (count >= 5) achievementAwarded = await award(user.uid, "five_publishes", "publish-milestone:5");
      return json(res, 200, { ok: true, duplicate: false, totalPublishedVideos: count, achievementAwarded });
    }

    if (action === "invite") {
      const partnerUid = String(body.partnerUid || "");
      if (!safeUid(partnerUid) || partnerUid === user.uid) return json(res, 400, { error: "Valid other creator UID required." });
      const partnerRecord = await db("/creatorDNA/" + partnerUid);
      if (!partnerRecord) return json(res, 404, { error: "Invited creator must open their profile once before receiving a DNA invitation." });
      const id = crypto.randomBytes(16).toString("hex");
      const invite = {
        id, participants: { [user.uid]: true, [partnerUid]: true },
        inviterUid: user.uid, inviteeUid: partnerUid,
        postId: String(body.postId || "").slice(0, 160),
        status: "pending", createdAt: Date.now(), updatedAt: Date.now()
      };
      await db("/creatorDnaCollaborations/" + id, { method: "PUT", body: JSON.stringify(invite) });
      return json(res, 201, { invite });
    }

    if (action === "list") {
      const rows = await db("/creatorDnaCollaborations") || {};
      const items = Object.entries(rows)
        .filter(([, item]) => item?.participants?.[user.uid] === true)
        .map(([id, item]) => ({ id, ...item }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
        .slice(0, 100);
      return json(res, 200, { items });
    }

    if (action === "respond") {
      const collaborationId = String(body.collaborationId || "");
      const accept = body.accept === true;
      if (!/^[a-f0-9]{32}$/.test(collaborationId)) return json(res, 400, { error: "Invalid collaboration ID." });
      const response = await dbTransaction("/creatorDnaCollaborations/" + collaborationId, current => {
        if (!current || current.inviteeUid !== user.uid || current.status !== "pending") return;
        current.status = accept ? "accepted" : "declined";
        current.respondedAt = Date.now();
        current.updatedAt = Date.now();
        return current;
      });
      if (!response.committed) return json(res, 403, { error: "Invitation is not available to this account." });
      if (accept) {
        const inviter = response.value.inviterUid;
        await Promise.all([ensureRecord(user.uid), ensureRecord(inviter)]);
        for (const uid of [user.uid, inviter]) {
          await db("/creatorDNA/" + uid + "/collaborations/" + collaborationId, {
            method: "PUT",
            body: JSON.stringify({ partnerUid: uid === user.uid ? inviter : user.uid, status: "accepted", createdAt: Date.now() })
          });
          await dbTransaction("/creatorDNA/" + uid + "/evolution", current => {
            current = current || {};
            current.collaborations = Math.max(0, Number(current.collaborations) || 0) + 1;
            return current;
          });
          await award(uid, "first_collab", "collab:" + collaborationId);
          const dna = await db("/creatorDNA/" + uid);
          if (Number(dna?.evolution?.collaborations) >= 10) await award(uid, "ten_collabs", "collaboration-milestone:10");
        }
      }
      return json(res, 200, { ok: true, status: response.value.status });
    }

    return json(res, 400, { error: "Unknown Creator DNA action." });
  } catch (error) {
    console.error("Creator DNA API error:", error);
    return json(res, 503, { error: "Creator DNA service temporarily unavailable." });
  }
};
