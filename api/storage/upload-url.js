const { PutObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { verifyUser, json, cors } = require("../_lib/firebase");
const { config, makeObjectKey } = require("../_lib/b2");

const MAX_BYTES = 1024 * 1024 * 1024;
const MIME = /^(video\/(mp4|quicktime|webm|3gpp)|image\/(jpeg|png|webp|gif)|audio\/(mpeg|mp4|aac|wav|x-wav|ogg)|application\/pdf)$/i;

module.exports = async function(req, res) {
  cors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const user = await verifyUser(req);
    if (!user) return json(res, 401, { error: "Please log in again." });
    const body = req.body || {};
    const category = String(body.category || "");
    const contentType = String(body.contentType || "").toLowerCase().trim();
    const filename = String(body.filename || "upload.bin");
    const size = Number(body.size);
    if (!MIME.test(contentType)) return json(res, 400, { error: "Unsupported media type." });
    if (!Number.isFinite(size) || size < 1 || size > MAX_BYTES) return json(res, 400, { error: "File size must be between 1 byte and 1 GB." });
    const { client, bucket } = config();
    const key = makeObjectKey(user.uid, category, filename);
    const command = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType });
    const uploadUrl = await getSignedUrl(client, command, { expiresIn: 900 });
    return json(res, 200, { ok: true, uploadUrl, objectKey: key, bucket, contentType, expiresIn: 900, maxBytes: MAX_BYTES });
  } catch (error) {
    console.error("B2 upload URL error:", error);
    return json(res, 503, { error: "Secure upload service is temporarily unavailable." });
  }
};
