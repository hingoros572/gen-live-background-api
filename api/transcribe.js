const MAX_VIDEO_BYTES = 90 * 1024 * 1024;
const MODEL = "gemini-3.5-flash-lite";
const FALLBACK_MODELS = ["gemini-3.1-flash-lite", "gemini-3.5-flash"];

function sendJson(res, status, body) {
  res.status(status).setHeader("Content-Type", "application/json");
  res.send(JSON.stringify(body));
}

function parseJsonText(value) {
  const cleaned = String(value || "").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");
  if (first < 0 || last <= first) throw new Error("AI response JSON format mein nahi aaya.");
  return JSON.parse(cleaned.slice(first, last + 1));
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function callGemini(apiKey, parts, temperature = 0.1) {
  const models = [MODEL, ...FALLBACK_MODELS];
  let lastError = null;
  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      let response;
      let result = {};
      try {
        response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent?key=" + encodeURIComponent(apiKey), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: { temperature, responseMimeType: "application/json" }
          })
        });
        result = await response.json().catch(() => ({}));
      } catch (networkError) {
        lastError = networkError;
        if (attempt < 2) {
          await sleep(1200 * (attempt + 1));
          continue;
        }
        break;
      }
      if (response.ok) {
        const text = result?.candidates?.[0]?.content?.parts?.map(x => x.text || "").join("\n") || "";
        return parseJsonText(text);
      }
      const message = result?.error?.message || "Gemini AI request fail ho gayi.";
      lastError = new Error(message);
      lastError.status = response.status;
      const temporary = [429, 500, 502, 503, 504].includes(response.status);
      if (!temporary) throw lastError;
      if (attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after") || 0);
        const waitMs = retryAfter > 0 ? Math.min(8000, retryAfter * 1000) : 1200 * Math.pow(2, attempt);
        await sleep(waitMs);
      }
    }
  }
  throw new Error("AI subtitle service abhi busy hai. Automatic retry aur backup models bhi try kiye gaye, lekin service ne response nahi diya. Thori dair baad dobara koshish karein. " + (lastError?.message || ""));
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
    body: JSON.stringify({ file: { display_name: "gen-video-live-captions-" + Date.now() } })
  });
  if (!start.ok) throw new Error("Gemini file upload start nahi hui: " + (await start.text()).slice(0, 500));
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Gemini upload URL nahi mili.");
  const uploaded = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
      "Content-Type": mimeType
    },
    body: bytes
  });
  const fileResult = await uploaded.json();
  if (!uploaded.ok || !fileResult?.file?.name) throw new Error(fileResult?.error?.message || "Gemini video upload fail ho gayi.");
  return fileResult.file;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  if (req.method === "OPTIONS") return res.status(204).end();

  // Safe deployment diagnostic: exposes configuration status only, never the API key.
  if (req.method === "GET") {
    return sendJson(res, 200, {
      ok: true,
      service: "Gen Video Live AI Subtitles",
      model: MODEL,
      geminiApiKeyConfigured: !!process.env.GEMINI_API_KEY
    });
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return sendJson(res, 503, { error: "Vercel environment variable GEMINI_API_KEY set nahi hai." });

  const body = req.body || {};
  const action = ["translate", "translate-description", "generate-description"].includes(body.action) ? body.action : "transcribe";

  let stage = action === "translate" ? "translate" : "validate";
  try {
    if (action === "generate-description") {
      stage = "gemini_generate_description";
      const titleSeed = String(body.title || "").trim().slice(0, 200);
      const idea = String(body.idea || "").trim().slice(0, 3000);
      if (!titleSeed && !idea) return sendJson(res, 400, { error: "Video ka title ya idea likhna zaroori hai." });
      const topic = titleSeed || idea;
      const generated = await callGemini(apiKey, [{
        text: "You generate social-video post copy. The creator supplied this exact topic/title: " + JSON.stringify(topic) + ". This exact topic is the ONLY subject. Do not write generic phrases such as 'check out my latest video'. The description MUST clearly explain this exact topic and MUST include the exact topic phrase at least once. Create a specific engaging description of 2-4 sentences and 3-6 relevant hashtags. Return a suggested title that is a concise version of the same topic (maximum 80 characters). Use the same language and script as the topic. Never switch to another subject, never reuse a generic stock answer, and do not invent facts, people, places, events, or claims. Return JSON with keys title, description, and hashtags (array of hashtag strings)."
      }], 0.9);
      const title = String(generated.title || "").trim().slice(0, 100);
      const description = String(generated.description || "").trim().slice(0, 4000);
      const hashtags = Array.isArray(generated.hashtags) ? generated.hashtags.map(x => String(x || "").trim()).filter(x => /^#[\\p{L}\\p{N}_]+$/u.test(x)).slice(0, 8) : [];
      if (!title || !description) throw new Error("AI ne title ya description complete nahi banayi.");
      return sendJson(res, 200, { title, description, hashtags });
    }

    if (action === "translate-description") {
      stage = "gemini_translate_description";
      const language = String(body.language || "").trim().slice(0, 40);
      const description = String(body.description || "").trim().slice(0, 12000);
      if (!language || !description) return sendJson(res, 400, { error: "Language aur description zaroori hain." });
      const translated = await callGemini(apiKey, [{
        text: "Translate this complete video description into " + language + ". Preserve all factual details, scene sequence, and paragraph structure. Do not summarize, add facts, or omit information. Return JSON only in this exact shape: {\"description\":\"full translated description\"}. Source: " + JSON.stringify(description)
      }]);
      const translatedDescription = String(translated.description || "").trim();
      if (!translatedDescription) throw new Error("Description translation empty aayi.");
      return sendJson(res, 200, { description: translatedDescription });
    }

    if (action === "translate") {
      stage = "gemini_translate";
      const language = String(body.language || "").trim().slice(0, 40);
      const segments = Array.isArray(body.segments) ? body.segments.slice(0, 150) : [];
      if (!language || !segments.length) return sendJson(res, 400, { error: "Language aur subtitle segments zaroori hain." });
      const safeSegments = segments.map((x, i) => ({ id: String(x.id ?? i), text: String(x.text || "").slice(0, 500) }));
      const translated = await callGemini(apiKey, [{
        text: "Translate each subtitle text into " + language + ". Preserve every id and return only JSON in this exact shape: {\"segments\":[{\"id\":\"same id\",\"text\":\"translated subtitle\"}]}. Do not merge or omit segments. Input: " + JSON.stringify(safeSegments)
      }]);
      return sendJson(res, 200, { segments: Array.isArray(translated.segments) ? translated.segments : [] });
    }

    const mediaUrl = typeof body.url === "string" ? body.url.trim() : "";
    if (!mediaUrl) return sendJson(res, 400, { error: "Cloudinary video URL dena zaroori hai." });
    let parsed;
    try { parsed = new URL(mediaUrl); } catch { return sendJson(res, 400, { error: "Video URL valid nahi." }); }
  const cloudinaryVideo = parsed.protocol === "https:" && parsed.hostname === "res.cloudinary.com" && parsed.pathname.includes("/video/upload/");
  const b2Video = parsed.protocol === "https:" && parsed.hostname === "s3.us-east-005.backblazeb2.com" && parsed.pathname.startsWith("/gen-video-live-storage/users/");
  if (!cloudinaryVideo && !b2Video) return sendJson(res, 400, { error: "Sirf verified Cloudinary ya B2 video URL allowed hai." });

    stage = "cloudinary_download";
    const videoResponse = await fetch(mediaUrl);
    if (!videoResponse.ok) return sendJson(res, 502, { error: "Cloudinary se video download nahi hui." });
    const mimeType = (videoResponse.headers.get("content-type") || "video/mp4").split(";")[0];
    const declaredLength = Number(videoResponse.headers.get("content-length") || 0);
    if (declaredLength > MAX_VIDEO_BYTES) return sendJson(res, 413, { error: "AI captions ke liye video 90 MB se chhoti honi chahiye." });
    const bytes = Buffer.from(await videoResponse.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_VIDEO_BYTES) return sendJson(res, 413, { error: "Video file empty hai ya 90 MB se bari hai." });

    stage = "gemini_file_upload";
    const file = await uploadGeminiFile(apiKey, bytes, mimeType);
    stage = "gemini_file_processing";
    let activeFile = file;
    for (let attempt = 0; attempt < 15 && activeFile.state === "PROCESSING"; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      const statusResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/" + file.name + "?key=" + encodeURIComponent(apiKey));
      const statusData = await statusResponse.json();
      if (!statusResponse.ok) throw new Error(statusData?.error?.message || "Gemini video processing status nahi mil saka.");
      activeFile = statusData;
    }
    if (activeFile.state && activeFile.state !== "ACTIVE") throw new Error("Gemini video abhi process nahi kar saka. Thori dair baad dobara koshish karein.");
    const prompt = "Transcribe all intelligible spoken audio in this video verbatim. Detect Urdu, English, and code-switching automatically. Preserve the exact language and writing script spoken in each segment (Urdu in Urdu script, English in Latin script); never transliterate Urdu into Hindi or invent words. If speakers switch between Urdu and English, keep each phrase in its original language and order. Return JSON only: {\"detectedLanguage\":\"Urdu\",\"segments\":[{\"start\":0.0,\"end\":2.1,\"text\":\"spoken words\"}]}. detectedLanguage must be English, Urdu, Urdu-English mixed, another detected language, or null when speech is unclear. Use accurate start/end timestamps in seconds relative to the beginning of the video. Make readable short subtitle chunks, usually 2 to 8 words, keep all speech in order, omit music-only sections, and return an empty segments array if there is no intelligible speech." +
      (Number.isFinite(Number(body.startSeconds)) && Number(body.startSeconds) > 0 ? " Only include speech at or after " + Number(body.startSeconds) + " seconds." : "") +
      (Number.isFinite(Number(body.endSeconds)) && Number(body.endSeconds) > 0 ? " Stop at " + Number(body.endSeconds) + " seconds." : "");
    stage = "gemini_transcription";
    let transcript;
    try {
      transcript = await callGemini(apiKey, [{ fileData: { mimeType: file.mimeType || mimeType, fileUri: file.uri } }, { text: prompt }]);
    } finally {
      if (file.name) fetch("https://generativelanguage.googleapis.com/v1beta/" + file.name + "?key=" + encodeURIComponent(apiKey), { method: "DELETE" }).catch(() => {});
    }

    const segments = (Array.isArray(transcript.segments) ? transcript.segments : [])
      .map(x => ({ start: Math.max(0, Number(x.start) || 0), end: Math.max(0, Number(x.end) || 0), text: String(x.text || "").trim() }))
      .filter(x => x.text && x.end > x.start)
      .slice(0, 500);
    return sendJson(res, 200, { segments, detectedLanguage: transcript.detectedLanguage || null });
  } catch (error) {
    return sendJson(res, 502, { error: error?.message || "AI captions process nahi ho sake.", stage });
  }
};

module.exports.config = { api: { bodyParser: { sizeLimit: "1mb" } }, maxDuration: 60 };
