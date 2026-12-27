// Baut die Simulation als eine einzelne HTML-Datei ohne Server: dist-browser/index.html
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

// Benannte Modelle für echtes Claude im Link, etwa DUO_LINK_MODELS="Name=kennung,Name=kennung". Ohne Angabe wählt Claude selbst.
const linkModels = (process.env.DUO_LINK_MODELS ?? '').split(',').filter(Boolean).map((m) => {
  const [label, id] = m.split('=').map((x) => x.trim());
  if (!label || !id) throw new Error(`DUO_LINK_MODELS: „${m}“ ist nicht Name=kennung`);
  return { id, label };
});
const at = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const result = await build({
  configFile: false,
  logLevel: 'warn',
  plugins: [react()],
  publicDir: false,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.VITE_BROWSER_DEMO': 'true', __LINK_MODELS__: JSON.stringify(linkModels) },
  resolve: { alias: { 'node:crypto': at('browser-demo/node-shim.ts') } },
  build: { write: false, target: 'es2022', cssCodeSplit: false, lib: { entry: at('browser-demo/main.ts'), formats: ['es'], fileName: 'demo' }, rolldownOptions: { output: { codeSplitting: false } } },
});
const files = (Array.isArray(result) ? result : [result]).flatMap((r) => ('output' in r ? r.output : []));
const js = files.filter((f) => f.type === 'chunk').map((f) => f.code).join('\n').replaceAll('</script', '<\\/script').replaceAll('<!--', '<\\!--').replaceAll('\uFFFD', '\\uFFFD');
const css = files.filter((f) => f.type === 'asset' && f.fileName.endsWith('.css')).map((f) => String((f as { source: unknown }).source)).join('\n');
mkdirSync(at('dist-browser'), { recursive: true });
writeFileSync(at('dist-browser/index.html'), `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<title>Duo Chat</title>
<meta name="claude:search" content="Duo Chat, eine schlichte Chat-App auf Deutsch mit einer Eingabeleiste und Modellwahl. Nach dem Verknüpfen antwortet Claude echt über das eigene Konto. Vorher zeigt sie Beispielantworten, in denen ChatGPT und Claude eine Frage gemeinsam besprechen. Weiße, ruhige Oberfläche fürs Handy.">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script type="module">${js}</script>
</body>
</html>
`);
console.log(`dist-browser/index.html, ${Math.round((js.length + css.length) / 1024)} KB`);
