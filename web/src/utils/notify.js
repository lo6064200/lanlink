let audioCtx = null;

export function unlockAudio() {
  try {
    if (audioCtx) { if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {}); return; }
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (Ctor) audioCtx = new Ctor();
  } catch {}
}

export function playPing() {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    const t0 = audioCtx.currentTime + 0.01;
    [[880, 0], [1174.66, 0.13]].forEach(([freq, delay]) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine"; osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + delay);
      gain.gain.exponentialRampToValueAtTime(0.09, t0 + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + delay + 0.28);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(t0 + delay); osc.stop(t0 + delay + 0.3);
    });
  } catch {}
}

export async function ensureNotificationPermission() {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  try { return await Notification.requestPermission(); } catch { return "denied"; }
}

export function showDesktopNotification(title, body, onClick) {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const n = new Notification(title, { body, icon: "/favicon.png", tag: "lanlink-" + Date.now() });
    n.onclick = () => { try { window.focus(); } catch {} if (onClick) onClick(); try { n.close(); } catch {} };
    setTimeout(() => { try { n.close(); } catch {} }, 8000);
  } catch {}
}
