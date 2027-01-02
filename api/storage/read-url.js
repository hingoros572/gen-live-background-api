const { PutObjectCommand, GetObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { verifyUser, json, cors, db } = require("../_lib/firebase");
const { config, makeObjectKey } = require("../_lib/b2");

const MAX_BYTES = 1024 * 1024 * 1024;
const MIME = /^(video\/(mp4|quicktime|webm|3gpp)|image\/(jpeg|png|webp|gif)|audio\/(mpeg|mp4|aac|wav|x-wav|ogg)|application\/pdf)$/i;
const KEY_PATTERN = /^users\/[a-zA-Z0-9_-]+\/(videos|images|audio|attachments|thumbnails)\/[a-zA-Z0-9._-]+$/;

module.exports = async function(req, res) {
  cors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method === "GET") {
    try {
      const key = String(req.query?.key || "");
      if (!key || key.length > 1024 || key.startsWith("/") || key.includes("..") || !KEY_PATTERN.test(key)) return json(res, 400, { error: "Invalid public media key." });
      const posts = await db("/posts");
      const post = Object.values(posts || {}).find(item => item && String(item.videoStorageProvider || "") === "b2" && String(item.videoStorageKey || "") === key && String(item.privacy || "").toLowerCase() === "public" && key.startsWith("users/" + String(item.ownerId || "") + "/videos/"));
      if (!post) return json(res, 404, { error: "Public video not found." });
      const { client, bucket } = config();
      await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      const readUrl = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(302).setHeader("Location", readUrl).end();
    } catch (error) {
      if (error?.$metadata?.httpStatusCode === 404 || error?.name === "NotFound") return json(res, 404, { error: "Media not found." });
      console.error("B2 public playback error:", error);
      return json(res, 503, { error: "Public video playback is temporarily unavailable." });
    }
  }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const user = await verifyUser(req);
    if (!user) return json(res, 401, { error: "Please log in again." });
    const body = req.body || {};
    const operation = String(req.query?.operation || body.operation || "read");
    const { client, bucket } = config();

    if (operation === "upload") {
      const category = String(body.category || "");
      const contentType = String(body.contentType || "").toLowerCase().trim();
      const filename = String(body.filename || "upload.bin");
      const size = Number(body.size);
      if (!MIME.test(contentType)) return json(res, 400, { error: "Unsupported media type." });
      if (!Number.isFinite(size) || size < 1 || size > MAX_BYTES) return json(res, 400, { error: "File size must be between 1 byte and 1 GB." });
      const key = makeObjectKey(user.uid, category, filename);
      const command = new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType });
      const uploadUrl = await getSignedUrl(client, command, { expiresIn: 900 });
      return json(res, 200, { ok: true, uploadUrl, objectKey: key, bucket, contentType, expiresIn: 900, maxBytes: MAX_BYTES });
    }

    if (operation !== "read") return json(res, 400, { error: "Unsupported storage operation." });
    const key = String(body.objectKey || "");
    if (!key || key.length > 1024 || key.startsWith("/") || key.includes("..") || !KEY_PATTERN.test(key)) {
      return json(res, 400, { error: "Invalid object key." });
    }
    if (!key.startsWith("users/" + user.uid + "/")) return json(res, 403, { error: "You do not have access to this media." });
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const readUrl = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
    return json(res, 200, { ok: true, readUrl, expiresIn: 900 });
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 404 || error?.name === "NotFound") return json(res, 404, { error: "Media not found." });
    console.error("B2 storage URL error:", error);
    return json(res, 503, { error: "Secure storage service is temporarily unavailable." });
  }
};
