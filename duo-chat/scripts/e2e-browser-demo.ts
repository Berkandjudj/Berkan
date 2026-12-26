// Prüft dist-browser/index.html in einem abgeschotteten Rahmen, einmal mit und einmal ohne Speicher.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';

const { chromium } = createRequire(import.meta.url)('playwright');
const html = readFileSync(new URL('../dist-browser/index.html', import.meta.url));
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'";
const server = createServer((req, res) => {
  if (req.url === '/app') return res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': csp }).end(html);
  const same = req.url === '/frame' ? ' allow-same-origin' : '';
  res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><iframe src="/app" sandbox="allow-scripts${same}" allow="clipboard-write" style="border:0;width:100vw;height:100dvh;display:block"></iframe>`);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await chromium.launch();

async function run(path: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/favicon/.test(m.text() + m.location().url)) errors.push(m.text()); });
  await page.goto(base + path);
  const app = page.frameLocator('iframe');
  await app.getByRole('textbox', { name: 'Nachricht' }).fill('Plane einen Lerntag');
  await app.getByRole('button', { name: 'Senden' }).click();
  await app.getByRole('button', { name: 'Verstanden, Dialog starten' }).click();
  await app.getByText('Beide schreiben gleichzeitig').waitFor();
  await app.getByRole('textbox', { name: 'Nachricht' }).fill('Nur drei Stunden');
  await app.getByRole('button', { name: 'Senden' }).click();
  await app.getByRole('button', { name: 'Weiter' }).click();
  await app.getByRole('button', { name: 'Jetzt zusammenfassen' }).click();
  await app.locator('article.result.complete').waitFor();
  await app.getByRole('button', { name: 'Verlauf kopieren' }).waitFor();
  assert.equal(await app.getByRole('link', { name: /exportieren/ }).count(), 0);
  assert.ok(await app.getByRole('button', { name: 'Verlauf', exact: true }).isVisible(), 'Handy-Ansicht');
  if (process.env.E2E_SHOTS && path === '/frame') await page.screenshot({ path: `${process.env.E2E_SHOTS}/link.png` });
  if (path === '/frame') {
    await page.reload();
    await app.locator('article.result.complete').waitFor();
  }
  assert.deepEqual(errors, []);
  console.log(`ok  ${path === '/frame' ? 'mit Speicher, Verlauf bleibt nach Neuladen' : 'ohne Speicher'}`);
}
try {
  await Promise.all([run('/frame'), run('/opaque')]);
} finally {
  await browser.close();
  server.close();
}
