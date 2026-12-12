const DEFAULT_CLOUD_NAME = "esfbp8hc";
const DEFAULT_UPLOAD_PRESET = "gen_video_live_upload";

function sendJson(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  return res.status(status).send(JSON.stringify(body));
}

function toSrtTime(seconds) {
  const ms = Math.max(0, Math.round(Number(seconds) * 1000));
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  return String(hours).padStart(2, "0") + ":" +
    String(minutes).padStart(2, "0") + ":" +
    String(secs).padStart(2, "0") + "," +
    String(millis).padStart(3, "0");
}

function makeSrt(segments) {
  return segments.map((segment, index) => {
    const start = Number(segment.start);
    const end = Number(segment.end);
    const text = String(segment.text || "").replace(/\r/g, "").trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || !text) {
      throw new Error("Har subtitle ke start, end aur text sahi dena zaroori hai. Segment " + (index + 1));
    }
    return (index + 1) + "\n" + toSrtTime(start) + " --> " + toSrtTime(end) + "\n" + text;
  }).join("\n\n") + "\n";
}

function makeDeliveryUrl(videoUrl, cloudName, subtitlePublicId) {
  const parsed = new URL(videoUrl);
  const prefix = "/" + cloudName + "/video/upload/";
  const marker = parsed.pathname.indexOf(prefix);
  if (marker < 0) throw new Error("Cloudinary video URL ka path samajh nahi aaya.");
  const before = parsed.pathname.slice(0, marker + prefix.length);
  const after = parsed.pathname.slice(marker + prefix.length);
  const layerId = subtitlePublicId.replace(/\//g, ":").replace(/\.srt$/i, "") + ".srt";
  const transform = "l_subtitles:" + layerId + ",co_white,bo_2px_solid_black,g_south";
  parsed.pathname = before + transform + "/" + after;
  return parsed.toString();
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  const cloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUD_NAME || DEFAULT_CLOUD_NAME;
  const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET || process.env.UPLOAD_PRESET || DEFAULT_UPLOAD_PRESET;
  const body = req.body || {};
  const videoUrl = typeof body.url === "string" ? body.url.trim() : "";

  if (!videoUrl) return sendJson(res, 400, { error: "Cloudinary video URL dena zaroori hai." });
  let parsed;
  try { parsed = new URL(videoUrl); } catch {
    return sendJson(res, 400, { error: "Video URL valid nahi hai." });
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "res.cloudinary.com" ||
      !parsed.pathname.includes("/" + cloudName + "/video/upload/")) {
    return sendJson(res, 400, { error: "Isi Cloudinary account ki public video URL use karein." });
  }

  const segments = Array.isArray(body.segments) ? body.segments.slice(0, 500) : [];
  if (!segments.length) return sendJson(res, 400, { error: "Timed subtitle segments dena zaroori hai." });

  try {
    const srt = makeSrt(segments);
    const form = new FormData();
    form.append("upload_preset", uploadPreset);
    form.append("public_id", "gen-live-captions-" + Date.now());
    form.append("file", new Blob([srt], { type: "application/x-subrip" }), "captions.srt");

    const uploadResponse = await fetch("https://api.cloudinary.com/v1_1/" + encodeURIComponent(cloudName) + "/raw/upload", {
      method: "POST",
      body: form
    });
    const uploaded = await uploadResponse.json();
    if (!uploadResponse.ok || !uploaded.public_id) {
      return sendJson(res, 502, {
        error: "Cloudinary subtitle file upload nahi kar saka.",
        details: uploaded.error?.message || "Upload preset raw SRT files ko allow nahi karta ho sakta hai."
      });
    }

    const videoWithSubtitlesUrl = makeDeliveryUrl(videoUrl, cloudName, uploaded.public_id);
    return sendJson(res, 200, {
      success: true,
      subtitleFile: uploaded.secure_url || null,
      videoWithSubtitlesUrl,
      segments: segments.length,
      note: "Cloudinary video transformation URL tayyar hai. Pehli delivery par processing mein waqt lag sakta hai."
    });
  } catch (error) {
    return sendJson(res, 400, { error: error?.message || "Subtitle export tayyar nahi ho saka." });
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 60 };
