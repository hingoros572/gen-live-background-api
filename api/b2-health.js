const crypto = require("crypto");

function json(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  return res.send(JSON.stringify(body));
}

function decode(value) {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

async function verifyFirebaseToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("Firebase ID token required hai.");
  const header = JSON.parse(decode(parts[0]).toString("utf8"));
  const claims = JSON.parse(decode(parts[1]).toString("utf8"));
  const now = Math.floor(Date.now() / 1000);
  if (header.alg !== "RS256" || !header.kid ||
      claims.aud !== "gen-video-live-default" ||
      claims.iss !== "https://securetoken.google.com/gen-video-live-default" ||
      !claims.sub || claims.exp <= now || claims.iat > now + 60) {
    throw new Error("Firebase ID token invalid ya expired hai.");
  }
  const response = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
  if (!response.ok) throw new Error("Firebase verification service unavailable hai.");
  const keys = await response.json();
  const jwk = (keys.keys || []).find(k => k.kid === header.kid && k.alg === "RS256");
  if (!jwk) throw new Error("Firebase signing key nahi mili.");
  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  if (!crypto.verify("RSA-SHA256", Buffer.from(parts[0] + "." + parts[1]), publicKey, decode(parts[2]))) {
    throw new Error("Firebase token signature invalid hai.");
  }
  return claims.sub;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "GET") return json(res, 405, { error: "Method not allowed" });

  const names = ["B2_KEY_ID", "B2_APPLICATION_KEY", "B2_BUCKET_NAME", "B2_ENDPOINT"];
  const missing = names.filter(name => !process.env[name]);
  if (missing.length) return json(res, 503, { status: "incomplete", missing });

  try {
    const auth = String(req.headers.authorization || "");
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (!match) return json(res, 401, { error: "Firebase sign-in token required hai." });
    const uid = await verifyFirebaseToken(match[1]);
    const endpoint = new URL(process.env.B2_ENDPOINT);
    const region = endpoint.hostname.match(/^s3[.]([a-z0-9-]+)[.]backblazeb2[.]com$/i)?.[1];
    if (endpoint.protocol !== "https:" || !region || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) {
      return json(res, 503, { status: "invalid_config", error: "B2_ENDPOINT format invalid hai." });
    }
    return json(res, 200, {
      status: "configured",
      authenticated: true,
      bucketConfigured: true,
      endpointRegion: region,
      bucketName: process.env.B2_BUCKET_NAME,
      user: uid.slice(0, 6) + "…",
      note: "Credentials present hain. Actual B2 upload test abhi baqi hai."
    });
  } catch (error) {
    return json(res, 401, { error: error.message || "Authentication failed." });
  }
};

module.exports.config = { api: { bodyParser: false }, maxDuration: 20 };
