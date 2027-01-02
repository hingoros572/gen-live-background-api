const { S3Client, HeadBucketCommand } = require("@aws-sdk/client-s3");

function config() {
  const required = ["B2_KEY_ID", "B2_APPLICATION_KEY", "B2_BUCKET_NAME", "B2_ENDPOINT"];
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length) throw new Error("B2 storage is not configured: " + missing.join(", "));
  const endpoint = process.env.B2_ENDPOINT.replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(endpoint)) throw new Error("B2_ENDPOINT must be a valid HTTPS S3 endpoint");
  return {
    bucket: process.env.B2_BUCKET_NAME,
    client: new S3Client({
      region: "us-east-005",
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.B2_KEY_ID,
        secretAccessKey: process.env.B2_APPLICATION_KEY
      }
    })
  };
}

function safeSegment(value) {
  return String(value || "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100);
}

function makeObjectKey(uid, category, filename) {
  const allowed = new Set(["videos", "images", "audio", "attachments", "thumbnails"]);
  if (!allowed.has(category)) throw new Error("Unsupported media category");
  const cleanName = safeSegment(filename || "upload.bin") || "upload.bin";
  return `users/${safeSegment(uid)}/${category}/${Date.now()}-${cleanName}`;
}

module.exports = { config, safeSegment, makeObjectKey, HeadBucketCommand };
