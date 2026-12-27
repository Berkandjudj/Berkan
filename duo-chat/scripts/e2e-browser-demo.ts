// Prüft dist-browser/index.html in einem abgeschotteten Rahmen. Claude ist dabei nachgebaut, es geht nichts ins Netz.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const html = readFileSync(new URL('../dist-browser/index.html', import.meta.url), 'utf8');
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'";
// Nachbau von claude.use("sample"): merkt sich Aufrufe, „#ablehnen“ verweigert die Erlaubnis, „[limit]“ meldet das Nutzungslimit, „[fremd]“ antwortet mit einem anderen Modell.
const fake = `<script>window.calls=[];window.claude={use:async(n)=>n!=='sample'?null:async(input,o)=>{
  const text=input.at(-1).content; calls.push({model:o.model??null,effort:o.effort??null,cache:o.cache,text});
  if(parent.location.hash==='#ablehnen') throw {code:'not_granted',message:'x'};
  if(text.includes('[limit]')) throw {code:'rate_limited',reason:'usage_limit',message:'x'};
  let whole=''; for(const w of ['Echte ','Antwort ','von ','Claude.']){await new Promise(r=>setTimeout(r,60)); if(o.signal?.aborted) throw {code:'cancelled',message:'x'}; whole+=w; o.onText?.({text:whole,delta:w});}
  return {text:whole,truncated:false,...(o.model&&!text.includes('[fremd]')?{modelApplied:o.model}:{})};
}}</script>`;
const server = createServer((req, res) => {
  if (req.url === '/app') return res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': csp }).end(html);
  if (req.url === '/app-claude') return res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': csp }).end(html.replace('<style>', () => `${fake}<style>`));
  const same = req.url === '/opaque' ? '' : ' allow-same-origin';
  res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><iframe src="${req.url === '/claude' ? '/app-claude' : '/app'}" sandbox="allow-scripts${same}" allow="clipboard-write" style="border:0;width:100vw;height:100dvh;display:block"></iframe>`);
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await chromium.launch();

async function open(url: string) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  const errors: string[] = [];
  page.on('pageerror', (e: Error) => errors.push(e.message));
  page.on('console', (m: any) => { if (m.type() === 'error' && !/favicon/.test(m.text() + m.location().url)) errors.push(m.text()); });
  await page.goto(base + url);
  const app = page.frameLocator('iframe');
  const shot = async (name: string) => { if (shots) { await page.waitForTimeout(150); await page.screenshot({ path: path.join(shots, `${name}.png`) }); } };
  const ask = async (text: string) => { await app.getByRole('textbox', { name: 'Nachricht' }).fill(text); await app.getByRole('button', { name: 'Senden' }).click(); };
  return { page, app, errors, shot, ask };
}

async function example(url: string) {
  const { page, app, errors, ask } = await open(url);
  await ask('Plane einen Lerntag');
  await app.getByRole('button', { name: 'Verstanden, Dialog starten' }).click();
  await app.getByText('Beide schreiben gleichzeitig').waitFor();
  await ask('Nur drei Stunden');
  await app.getByRole('button', { name: 'Weiter' }).click();
  await app.getByRole('button', { name: 'Jetzt zusammenfassen' }).click();
  await app.locator('article.result.complete').waitFor();
  assert.equal(await app.getByRole('link', { name: /exportieren/ }).count(), 0);
  if (url === '/frame') { await page.reload(); await app.locator('article.result.complete').waitFor(); }
  assert.deepEqual(errors, []);
  console.log(`ok  Beispiel ${url === '/frame' ? 'mit Speicher, Verlauf bleibt nach Neuladen' : 'ohne Speicher'}`);
}

async function real() {
  const { page, app, errors, shot, ask } = await open('/claude');
  const calls = () => page.frames()[1].evaluate(() => (window as any).calls);
  await shot('link-1-start');
  await app.getByRole('button', { name: 'Claude verknüpfen' }).click();
  await shot('link-2-konten');
  assert.equal((await calls()).length, 0, 'Vor dem Anmelden kein Aufruf');
  await app.getByRole('button', { name: 'Mit Claude anmelden' }).click();
  await app.getByRole('region', { name: 'Konto Claude' }).getByText('Verknüpft', { exact: true }).waitFor();
  await app.getByRole('button', { name: 'Schließen' }).click();
  const named = (await calls()).at(-1).model;
  assert.ok(named, 'Erstes benanntes Modell geprüft');
  await app.getByRole('button', { name: /^Modell: / }).click();
  await shot('link-3-modell');
  await app.getByText(/^Weitere Modelle/).click();
  const count = (await calls()).length;
  const older = app.locator('details .model').first();
  await older.click();
  await app.locator('details .model:has(:checked)').waitFor();
  const olderModel = (await calls()).at(-1).model;
  assert.notEqual(olderModel, named, 'Ältere Version wird unter eigener Kennung gefragt');
  assert.equal((await calls()).length, count + 1);
  await shot('link-3b-weitere');
  await app.locator('.model', { hasText: 'Fable' }).first().click();
  await app.getByText(/bezahlte Zusatznutzung/).waitFor();
  assert.equal((await calls()).length, count + 1, 'Vor der Zustimmung kein Aufruf');
  await shot('link-3c-kosten');
  await app.getByRole('button', { name: 'Trotzdem nutzen' }).click();
  await app.locator('.model:has(:checked)', { hasText: 'Fable' }).waitFor();
  assert.equal((await calls()).length, count + 2);
  await app.locator('.model').first().click();
  await app.getByRole('radio', { name: 'Hoch' }).check({ force: true });
  await app.getByRole('button', { name: 'Schließen' }).click();
  await ask('Hallo Claude');
  await app.locator('article.result.complete').getByText('Echte Antwort von Claude.').waitFor();
  const last = (await calls()).at(-1);
  assert.deepEqual([last.model, last.effort, last.cache], [named, 'high', false]);
  assert.match(last.text, /Hallo Claude/);
  assert.equal(await app.getByText('Beispielantworten').count(), 0);
  assert.equal(await app.locator('article.result.complete header code').textContent(), named, 'Angezeigt wird das gefragte Modell');
  const copied = await page.frames()[1].evaluate(async () => (await fetch(`/api/chats/${location.hash.slice(1)}/export.md`)).text());
  assert.ok(!copied.includes('Simulation'), 'Echte Antworten gelten im Verlauf nicht als Simulation');
  await shot('link-4-antwort');
  await page.reload();
  await app.locator('article.result.complete').waitFor();
  await ask('Bitte [fremd]');
  await app.getByText('Claude hätte ein anderes benutzt').first().waitFor();
  assert.equal(await app.getByText('Echte Antwort von Claude.').count(), 1, 'Fremde Antwort wird nicht angezeigt');
  await app.getByRole('button', { name: 'Stopp' }).click();
  await ask('Noch etwas [limit]');
  await app.getByText('Dein Claude-Nutzungslimit ist erreicht.').first().waitFor();
  await app.getByRole('button', { name: 'Menü' }).click();
  await app.getByRole('button', { name: /löschen$/ }).first().click();
  await app.getByRole('button', { name: 'Endgültig löschen' }).click();
  await app.getByText('Was möchtest du wissen?').waitFor();
  assert.match(await app.getByRole('button', { name: /^Modell: / }).innerText(), /Opus/, 'Nach dem Löschen bleibt das Modell gewählt');
  await app.getByRole('button', { name: 'Menü' }).click();
  await app.getByRole('button', { name: 'Konten' }).click();
  await app.getByRole('button', { name: 'Prüfen' }).click();
  await app.getByText(/^Alles da/).waitFor();
  await app.getByRole('button', { name: 'Schließen' }).click();
  await ask('Wieder da');
  await app.locator('article.result.complete').waitFor();
  assert.deepEqual(errors, []);
  console.log('ok  Claude verknüpfen, echte Antwort mit Modell und Denkstufe, Limit, fremdes Modell');
}

async function denied() {
  const { app, errors } = await open('/claude#ablehnen');
  await app.getByRole('button', { name: 'Claude verknüpfen' }).click();
  await app.getByRole('button', { name: 'Mit Claude anmelden' }).click();
  await app.getByText('nicht erlaubt').waitFor();
  await app.getByRole('region', { name: 'Konto Claude' }).getByText('Beispielantworten', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('ok  Abgelehnte Erlaubnis verknüpft nichts');
}
try {
  for (const r of await Promise.allSettled([example('/frame'), example('/opaque'), real(), denied()])) if (r.status === 'rejected') { console.error(r.reason); process.exitCode = 1; }
} finally {
  await browser.close();
  server.close();
}
