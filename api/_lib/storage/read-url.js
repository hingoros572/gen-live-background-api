const { GetObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { verifyUser, json, cors } = require("../_lib/firebase");
const { config } = require("../_lib/b2");

module.exports = async function(req, res) {
  cors(req, res);
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  try {
    const user = await verifyUser(req);
    if (!user) return json(res, 401, { error: "Please log in again." });
    const key = String(req.body?.objectKey || "");
    if (!key || key.length > 1024 || key.startsWith("/") || key.includes("..") || !/^users\/[a-zA-Z0-9_-]+\/(videos|images|audio|attachments|thumbnails)\/[a-zA-Z0-9._-]+$/.test(key)) {
      return json(res, 400, { error: "Invalid object key." });
    }
    const { client, bucket } = config();
    const isOwner = key.startsWith("users/" + user.uid + "/");
    // Owners may access their own private media. Public media access is granted
    // only when the caller explicitly supplies a postId owned by this same user
    // in a later authorization integration; for now this endpoint is owner-only.
    if (!isOwner) return json(res, 403, { error: "You do not have access to this media." });
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const readUrl = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
    return json(res, 200, { ok: true, readUrl, expiresIn: 900 });
  } catch (error) {
    if (error?.$metadata?.httpStatusCode === 404 || error?.name === "NotFound") return json(res, 404, { error: "Media not found." });
    console.error("B2 read URL error:", error);
    return json(res, 503, { error: "Secure media service is temporarily unavailable." });
  }
};
