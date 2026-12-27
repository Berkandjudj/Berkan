import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { query, type Options, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ConnectStep } from '../../shared/types.ts';
import { log, redact } from '../redact.ts';
import { claudeBinary, claudeConfigDir, claudeEnv, claudeLoginEnv, hasBrowser } from './claude-cli.ts';
import { mayCostExtra, mergeModels } from './claude-models.ts';
import { ProviderError, type AccountStatus, type CatalogModel, type DisconnectResult, type ProviderAdapter, type ProviderEvent, type StreamRequest } from './types.ts';

const run = promisify(execFile);

interface AuthStatus { loggedIn?: boolean; authMethod?: string; apiProvider?: string; email?: string; subscriptionType?: string }

/** Prüft, ob wirklich die eigene Tarifanmeldung dieser App aktiv ist. Im Zweifel nein. */
export function judgeAuth(s: AuthStatus, ownLoginStored: boolean): AccountStatus {
  if (!s.loggedIn) {
    return { state: 'disconnected', label: null, text: 'Nicht angemeldet.', release: { state: 'unknown', text: 'Erst nach der Anmeldung prüfbar.' } };
  }
  const foreign = s.apiProvider !== 'firstParty' || /token|key|helper|third/i.test(s.authMethod ?? 'token') || !ownLoginStored;
  if (foreign) {
    return {
      state: 'disconnected',
      label: null,
      text: `Auf diesem Rechner ist ein anderer Claude-Zugang aktiv (${s.authMethod ?? 'unbekannt'}). Die App benutzt ihn nicht.`,
      release: { state: 'missing', text: 'Es fehlt die eigene Anmeldung dieser App mit deinem Claude-Tarif.' },
    };
  }
  return {
    state: 'connected',
    label: [s.email, s.subscriptionType].filter(Boolean).join(', ') || null,
    text: 'Über das offizielle Claude-Programm angemeldet.',
    release: { state: 'granted', text: 'Das Agent SDK zählt laut Anthropic auf die Limits deines Claude-Tarifs.' },
  };
}

type Verdict = ProviderEvent | null;

/** Übersetzt eine SDK-Nachricht. Wirft, sobald Modell, Abrechnung oder Zugang vom Auftrag abweichen. */
export function readClaudeMessage(m: SDKMessage, state: { served: string | null }): Verdict {
  if (m.type === 'system') {
    if (m.subtype === 'init') {
      if (!['none', 'oauth'].includes(m.apiKeySource)) {
        throw new ProviderError('extra_billing', 'Claude wollte einen API-Schlüssel statt deines Tarifs benutzen. Die Anfrage wurde abgebrochen.');
      }
      if (m.tools.length || m.mcp_servers.length) throw new ProviderError('provider', 'Claude hat unerwartet Werkzeuge geladen. Die Anfrage wurde abgebrochen.');
    }
    if (m.subtype === 'model_refusal_fallback') {
      throw new ProviderError('model_switched', `Claude wollte auf ein anderes Modell wechseln (${m.fallback_model}). Die Anfrage wurde abgebrochen.`);
    }
    return { type: 'alive' };
  }
  if (m.type === 'rate_limit_event') {
    const info = m.rate_limit_info;
    if (info.isUsingOverage || info.overageInUse) {
      throw new ProviderError('extra_billing', 'Dein Claude-Tarif ist ausgeschöpft und würde auf Zusatznutzung wechseln. Die Anfrage wurde abgebrochen.', info.resetsAt ? info.resetsAt * 1000 : null);
    }
    if (info.status === 'rejected') {
      throw new ProviderError('rate_limit', 'Das Nutzungslimit deines Claude-Tarifs ist erreicht.', info.resetsAt ? info.resetsAt * 1000 : null);
    }
    return { type: 'alive' };
  }
  if (m.type === 'stream_event') {
    const ev = m.event;
    if (ev.type === 'message_start' && ev.message.model) return { type: 'model', model: ev.message.model };
    // Nur sichtbarer Text. Gedankengänge bleiben außen vor.
    if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') return { type: 'text', delta: ev.delta.text };
    return { type: 'alive' };
  }
  if (m.type === 'assistant') {
    if (m.error) {
      switch (m.error) {
        case 'authentication_failed': throw new ProviderError('auth', 'Claude erkennt die Anmeldung nicht an. Erneuere die Verbindung.');
        case 'oauth_org_not_allowed':
        case 'account_on_hold':
        case 'verification_required': throw new ProviderError('not_approved', `Anthropic gibt dieses Konto nicht frei (${m.error}).`);
        case 'rate_limit': throw new ProviderError('rate_limit', 'Das Nutzungslimit deines Claude-Tarifs ist erreicht.');
        case 'billing_error': throw new ProviderError('extra_billing', 'Claude verlangt eine Zusatzabrechnung. Die App löst keine Käufe aus.');
        case 'model_not_found': throw new ProviderError('model_unavailable', 'Dieses Modell ist für dein Konto nicht verfügbar.');
        case 'max_output_tokens': throw new ProviderError('incomplete', 'Claude hat die maximale Antwortlänge erreicht.');
        default: throw new ProviderError('provider', `Claude meldet einen Fehler (${m.error}).`);
      }
    }
    // Nur was in der Antwort selbst steht, zählt. Die Startmeldung nennt bloß den Wunsch.
    if (!m.message.model) return { type: 'alive' };
    state.served = m.message.model;
    return { type: 'model', model: state.served };
  }
  if (m.type === 'result') {
    if (m.subtype !== 'success' || m.is_error) {
      throw new ProviderError('provider', redact(`Claude hat die Antwort nicht abgeschlossen (${m.subtype === 'success' ? m.result.slice(0, 200) : m.subtype}).`));
    }
    return { type: 'done', model: state.served ?? '' };
  }
  return { type: 'alive' };
}

export class AnthropicAdapter implements ProviderAdapter {
  readonly id = 'anthropic' as const;
  readonly simulated = false;
  readonly needsTerms = true;
  private readonly dataDir: string;
  private readonly loginProgram: () => string;
  private readonly source: NodeJS.ProcessEnv;
  private readonly named: CatalogModel[];
  private login: ChildProcess | null = null;

  constructor(dataDir: string, { loginProgram = claudeBinary, source = process.env, models = [] }: { loginProgram?: () => string; source?: NodeJS.ProcessEnv; models?: CatalogModel[] } = {}) {
    this.dataDir = dataDir;
    this.named = models;
    this.loginProgram = loginProgram;
    this.source = source;
  }

  private async auth(...args: string[]) {
    return run(claudeBinary(), ['auth', ...args], { env: claudeEnv(this.dataDir), timeout: 30_000 });
  }

  async status(): Promise<AccountStatus> {
    let status: AuthStatus = {};
    try {
      status = JSON.parse((await this.auth('status')).stdout);
    } catch (err: any) {
      // Ohne Anmeldung endet das Programm mit einem Fehlercode, liefert aber trotzdem JSON.
      try { status = JSON.parse(err.stdout); } catch { log.error('Claude-Status nicht lesbar', err); }
    }
    const stored = process.platform === 'darwin' || existsSync(path.join(claudeConfigDir(this.dataDir), '.credentials.json'));
    return judgeAuth(status, stored);
  }

  /**
   * Startet das unveränderte offizielle Programm. Es öffnet die Anmeldung selbst und nimmt den Rücksprung selbst an.
   * Seine Ein- und Ausgabe ist nicht verbunden: Die App bekommt weder Adresse noch Code noch Token zu sehen.
   */
  async connect(onConnected: () => void): Promise<ConnectStep> {
    this.login?.kill();
    const command = 'npm run claude:login';
    if (!hasBrowser(this.source)) {
      return { kind: 'command', command, text: 'Dieser Rechner hat keinen Browser. Führe den Befehl dort im Ordner der App aus und tippe danach auf „Prüfen“.' };
    }
    const child = spawn(this.loginProgram(), ['auth', 'login', '--claudeai'], { env: claudeLoginEnv(this.dataDir, this.source), stdio: 'ignore' });
    this.login = child;
    const stop = () => child.kill();
    const timer = setTimeout(stop, 10 * 60_000);
    timer.unref();
    process.once('exit', stop);
    const finished = new Promise<boolean>((resolve) => {
      child.once('error', () => resolve(false));
      child.once('exit', (code) => resolve(code === 0));
    }).then((ok) => {
      clearTimeout(timer);
      process.removeListener('exit', stop);
      if (this.login === child) this.login = null;
      if (ok) onConnected();
      return ok;
    });
    const early = await Promise.race([finished, new Promise<null>((r) => { setTimeout(r, 1200, null); })]);
    if (early === false) throw new ProviderError('auth', 'Die Claude-Anmeldung ließ sich nicht starten. Führe „npm run claude:login“ im Ordner der App aus.');
    return early
      ? { kind: 'done' }
      : { kind: 'external', command, text: 'Melde dich im neuen Browserfenster bei Claude an. Diese App bekommt dein Passwort nicht zu sehen.' };
  }

  async disconnect(): Promise<DisconnectResult> {
    try {
      await this.auth('logout');
    } catch (err) {
      log.error('Claude-Abmeldung', err);
      return { revoked: false, text: 'Die Abmeldung im Claude-Programm ist fehlgeschlagen. Lösche den Ordner data/claude auf dem Server von Hand.' };
    }
    return {
      revoked: false,
      text: 'Lokale Anmeldung über das offizielle Programm gelöscht. Einen Widerruf beim Anbieter dokumentiert Anthropic dafür nicht. Prüfe die aktiven Sitzungen in deinen Claude-Einstellungen.',
    };
  }

  private async options(extra: Options): Promise<Options> {
    const account = await this.status();
    if (account.state !== 'connected') throw new ProviderError('auth', account.text);
    const cwd = path.join(claudeConfigDir(this.dataDir), 'leer');
    mkdirSync(cwd, { recursive: true });
    return {
      env: claudeEnv(this.dataDir),
      pathToClaudeCodeExecutable: claudeBinary(),
      cwd,
      // Reiner Textchat: keine Werkzeuge, keine Einstellungen, keine Server, kein Verlauf auf der Platte.
      tools: [],
      mcpServers: {},
      strictMcpConfig: true,
      settingSources: [],
      permissionMode: 'dontAsk',
      persistSession: false,
      ...extra,
    };
  }

  async listModels(): Promise<CatalogModel[]> {
    const abortController = new AbortController();
    const timer = setTimeout(() => abortController.abort(), 45_000);
    // Offene Eingabe ohne Nachricht: fragt nur den Katalog ab und löst keinen Modellaufruf aus.
    const silent = (async function* (): AsyncGenerator<SDKUserMessage> {
      await new Promise<void>((resolve) => abortController.signal.addEventListener('abort', () => resolve(), { once: true }));
    })();
    try {
      const q = query({ prompt: silent, options: await this.options({ abortController }) });
      const models = await q.supportedModels();
      const byId = new Map<string, CatalogModel>();
      for (const m of models) {
        const id = m.resolvedModel ?? m.value;
        if (id === 'default' || byId.has(id)) continue;
        byId.set(id, { id, label: m.displayName, description: m.description || null, efforts: m.supportsEffort ? [...(m.supportedEffortLevels ?? [])] : [], extraCost: mayCostExtra(id, m.description) });
      }
      return mergeModels(this.named, [...byId.values()]);
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError('provider', 'Claude hat keine Modellliste geliefert.');
    } finally {
      clearTimeout(timer);
      abortController.abort();
    }
  }

  async *stream(req: StreamRequest): AsyncIterable<ProviderEvent> {
    const abortController = new AbortController();
    const onAbort = () => abortController.abort();
    req.signal.addEventListener('abort', onAbort, { once: true });
    const state = { served: null as string | null };
    try {
      const options = await this.options({
        abortController,
        model: req.model,
        systemPrompt: req.system,
        maxTurns: 1,
        includePartialMessages: true,
        ...(req.effort ? { effort: req.effort as Options['effort'] } : {}),
      });
      req.signal.throwIfAborted();
      for await (const message of query({ prompt: req.prompt, options })) {
        const event = readClaudeMessage(message, state);
        if (event) yield event;
        if (event?.type === 'done') return;
      }
    } catch (err) {
      if (req.signal.aborted || err instanceof ProviderError) throw err;
      throw new ProviderError('provider', redact(`Das Claude-Programm meldet: ${err instanceof Error ? err.message : 'unbekannter Fehler'}`).slice(0, 300));
    } finally {
      req.signal.removeEventListener('abort', onAbort);
      abortController.abort();
    }
    throw new ProviderError('incomplete', 'Claude endete ohne Abschlussmeldung.');
  }
}
