// Build the Vue 3 SPA into web/dist with Bun.build + @vue/compiler-sfc.
import { build } from 'bun';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parse, compileScript, compileTemplate, rewriteDefault } from 'vue/compiler-sfc';

const root = path.resolve(import.meta.dir, '..');
const srcDir = path.join(root, 'web', 'src');
const distDir = path.join(root, 'web', 'dist');
const assetsDir = path.join(distDir, 'assets');

const vuePlugin = {
  name: 'lanlink-vue-sfc',
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, async (args) => {
      const source = await Bun.file(args.path).text();
      const { descriptor, errors } = parse(source, { filename: args.path });
      if (errors.length) throw new Error('Vue SFC parse error in ' + args.path + ': ' + errors.map(String).join('; '));
      if (descriptor.styles.length) throw new Error('Unexpected SFC <style> block in ' + args.path + ' — styles live in src/styles.css');
      const id = crypto.createHash('sha256').update(args.path).digest('hex').slice(0, 8);
      let scriptCode = 'const __sfc__ = {};';
      let bindings;
      if (descriptor.script || descriptor.scriptSetup) {
        const script = compileScript(descriptor, { id });
        bindings = script.bindings;
        scriptCode = rewriteDefault(script.content, '__sfc__');
      }
      let templateCode = '';
      if (descriptor.template) {
        const tpl = compileTemplate({
          source: descriptor.template.content,
          filename: args.path,
          id,
          scoped: false,
          compilerOptions: { bindingMetadata: bindings, mode: 'module' },
        });
        if (tpl.errors.length) throw new Error('Vue template compile error in ' + args.path + ': ' + tpl.errors.map(String).join('; '));
        templateCode = tpl.code;
      }
      let out = scriptCode + '\n' + templateCode + '\n';
      if (descriptor.template) out += '__sfc__.render = render;\n';
      out += '__sfc__.__file = ' + JSON.stringify(path.relative(root, args.path).replace(/\\/g, '/')) + ';\n';
      out += 'export default __sfc__;\n';
      return { contents: out, loader: 'js' };
    });
  },
};

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(assetsDir, { recursive: true });

const result = await build({
  entrypoints: [path.join(srcDir, 'main.js')],
  outdir: assetsDir,
  target: 'browser',
  format: 'esm',
  splitting: false,
  minify: true,
  sourcemap: 'none',
  naming: { entry: 'app.[ext]', chunk: 'chunk-[hash].[ext]', asset: '[name]-[hash].[ext]' },
  define: {
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  plugins: [vuePlugin],
});
if (!result.success) {
  console.error('Web build failed:');
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
const outputs = result.outputs.map((o) => path.relative(distDir, o.path).replace(/\\/g, '/'));
const js = outputs.find((p) => p.endsWith('.js'));
const css = outputs.find((p) => p.endsWith('.css'));
if (!js) { console.error('No JS bundle produced', outputs); process.exit(1); }
const html = [
  '<!doctype html>',
  '<html lang="zh-CN">',
  '  <head>',
  '    <meta charset="UTF-8" />',
  '    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />',
  '    <meta name="theme-color" content="#0e8a73" />',
  '    <meta name="description" content="邻语 LANLink — 局域网内的企业即时通讯" />',
  '    <title>邻语 LANLink</title>',
  css ? '    <link rel="stylesheet" href="/' + css + '" />' : '',
  '  </head>',
  '  <body>',
  '    <div id="app"></div>',
  '    <script type="module" src="/' + js + '"></script>',
  '  </body>',
  '</html>',
  '',
].filter(Boolean).join('\n');
// Native transfer is provided by the installed desktop/server shell. Do not execute downloads in a browser.
fs.writeFileSync(path.join(distDir, 'native-update.js'), 'globalThis.__lanlinkUpdateFlush=async()=>{};');
fs.writeFileSync(path.join(distDir, 'index.html'), html, 'utf8');
for (const o of result.outputs) {
  const rel = path.relative(distDir, o.path).replace(/\\/g, '/');
  console.log('  ' + rel + '  ' + (o.size ?? (fs.existsSync(o.path) ? fs.statSync(o.path).size : 0)) + ' bytes');
}
console.log('Web build complete → ' + path.relative(root, distDir));
