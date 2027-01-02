const MAX_VIDEO_BYTES = 90 * 1024 * 1024;
const MODEL = "gemini-3.5-flash-lite";
const sendJson = (res, status, body) => res.status(status).setHeader("Content-Type", "application/json").send(JSON.stringify(body));

function parseJsonText(value) {
  const cleaned = String(value || "").replace(/^\x60\x60\x60(?:json)?\s*/i, "").replace(/\s*\x60\x60\x60$/, "").trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("AI response JSON format mein nahi aaya.");
  return JSON.parse(cleaned.slice(first, last + 1));
}

async function uploadGeminiFile(apiKey, bytes, mimeType) {
  const start = await fetch("https://generativelanguage.googleapis.com/upload/v1beta/files?key=" + encodeURIComponent(apiKey), {
    method: "POST",
    headers: {
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.length),
      "X-Goog-Upload-Header-Content-Type": mimeType,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ file: { display_name: "gen-video-live-analysis-" + Date.now() } })
  });
  if (!start.ok) throw new Error("Gemini video upload start nahi hui: " + (await start.text()).slice(0, 350));
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Gemini upload URL nahi mili.");
  const uploaded = await fetch(uploadUrl, {
    method: "POST",
    headers: { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize", "Content-Type": mimeType },
    body: bytes
  });
  const result = await uploaded.json();
  if (!uploaded.ok || !result?.file?.name) throw new Error(result?.error?.message || "Gemini video upload fail ho gayi.");
  return result.file;
}

async function analyzeWithGemini(apiKey, file) {
  const prompt = [
    "Analyze the complete video, including visual frames and audible speech where intelligible.",
    "Do not guess identities, locations, brands, events, or facts that are not clearly supported by the video.",
    "Write a detailed, factual description of the full video, not a short generic sentence. Mention the sequence of scenes and what visibly happens.",
    "Identify visible objects, people only by generic visible role (never infer identity), activities/actions, setting, scene changes, and relevant context.",
    "Suggest 3 to 8 relevant hashtags based only on content. Return a neutral content-safety observation, not a legal or copyright verdict.",
    "Return JSON only with this exact shape:",
    "{\"title\":\"short factual title\",\"description\":\"detailed complete description\",\"detectedLanguage\":\"language name or null\",\"objects\":[\"...\"],\"activities\":[\"...\"],\"scenes\":[{\"start\":0,\"end\":3,\"description\":\"...\"}],\"hashtags\":[\"#...\"],\"contentSignals\":[\"neutral observable signal or empty\"]}",
    "Use timestamps in seconds for scenes. If speech is unclear, do not invent a transcript."
  ].join(" ");
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent?key=" + encodeURIComponent(apiKey), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ fileData: { mimeType: file.mimeType, fileUri: file.uri } }, { text: prompt }] }],
      generationConfig: { temperature: 0.15, responseMimeType: "application/json" }
    })
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result?.error?.message || "Gemini video analysis fail ho gaya.");
  const text = result?.candidates?.[0]?.content?.parts?.map(part => part.text || "").join("\n") || "";
  return parseJsonText(text);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method === "GET") return sendJson(res, 200, {
    ok: true, service: "Gen Video Live AI Video Analysis", model: MODEL,
    geminiApiKeyConfigured: !!process.env.GEMINI_API_KEY
  });
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return sendJson(res, 405, { error: "Method not allowed" });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return sendJson(res, 503, { error: "Vercel environment variable GEMINI_API_KEY set nahi hai." });
  const url = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  if (!url) return sendJson(res, 400, { error: "Cloudinary video URL dena zaroori hai." });
  let parsed;
  try { parsed = new URL(url); } catch { return sendJson(res, 400, { error: "Video URL valid nahi." }); }
  const cloudinaryVideo = parsed.protocol === "https:" && parsed.hostname === "res.cloudinary.com" && parsed.pathname.includes("/video/upload/");
  const b2Video = parsed.protocol === "https:" && parsed.hostname === "s3.us-east-005.backblazeb2.com" && parsed.pathname.startsWith("/gen-video-live-storage/users/");
  if (!cloudinaryVideo && !b2Video) return sendJson(res, 400, { error: "Sirf verified Cloudinary ya B2 video URL allowed hai." });
  let file = null;
  try {
    const videoResponse = await fetch(url);
    if (!videoResponse.ok) return sendJson(res, 502, { error: "Cloudinary se video download nahi hui." });
    const mimeType = (videoResponse.headers.get("content-type") || "video/mp4").split(";")[0];
    const length = Number(videoResponse.headers.get("content-length") || 0);
    if (length > MAX_VIDEO_BYTES) return sendJson(res, 413, { error: "AI analysis ke liye video 90 MB se chhoti honi chahiye." });
    const bytes = Buffer.from(await videoResponse.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_VIDEO_BYTES) return sendJson(res, 413, { error: "Video empty hai ya 90 MB se bari hai." });
    file = await uploadGeminiFile(apiKey, bytes, mimeType);
    let activeFile = file;
    for (let attempt = 0; attempt < 25 && activeFile.state === "PROCESSING"; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      const statusResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/" + file.name + "?key=" + encodeURIComponent(apiKey));
      const statusData = await statusResponse.json();
      if (!statusResponse.ok) throw new Error(statusData?.error?.message || "Gemini processing status nahi mil saka.");
      activeFile = statusData;
    }
    if (activeFile.state && activeFile.state !== "ACTIVE") throw new Error("Gemini video abhi analyze nahi kar saka. Dobara koshish karein.");
    const result = await analyzeWithGemini(apiKey, { ...file, mimeType: file.mimeType || mimeType });
    const cleanList = value => Array.isArray(value) ? value.map(item => String(item || "").trim()).filter(Boolean).slice(0, 40) : [];
    const scenes = Array.isArray(result.scenes) ? result.scenes.slice(0, 80).map(scene => ({
      start: Math.max(0, Number(scene.start) || 0),
      end: Math.max(0, Number(scene.end) || 0),
      description: String(scene.description || "").trim().slice(0, 1200)
    })).filter(scene => scene.end > scene.start && scene.description) : [];
    const description = String(result.description || "").trim().slice(0, 12000);
    if (!description) throw new Error("AI ne detailed video description generate nahi ki.");
    return sendJson(res, 200, {
      title: String(result.title || "").trim().slice(0, 180),
      description,
      detectedLanguage: result.detectedLanguage || null,
      objects: cleanList(result.objects),
      activities: cleanList(result.activities),
      scenes,
      hashtags: cleanList(result.hashtags).map(tag => tag.startsWith("#") ? tag : "#" + tag.replace(/^#+/, "")),
      contentSignals: cleanList(result.contentSignals)
    });
  } catch (error) {
    return sendJson(res, 502, { error: error?.message || "AI video analysis complete nahi ho saka." });
  } finally {
    if (file?.name) fetch("https://generativelanguage.googleapis.com/v1beta/" + file.name + "?key=" + encodeURIComponent(apiKey), { method: "DELETE" }).catch(() => {});
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 60 };
