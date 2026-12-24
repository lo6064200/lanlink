// Offline integration check: real bundled Node + DSH runtime against a local mock DeepSeek Messages API.
// It verifies image content blocks, web_search/web_fetch tool declarations and reasoning effort in the real request.
// Requires runtime/dsh-runtime.tar.gz (built by `node scripts/build-dsh-runtime.mjs`).
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Database } from 'bun:sqlite';
import { PluginService } from '../server/src/plugins.mjs';
import { runDshJob } from '../shared/dsh-proc.mjs';
import { ensureBundledDshRuntime } from '../shared/dsh-bundle.mjs';

const ROOT = path.resolve(import.meta.dir, '..');
const archivePath = path.join(ROOT, 'runtime', 'dsh-runtime.tar.gz');
if (!fs.existsSync(archivePath)) { console.error('Missing runtime/dsh-runtime.tar.gz. Build it with: npm install --no-save @deepseek-ai/dsh@0.3.0-rc.4 && node scripts/build-dsh-runtime.mjs'); process.exit(1); }
const runtime = await ensureBundledDshRuntime({ archivePath, cacheDir: path.join(ROOT, '.tools', 'bundle-cache'), executablePath: path.join(ROOT, 'release', 'LANLink-Server.exe') });
process.env.LANLINK_DSH_RUNTIME_DIR = runtime.root;
const captures = [];
function sseEvents(text) {
  const events = [
    { type: 'message_start', message: { id: 'msg_mock_1', type: 'message', role: 'assistant', model: 'deepseek-flash', content: [], usage: { input_tokens: 12, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先看图，再回答。' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 18 } },
    { type: 'message_stop' },
  ];
  return events.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('');
}
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(req) {
  const u = new URL(req.url);
  if (req.method !== 'POST' || !u.pathname.endsWith('/messages')) return new Response(JSON.stringify({ error: { message: 'mock route not found' } }), { status: 404, headers: { 'content-type': 'application/json' } });
  const body = await req.json();
  captures.push({ path: u.pathname, body });
  return new Response(sseEvents('MOCK_VISION_OK：这是邻语 LANLink 的应用图标。'), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
} });
const work = path.join(ROOT, '.tools', 'mock-dsh-run-' + Date.now());
const png = fs.readFileSync(path.join(ROOT, 'assets', 'icon.png'));
let pluginDb = null;
try {
  const t0 = Date.now();
  // Install from the same server-side service members use, then pass its runtime
  // overlay to the real bundled DSH. This catches schema/loading errors too.
  fs.mkdirSync(work, { recursive: true });
  pluginDb = new Database(path.join(work, 'plugin-verify.sqlite'));
  const pluginService = new PluginService({ db: pluginDb, dataDir: path.join(work, 'plugin-data'), broadcast() {} });
  pluginService.installBuiltin('ll-clock', 1);
  pluginService.installBuiltin('ll-meeting-minutes', 1);
  pluginService.installForUser(1, 'll-clock');
  pluginService.installForUser(1, 'll-meeting-minutes');
  const pluginCtx = pluginService.runContextForUser(1);
  const result = await runDshJob({
    workspace: path.join(work, 'workspace'), dshHome: path.join(work, 'home'),
    apiKey: 'sk-mock-valid-key-1234567890', persona: '你是一位严谨的视觉分析助手，使用中文回答。', description: '识别图片并联网查找相关资料', agentName: '视觉观察员',
    prompt: '请详细描述这张图片，并判断它适合做什么测试。', history: '', resume: false, newSessionId: 'mock-v120-session-1',
    images: [{ type: 'image', data: png.toString('base64'), mimeType: 'image/png', name: 'lanlink-icon.png' }],
    reasoningEffort: 'max', runtime: { command: '', entry: '', profile: 'sdk-minimal' }, provider: 'deepseek-official', model: 'deepseek-flash', apiBaseUrl: 'http://127.0.0.1:' + server.port + '/v1', timeoutMs: 90000,
    pluginPatchPaths: pluginCtx.patchPaths, pluginModuleDirs: pluginCtx.moduleDirs, skillPrompt: pluginCtx.skillPrompt,
  });
  if (captures.length < 1) throw new Error('mock Messages API received no requests');
  const body = captures[0].body;
  const names = (body.tools || []).map((t) => t.name);
  const userMessage = [...body.messages].reverse().find((m) => m.role === 'user');
  const blocks = Array.isArray(userMessage?.content) ? userMessage.content : [];
  const imageBlock = blocks.find((b) => b.type === 'image');
  const textBlock = blocks.find((b) => b.type === 'text');
  const evidence = { result, captureCount: captures.length, path: captures[0].path, model: body.model, stream: body.stream, thinking: body.thinking, outputConfig: body.output_config, toolNames: names, systemHasPersona: JSON.stringify(body.system || '').includes('严谨的视觉分析助手'), imageType: imageBlock?.source?.type || imageBlock?.type || null, imageMediaType: imageBlock?.source?.media_type || null, imageBytes: imageBlock?.source?.data ? Buffer.from(imageBlock.source.data, 'base64').length : 0, textBlock: textBlock && textBlock.text, elapsedMs: Date.now() - t0, runtime: { version: runtime.version, root: runtime.root, command: runtime.command } };
  fs.mkdirSync(path.join(ROOT, '.tools'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '.tools', 'dsh-runtime-verify.json'), JSON.stringify({ evidence, requestBodies: captures.map((c) => c.body) }, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
  if (result.finalResponse !== 'MOCK_VISION_OK：这是邻语 LANLink 的应用图标。') throw new Error('unexpected finalResponse: ' + result.finalResponse);
  if (body.thinking?.type !== 'enabled' || body.output_config?.effort !== 'max') throw new Error('reasoning effort not transmitted as expected');
  if (!names.includes('web_search') || !names.includes('web_fetch')) throw new Error('web tools missing: ' + names.join(','));
  if (!names.includes('lanlink_server_time')) throw new Error('installed ll-clock DSH tool missing: ' + names.join(','));
  if (!JSON.stringify(body.system || '').includes('会议纪要技能')) throw new Error('enabled prompt skill missing from the DSH system prompt');
  if (imageBlock?.source?.type !== 'base64' || imageBlock?.source?.media_type !== 'image/png' || Buffer.from(imageBlock.source.data, 'base64').length !== png.length) throw new Error('image block not transmitted as expected');
  if (!JSON.stringify(body.system || '').includes('严谨的视觉分析助手')) throw new Error('persona system prompt missing');
  // Execute the installed clock tool through the real bundled @deepseek-ai/dsh-tools.
  const clockModule = await import(pathToFileURL(path.join(work, 'plugin-data', 'plugins', 'installed', 'll-clock', 'index.mjs')).href + '?verify=' + Date.now());
  let clockTool;
  clockModule.apply({ tools: { register(tool) { clockTool = tool; } } });
  if (!clockTool || typeof clockTool.execute !== 'function') throw new Error('clock tool definition was not registered');
  const shanghaiTime = await clockTool.execute({ timezone: 'Asia/Shanghai' }, {});
  const invalidZone = await clockTool.execute({ timezone: 'Not/A_Real_Zone' }, {});
  if (typeof shanghaiTime !== 'string' || !shanghaiTime.includes('Asia/Shanghai') || !shanghaiTime.includes('ISO 8601')) throw new Error('clock tool returned unexpected Asia/Shanghai output');
  if (!invalidZone.includes('无效的 IANA 时区')) throw new Error('clock tool did not reject an invalid IANA zone gracefully');
  const toolExecution = { name: clockTool.name, shanghaiTime, invalidZone };
  fs.writeFileSync(path.join(ROOT, '.tools', 'dsh-runtime-verify.json'), JSON.stringify({ evidence: { ...evidence, toolExecution }, requestBodies: captures.map((c) => c.body) }, null, 2));
  console.log('CLOCK TOOL EXECUTION:', JSON.stringify(toolExecution));
  console.log('BUNDLED DSH OFFLINE MOCK-LLM VERIFICATION PASSED');
} finally { pluginDb?.close(); server.stop(true); try { fs.rmSync(work, { recursive: true, force: true }); } catch {} }
