// Browser-Test gegen die Simulation. Braucht Playwright mit Chromium auf dem Rechner, ist also kein Teil von "npm test".
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

/** Eigener Server mit eigener Datenbank, damit beide Läufe gleichzeitig arbeiten können. */
async function instance(port: number) {
  const dir = mkdtempSync(path.join(tmpdir(), 'duo-e2e-'));
  let child: ChildProcess;
  const start = async () => {
    child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.ts', '--demo'], {
      env: { ...process.env, DUO_PORT: String(port), DUO_DATA_DIR: dir, DUO_DEMO_DELAY_MS: '20' }, stdio: ['ignore', 'pipe', 'inherit'],
    });
    await new Promise<void>((resolve, reject) => {
      child.stdout!.on('data', (d) => String(d).includes('läuft auf') && resolve());
      child.once('exit', () => reject(new Error('Server startet nicht')));
    });
  };
  await start();
  return { base: `http://127.0.0.1:${port}`, start, crash: () => child.kill('SIGKILL'), close: () => { child.kill(); rmSync(dir, { recursive: true, force: true }); } };
}
const browser = await chromium.launch();
const problems: string[] = [];
const results: string[] = [];

async function open(base: string, options: object) {
  const context = await browser.newContext({ locale: 'de-DE', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(9_000);
  page.on('request', (r: any) => { if (!r.url().startsWith(base) && !r.url().startsWith('data:')) problems.push(`Fremde Anfrage: ${r.url()}`); });
  page.on('console', (m: any) => { if (m.type() === 'error' && !/ERR_|409/.test(m.text())) problems.push(`Konsole: ${m.text()}`); });
  page.on('pageerror', (e: Error) => problems.push(`Seite: ${e.message}`));
  await page.goto(base);
  await page.getByRole('textbox', { name: 'Nachricht' }).waitFor();
  return page;
}
const shot = async (page: any, name: string) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
const noOverflow = async (page: any, where: string) => {
  const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > innerWidth + 1 && !e.closest('.table, pre, .sr'); }).map((e) => e.className || e.tagName));
  assert.deepEqual(wide, [], `Überlauf: ${where}`);
};
const send = async (page: any, text: string) => {
  await page.getByRole('textbox', { name: 'Nachricht' }).fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
};
const step = async (name: string, fn: () => Promise<void>) => { await fn(); results.push(name); console.log(`ok  ${name}`); };
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

async function phoneRun() {
  const srv = await instance(17400 + (process.pid % 400));
  try {
  const page = await open(srv.base, phone);
  const menu = () => page.getByRole('button', { name: /^Modell: / });
  const close = () => page.getByRole('button', { name: 'Schließen' }).click();
  await step('Start mit einer Leiste, beide Modelle gewählt, zwei Runden, ohne Überlauf', async () => {
    assert.equal(await menu().getAttribute('aria-label'), 'Modell: Astra + Opus');
    assert.equal(await page.locator('select').count(), 0);
    assert.ok(await menu().locator('span').evaluate((e: HTMLElement) => e.scrollWidth <= e.clientWidth), 'Modellknopf abgeschnitten');
    await noOverflow(page, 'Start');
    await shot(page, '1-start');
    await menu().click();
    assert.ok(await page.getByRole('radio', { name: 'Beide' }).isChecked());
    await page.getByText('Mehr', { exact: true }).click();
    assert.ok(await page.getByRole('radio', { name: '2', exact: true }).isChecked());
    await noOverflow(page, 'Modellmenü');
    await close();
  });
  await step('Hinweis zur Weitergabe vor dem ersten Dialog', async () => {
    await send(page, 'Plane einen Lerntag für meine Prüfung');
    await page.getByRole('heading', { name: 'Beide Anbieter lesen mit' }).waitFor();
    await shot(page, '2-hinweis');
    assert.equal(await page.locator('article').count(), 0);
    await page.getByRole('button', { name: 'Verstanden, Dialog starten' }).dblclick();
  });
  await step('Doppeltipp legt nur einen Auftrag an, beide Einstiege laufen gleichzeitig', async () => {
    await page.getByText('Beide schreiben gleichzeitig').waitFor();
    assert.equal(await page.locator('article.user').count(), 1);
    await shot(page, '3-einstieg');
  });
  await step('Neuladen mitten im Dialog zeigt den laufenden Stand', async () => {
    await page.getByText('Runde 1 von 2').waitFor();
    await page.reload();
    await page.getByRole('status').filter({ hasText: /Runde/ }).waitFor();
    assert.equal(await page.locator('article.user').count(), 1);
  });
  await step('Ergänzung pausiert, „Weiter“ setzt fort und beide greifen sie auf', async () => {
    await send(page, 'Ich habe nur drei Stunden');
    await page.getByText('Pausiert, weil du etwas ergänzt hast').waitFor();
    await page.getByRole('status').filter({ hasText: /^Pausiert$/ }).waitFor();
    await shot(page, '4-ergaenzung');
    await page.getByRole('button', { name: 'Weiter' }).click();
    await page.getByText('Ich habe nur drei Stunden“ ist berücksichtigt').first().waitFor();
  });
  await step('Ergebnis öffnet sich von selbst, sieben Modellbeiträge', async () => {
    const result = page.getByRole('heading', { name: 'Gemeinsames Ergebnis' });
    await result.waitFor();
    await page.locator('article.result.complete').waitFor();
    assert.equal(await page.locator('article:not(.user)').count(), 1, 'Gespräch klappt ein');
    assert.ok(await result.evaluate((e: Element) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.top < innerHeight; }));
    await noOverflow(page, 'Ergebnis');
    await shot(page, '5-ergebnis');
    await page.getByRole('button', { name: 'Gespräch ansehen (7 Beiträge)' }).click();
    assert.equal(await page.locator('article:not(.user)').count(), 7);
    await noOverflow(page, 'Gespräch');
    await page.getByLabel('Mehr zu diesem Beitrag').first().click();
    await noOverflow(page, 'Mehr zum Beitrag');
    await page.getByRole('button', { name: 'Bei Rückfragen nicht mitschicken' }).click();
    await page.getByRole('button', { name: 'Wird nicht mitgeschickt' }).click();
  });
  await step('Markdown-Export enthält den Verlauf', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Markdown exportieren/ }).click()]);
    const md = readFileSync(await download.path(), 'utf8');
    assert.match(md, /Schlussbeitrag/);
    assert.match(md, /Ich habe nur drei Stunden/);
  });
  await step('Ausfall: fertige Beiträge bleiben, Wiederholung holt nur den fehlenden', async () => {
    await menu().click();
    await page.getByText('Mehr', { exact: true }).click();
    await page.getByRole('radio', { name: '1', exact: true }).check({ force: true });
    await close();
    await send(page, 'Zweite Aufgabe [ausfall]');
    await page.getByRole('button', { name: 'Fehlenden Beitrag wiederholen' }).waitFor();
    await noOverflow(page, 'Ausfall');
    await shot(page, '6-ausfall');
    await page.getByRole('button', { name: 'Fehlenden Beitrag wiederholen' }).click();
    await page.locator('.job').nth(1).locator('article.result.complete').waitFor();
  });
  await step('Serverneustart: Auftrag wird angehalten, nichts wiederholt sich von selbst', async () => {
    await send(page, 'Sechste Aufgabe');
    await page.getByText('Runde 1 von 1').waitFor();
    srv.crash();
    await page.getByText('Verbindung zum Server unterbrochen').waitFor();
    await srv.start();
    await page.getByText('Durch den Neustart unterbrochen').first().waitFor();
    await page.getByRole('button', { name: 'Stopp' }).click();
    await page.getByText('Gestoppt. Es gibt keinen Schlussbeitrag.').waitFor();
  });
  await step('Modellmenü: Denkstufe nur, wenn das Modell Stufen meldet', async () => {
    await menu().click();
    await page.getByRole('group', { name: 'Denkstufe ChatGPT' }).waitFor();
    await shot(page, '9-modellwahl');
    await page.getByRole('radio', { name: /^GPT/ }).check({ force: true });
    await page.getByRole('group', { name: 'Denkstufe ChatGPT' }).waitFor({ state: 'detached' });
    await page.getByRole('radio', { name: 'Claude', exact: true }).check({ force: true });
    await close();
    assert.equal(await menu().getAttribute('aria-label'), 'Modell: Opus');
  });
  await step('Seitenmenü: Chats und Konten, leerer Chat wird wiederverwendet', async () => {
    await page.getByRole('button', { name: 'Neuer Chat' }).click();
    await page.getByRole('heading', { name: 'Was möchtest du wissen?' }).waitFor();
    await page.getByRole('button', { name: 'Menü' }).click();
    await noOverflow(page, 'Seitenmenü');
    await shot(page, '10-menue');
    await page.getByRole('dialog').getByRole('button', { name: 'Konten' }).click();
    await page.getByRole('region', { name: 'Konto ChatGPT' }).waitFor();
    await noOverflow(page, 'Konten');
    await shot(page, '11-konten');
  });
  } finally { srv.close(); }
}

async function desktopRun() {
  const srv = await instance(17900 + (process.pid % 400));
  try {
  const desk = await open(srv.base, { viewport: { width: 1280, height: 820 }, colorScheme: 'dark' });
  await step('Desktop, dunkel: Senden mit Eingabetaste, vorzeitiger Abschluss', async () => {
    await desk.getByRole('complementary').getByRole('button', { name: 'Neuer Chat' }).click();
    assert.equal(await desk.getByRole('button', { name: /löschen$/ }).count(), 1, 'Ein leerer Chat wird wiederverwendet');
    await desk.getByRole('textbox', { name: 'Nachricht' }).fill('Dritte Aufgabe');
    await desk.keyboard.press('Enter');
    await desk.getByRole('button', { name: 'Verstanden, Dialog starten' }).click();
    await desk.getByRole('button', { name: 'Jetzt zusammenfassen' }).click();
    await desk.locator('article.result.complete').waitFor();
    await desk.getByRole('button', { name: /^Gespräch ansehen/ }).click();
    assert.equal(await desk.locator('article:not(.user)').count(), 3);
    await shot(desk, '7-desktop-dunkel');
  });
  await step('Limit: Einzelantwort des verfügbaren Modells', async () => {
    await send(desk, 'Vierte Aufgabe [limit]');
    const solo = desk.getByRole('button', { name: /^Einzelantwort von/ });
    await solo.waitFor();
    await solo.click();
    await desk.getByRole('heading', { name: /^Einzelantwort von/ }).waitFor();
    await desk.locator('.job').nth(1).locator('article.result.complete').waitFor();
    await desk.getByRole('complementary').getByRole('button', { name: 'Konten' }).click();
    const limit = desk.getByRole('region', { name: /^Konto/ }).getByText('Simuliertes Nutzungslimit erreicht.', { exact: false }).filter({ visible: true });
    await limit.first().waitFor();
    await shot(desk, '8-einstellungen');
    for (const name of ['ChatGPT', 'Claude']) await desk.getByRole('region', { name: `Konto ${name}` }).getByRole('button', { name: 'Prüfen' }).click();
    await desk.waitForFunction(() => !document.querySelector('.account > .note.error'));
  });
  await step('Getrenntes Konto sperrt den Dialog, das andere bleibt verbunden', async () => {
    const openai = desk.getByRole('region', { name: 'Konto ChatGPT' });
    await openai.getByRole('button', { name: 'Trennen' }).click();
    await openai.getByRole('button', { name: 'ChatGPT trennen' }).click();
    await openai.getByText('Nicht verknüpft').waitFor();
    await desk.getByRole('region', { name: 'Konto Claude' }).getByText('Verknüpft', { exact: true }).waitFor();
    await desk.keyboard.press('Escape');
    await send(desk, 'Fünfte Aufgabe');
    await desk.getByRole('heading', { name: 'Der Dialog kann nicht starten' }).waitFor();
    await desk.getByRole('button', { name: 'Nur mit Claude weitermachen' }).click();
    await desk.getByRole('button', { name: 'Senden' }).click();
    await desk.locator('.job').nth(2).locator('article.result.complete').waitFor();
    assert.match(await desk.locator('.job').nth(2).locator('article.result').innerText(), /^Claude an dich/);
    await desk.getByRole('button', { name: /^Modell: / }).click();
    await shot(desk, '12-desktop-modell');
    await desk.getByRole('radio', { name: 'Beide' }).check({ force: true });
    await desk.getByRole('button', { name: 'ChatGPT verknüpfen' }).click();
    await desk.getByRole('region', { name: 'Konto ChatGPT' }).getByRole('button', { name: 'Mit ChatGPT anmelden' }).click();
    await desk.getByText('ChatGPT ist verknüpft.').waitFor();
  });
  } finally { srv.close(); }
}

try {
  const runs = await Promise.allSettled([phoneRun(), desktopRun()]);
  for (const r of runs) if (r.status === 'rejected') { console.error(r.reason); process.exitCode = 1; }
  assert.deepEqual(problems, []);
  if (!process.exitCode) console.log(`\n${results.length} Abläufe bestanden, keine fremden Anfragen, keine Fehler in der Konsole.`);
} finally {
  await browser.close();
}
