export const TOKEN_KEY = "lanlink.token";

export function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; }
}
export function setToken(token) {
  try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch {}
}

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message || "请求失败");
    this.name = "ApiError";
    this.status = status;
    this.code = code || "ERROR";
  }
}

export async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  const token = opts.token !== undefined ? opts.token : getToken();
  if (token) headers.Authorization = "Bearer " + token;
  let body = opts.body;
  if (opts.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(opts.json); }
  let res;
  try { res = await fetch(path, { method: opts.method || "GET", headers, body }); }
  catch { throw new ApiError(0, "NETWORK", "无法连接服务器，请检查局域网连接"); }
  const ct = res.headers.get("content-type") || "";
  let data = null;
  if (ct.includes("application/json")) { try { data = await res.json(); } catch {} }
  if (!res.ok) {
    const err = data && data.error ? data.error : {};
    throw new ApiError(res.status, err.code || "ERROR", err.message || ("请求失败（" + res.status + "）"));
  }
  return data;
}

export function fileUrl(fileId, download = false) {
  return "/api/files/" + encodeURIComponent(fileId) + "/content?token=" + encodeURIComponent(getToken()) + (download ? "&download=1" : "");
}

export async function fetchFileText(fileId) {
  let res;
  try { res = await fetch(fileUrl(fileId)); } catch { throw new ApiError(0, "NETWORK", "无法获取文件内容"); }
  if (!res.ok) throw new ApiError(res.status, "FILE", "无法读取文件内容");
  return await res.text();
}

export function uploadFile(file, opts = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/files");
    xhr.setRequestHeader("Authorization", "Bearer " + getToken());
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name || "file"));
    xhr.setRequestHeader("X-File-Mime", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-Duration", String(Math.max(0, Math.round(opts.duration || 0))));
    xhr.upload.onprogress = (ev) => { if (opts.onProgress && ev.lengthComputable) opts.onProgress(Math.round(ev.loaded / ev.total * 100)); };
    xhr.onload = () => {
      let data = null; try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else { const err = data && data.error ? data.error : {}; reject(new ApiError(xhr.status, err.code || "UPLOAD_FAILED", err.message || "文件上传失败")); }
    };
    xhr.onerror = () => reject(new ApiError(0, "NETWORK", "网络错误，文件上传失败"));
    xhr.onabort = () => reject(new ApiError(0, "ABORTED", "已取消上传"));
    xhr.send(file);
  });
}

export function triggerDownload(file) {
  const a = document.createElement("a");
  a.href = fileUrl(file.id, true);
  a.download = file.name || "download";
  a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
}
