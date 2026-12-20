const crypto = require("crypto");

const FIREBASE_PROJECT_ID = "gen-video-live-default";
const MAX_URL_TTL_SECONDS = 300;
const ALLOWED_TYPES = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

function sendJson(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  return res.send(JSON.stringify(body));
}

function base64UrlDecode(value) {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function encodeRfc3986(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, ch =>
    "%" + ch.charCodeAt(0).toString(16).toUpperCase()
  );
}

function sha256(value, encoding) {
  return crypto.createHash("sha256").update(value).digest(encoding || undefined);
}

function hmac(key, value, encoding) {
  return crypto.createHmac("sha256", key).update(value).digest(encoding || undefined);
}

async function verifyFirebaseIdToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new Error("Firebase sign-in token valid nahi.");

  const header = JSON.parse(base64UrlDecode(parts[0]).toString("utf8"));
  const claims = JSON.parse(base64UrlDecode(parts[1]).toString("utf8"));
  if (header.alg !== "RS256" || !header.kid) throw new Error("Firebase token algorithm invalid hai.");

  const now = Math.floor(Date.now() / 1000);
  if (
    claims.aud !== FIREBASE_PROJECT_ID ||
    claims.iss !== "https://securetoken.google.com/" + FIREBASE_PROJECT_ID ||
    !claims.sub ||
    claims.sub.length > 128 ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= now ||
    !Number.isFinite(claims.iat) ||
    claims.iat > now + 60
  ) {
    throw new Error("Firebase sign-in token expired ya invalid hai.");
  }

  const jwksResponse = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
  if (!jwksResponse.ok) throw new Error("Firebase token verification service unavailable hai.");
  const jwks = await jwksResponse.json();
  const jwk = (jwks.keys || []).find(key => key.kid === header.kid && key.alg === "RS256");
  if (!jwk) throw new Error("Firebase token signing key nahi mili.");

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const signingInput = parts[0] + "." + parts[1];
  const valid = crypto.verify(
    "RSA-SHA256",
    Buffer.from(signingInput),
    publicKey,
    base64UrlDecode(parts[2])
  );
  if (!valid) throw new Error("Firebase sign-in token signature invalid hai.");
  return claims.sub;
}

function createPresignedPutUrl({ endpoint, bucket, keyId, applicationKey, objectKey, contentType }) {
  const endpointUrl = new URL(endpoint);
  if (endpointUrl.protocol !== "https:" || endpointUrl.pathname !== "/" || endpointUrl.search || endpointUrl.hash) {
    throw new Error("B2_ENDPOINT HTTPS S3 endpoint hona chahiye.");
  }

  const host = endpointUrl.host;
  const region = host.match(/^s3[.]([a-z0-9-]+)[.]backblazeb2[.]com$/i)?.[1];
  if (!region) throw new Error("B2_ENDPOINT Backblaze S3 endpoint nahi lagta.");

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|[.]\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const service = "s3";
  const scope = dateStamp + "/" + region + "/" + service + "/aws4_request";
  const canonicalUri = "/" + encodeRfc3986(bucket) + "/" + objectKey.split("/").map(encodeRfc3986).join("/");

  const params = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": keyId + "/" + scope,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": String(MAX_URL_TTL_SECONDS),
    "X-Amz-SignedHeaders": "content-type;host"
  };
  const canonicalQuery = Object.keys(params).sort()
    .map(name => encodeRfc3986(name) + "=" + encodeRfc3986(params[name]))
    .join("&");
  const canonicalHeaders = "content-type:" + contentType + "\nhost:" + host + "\n";
  const signedHeaders = "content-type;host";
  const canonicalRequest = [
    "PUT",
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD"
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256(canonicalRequest, "hex")
  ].join("\n");

  const kDate = hmac("AWS4" + applicationKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, stringToSign, "hex");

  return endpointUrl.origin + canonicalUri + "?" + canonicalQuery + "&X-Amz-Signature=" + signature;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  const keyId = process.env.B2_KEY_ID;
  const applicationKey = process.env.B2_APPLICATION_KEY;
  const bucket = process.env.B2_BUCKET_NAME;
  const endpoint = process.env.B2_ENDPOINT;
  if (!keyId || !applicationKey || !bucket || !endpoint) {
    return sendJson(res, 503, { error: "Backblaze B2 environment variables incomplete hain." });
  }

  try {
    const authorization = String(req.headers.authorization || "");
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) return sendJson(res, 401, { error: "Firebase sign-in token required hai." });
    const userId = await verifyFirebaseIdToken(match[1]);

    const body = req.body || {};
    const contentType = String(body.contentType || "").toLowerCase().trim();
    const extension = ALLOWED_TYPES[contentType];
    if (!extension) {
      return sendJson(res, 400, { error: "Is file type ki upload abhi allowed nahi hai." });
    }

    const objectKey = userId + "/" + Date.now() + "-" + crypto.randomUUID() + "." + extension;
    const uploadUrl = createPresignedPutUrl({
      endpoint,
      bucket,
      keyId,
      applicationKey,
      objectKey,
      contentType
    });

    return sendJson(res, 200, {
      uploadUrl,
      objectKey,
      method: "PUT",
      headers: { "Content-Type": contentType },
      expiresInSeconds: MAX_URL_TTL_SECONDS,
      visibility: "private"
    });
  } catch (error) {
    return sendJson(res, 401, { error: error?.message || "Upload authorization fail ho gayi." });
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 20 };
