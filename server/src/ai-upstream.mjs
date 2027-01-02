/** Third-party AI provider protocols used by the unified company model router. */
export const AI_PROTOCOLS = [
  { id: "openai", label: "OpenAI Chat Completions" },
  { id: "anthropic", label: "Anthropic Messages" },
  { id: "gemini", label: "Google Gemini" },
];

export class UpstreamError extends Error {
  constructor(message, opts = {}) {
    super(message);
    this.name = "UpstreamError";
    this.status = Number(opts.status) || 0;
    this.body = String(opts.body || "");
  }
}

function redactText(value, apiKey) {
  let out = String(value ?? "");
  const key = String(apiKey || "");
  if (key) {
    out = out.split(key).join("***");
    try { out = out.split(encodeURIComponent(key)).join("***"); } catch {}
  }
  return out;
}
export { redactText as redactUpstreamText };

/** Accept origin URLs or full API roots. Only append a default version to a bare origin. */
export function normalizeUpstreamBase(protocol, raw) {
  if (!AI_PROTOCOLS.some((p) => p.id === protocol)) throw new UpstreamError("不支持的 API 协议", { status: 0 });
  let u;
  try { u = new URL(String(raw || "").trim()); } catch { throw new UpstreamError("API 地址不是有效 URL", { status: 0 }); }
  if (!["http:", "https:"].includes(u.protocol)) throw new UpstreamError("API 地址仅支持 http/https", { status: 0 });
  u.hash = ""; u.search = "";
  let p = u.pathname.replace(/\/+$/, "");
  const stripSuffix = (suffix) => {
    if (p.toLowerCase().endsWith(suffix)) p = p.slice(0, -suffix.length).replace(/\/+$/, "");
  };
  if (protocol === "openai") {
    stripSuffix("/chat/completions");
    stripSuffix("/models");
    if (!p) p = "/v1";
  } else if (protocol === "anthropic") {
    stripSuffix("/messages");
    stripSuffix("/models");
    if (!p) p = "/v1";
  } else if (protocol === "gemini") {
    if (!p) p = "/v1beta";
    else p = p.replace(/\/models(?:\/[^/]+)?(?::generateContent)?$/i, "");
  }
  u.pathname = p || "/";
  return u.toString().replace(/\/+$/, "");
}

function errorDetail(data, raw) {
  const candidate = data?.error?.message ?? data?.error?.error?.message ?? data?.message ?? data?.msg ?? data?.error ?? data?.detail;
  if (candidate && typeof candidate === "object") return JSON.stringify(candidate).slice(0, 300);
  if (candidate) return String(candidate).replace(/\s+/g, " ").slice(0, 300);
  return String(raw || "").replace(/\s+/g, " ").slice(0, 300);
}

async function requestJson(url, opts, fetchImpl, timeoutMs, apiKey) {
  let res;
  try {
    res = await fetchImpl(url, { method: opts.method || "GET", headers: opts.headers || {}, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    const reason = err?.name === "TimeoutError" || err?.name === "AbortError" ? "请求超时" : String(err?.message || err);
    throw new UpstreamError(redactText("无法连接上游：" + reason, apiKey), { status: 0 });
  }
  let raw = "";
  try { raw = await res.text(); } catch (err) { throw new UpstreamError(redactText("读取上游响应失败：" + String(err?.message || err), apiKey), { status: res.status }); }
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch {}
  if (!res.ok) {
    const detail = errorDetail(data, raw);
    throw new UpstreamError(redactText("上游返回 HTTP " + res.status + (detail ? "：" + detail : ""), apiKey), { status: res.status, body: redactText(raw.slice(0, 2000), apiKey) });
  }
  if (data === null || typeof data !== "object") throw new UpstreamError(redactText("上游返回了无法解析的响应", apiKey), { status: res.status, body: redactText(raw.slice(0, 2000), apiKey) });
  return data;
}

function collectModelRows(protocol, data) {
  const rows = [];
  if (protocol === "gemini") {
    for (const item of Array.isArray(data?.models) ? data.models : []) {
      let id = String(item?.name || item?.id || "").trim();
      id = id.replace(/^models\//, "");
      if (!id) continue;
      rows.push({ id, displayName: String(item?.displayName || item?.display_name || id).slice(0, 160) });
    }
  } else {
    const list = Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : []));
    for (const item of list) {
      const id = String(typeof item === "string" ? item : (item?.id || item?.name || item?.model || "")).trim();
      if (!id) continue;
      rows.push({ id, displayName: String((typeof item === "object" && (item?.display_name || item?.displayName || item?.name)) || id).slice(0, 160) });
    }
  }
  const seen = new Set();
  return rows.filter((r) => { if (seen.has(r.id)) return false; seen.add(r.id); return true; }).slice(0, 1000);
}

/** Fetch models exposed by a provider URL/key. Throws UpstreamError with secrets redacted. */
export async function discoverUpstreamModels({ protocol, baseUrl, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 30000 }) {
  const key = String(apiKey || "").trim();
  if (!key) throw new UpstreamError("请填写 API 密钥", { status: 0 });
  const base = normalizeUpstreamBase(protocol, baseUrl);
  try {
    let data;
    if (protocol === "openai") {
      data = await requestJson(base + "/models", { headers: { Authorization: "Bearer " + key, Accept: "application/json" } }, fetchImpl, timeoutMs, key);
    } else if (protocol === "anthropic") {
      data = await requestJson(base + "/models?limit=1000", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01", Accept: "application/json" } }, fetchImpl, timeoutMs, key);
    } else {
      data = await requestJson(base + "/models?pageSize=1000&key=" + encodeURIComponent(key), { headers: { Accept: "application/json" } }, fetchImpl, timeoutMs, key);
    }
    const models = collectModelRows(protocol, data);
    if (!models.length) throw new UpstreamError("验证成功，但上游没有返回可用模型", { status: 0 });
    return models;
  } catch (err) {
    if (err instanceof UpstreamError) throw new UpstreamError(redactText(err.message, key), { status: err.status, body: redactText(err.body, key) });
    throw new UpstreamError(redactText(String(err?.message || err), key), { status: 0 });
  }
}

function mergeTurns(turns, assistantRole) {
  const out = [];
  for (const t of turns || []) {
    const role = t.role === "assistant" ? assistantRole : "user";
    const content = String(t.content ?? "").trim();
    if (!content) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content += "\n\n" + content;
    else out.push({ role, content });
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

function withImageBlocks(turns, images, buildBlock) {
  if (!images.length) return turns;
  const out = turns.map((t) => ({ ...t }));
  let idx = out.length - 1;
  while (idx >= 0 && out[idx].role !== "user") idx -= 1;
  if (idx < 0) { out.push({ role: "user", content: "" }); idx = out.length - 1; }
  out[idx].blocks = [{ type: "text", text: out[idx].content }, ...images.map(buildBlock)];
  return out;
}

function extractOpenAiText(data) {
  const choice = data?.choices?.[0];
  const msg = choice?.message;
  if (typeof msg?.content === "string") return msg.content;
  if (Array.isArray(msg?.content)) return msg.content.map((p) => typeof p === "string" ? p : (p?.text || p?.content || "")).join("");
  if (typeof choice?.text === "string") return choice.text;
  if (typeof data?.output_text === "string") return data.output_text;
  return "";
}

/** Send one chat turn set to an upstream provider and return its plain-text answer. */
export async function chatUpstream({ protocol, baseUrl, apiKey, model, system = "", turns = [], images = [], fetchImpl = globalThis.fetch, timeoutMs = 120000 }) {
  const key = String(apiKey || "").trim();
  const modelId = String(model || "").replace(/^models\//, "").trim();
  if (!key) throw new UpstreamError("上游供应商尚未配置 API 密钥", { status: 0 });
  if (!modelId) throw new UpstreamError("上游模型名称不能为空", { status: 0 });
  const base = normalizeUpstreamBase(protocol, baseUrl);
  const imgs = Array.isArray(images) ? images.filter((i) => i && i.data && i.mimeType) : [];
  try {
    let reply = "";
    if (protocol === "openai") {
      const merged = mergeTurns(turns, "assistant");
      const withImgs = withImageBlocks(merged, imgs, (img) => ({ type: "image_url", image_url: { url: "data:" + img.mimeType + ";base64," + img.data } }));
      const messages = [];
      if (system) messages.push({ role: "system", content: system });
      for (const t of withImgs) {
        const content = t.blocks ? t.blocks.map((b) => b.type === "text" ? { type: "text", text: b.text } : b) : t.content;
        messages.push({ role: t.role, content });
      }
      const data = await requestJson(base + "/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + key, "Content-Type": "application/json", Accept: "application/json" }, body: { model: modelId, messages, stream: false } }, fetchImpl, timeoutMs, key);
      reply = extractOpenAiText(data);
    } else if (protocol === "anthropic") {
      const merged = mergeTurns(turns, "assistant");
      const withImgs = withImageBlocks(merged, imgs, (img) => ({ type: "image", source: { type: "base64", media_type: img.mimeType, data: img.data } }));
      const messages = withImgs.map((t) => ({ role: t.role, content: t.blocks ? t.blocks.map((b) => b.type === "text" ? { type: "text", text: b.text } : b) : t.content }));
      const body = { model: modelId, max_tokens: 4096, messages };
      if (system) body.system = system;
      const data = await requestJson(base + "/messages", { method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json", Accept: "application/json" }, body }, fetchImpl, timeoutMs, key);
      if (typeof data?.content === "string") reply = data.content;
      else if (Array.isArray(data?.content)) reply = data.content.filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text).join("");
    } else if (protocol === "gemini") {
      const merged = mergeTurns(turns, "model");
      const withImgs = withImageBlocks(merged, imgs, (img) => ({ inlineData: { mimeType: img.mimeType, data: img.data } }));
      const contents = withImgs.map((t) => {
        const parts = t.blocks ? t.blocks.map((b) => b.type === "text" ? { text: b.text } : b) : [{ text: t.content }];
        return { role: t.role, parts };
      });
      const body = { contents, generationConfig: { maxOutputTokens: 4096 } };
      if (system) body.systemInstruction = { parts: [{ text: system }] };
      const data = await requestJson(base + "/models/" + encodeURIComponent(modelId) + ":generateContent?key=" + encodeURIComponent(key), { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body }, fetchImpl, timeoutMs, key);
      const parts = data?.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) reply = parts.filter((p) => p && typeof p.text === "string" && !p.thought).map((p) => p.text).join("");
    } else {
      throw new UpstreamError("不支持的 API 协议", { status: 0 });
    }
    const finalText = String(reply || "").trim();
    if (!finalText) throw new UpstreamError("上游模型没有返回文本内容", { status: 200 });
    return { text: finalText, finishReason: "completed", protocol };
  } catch (err) {
    if (err instanceof UpstreamError) throw new UpstreamError(redactText(err.message, key), { status: err.status, body: redactText(err.body, key) });
    throw new UpstreamError(redactText(String(err?.message || err), key), { status: 0 });
  }
}
