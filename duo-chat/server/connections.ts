import { randomUUID } from 'node:crypto';
import {
  ACCOUNT_LABEL, PROVIDERS,
  type Blocker, type ConnectStep, type ConnectionView, type ModelView, type ProviderId,
} from '../shared/types.ts';
import { redact } from './redact.ts';
import type { Store } from './store.ts';
import { ProviderError, type AccountStatus, type CatalogModel, type ProviderAdapter } from './providers/types.ts';

export type Adapters = Record<ProviderId, ProviderAdapter>;

const RELEASE_HINT: Record<ProviderId, string> = {
  openai: 'Bestätige noch, dass du die Bedingungen für deinen Tarif und den Betrieb auf deinem Server geprüft hast.',
  anthropic: 'Bestätige noch, dass du die Bedingungen für deinen Tarif und den Betrieb auf deinem Server geprüft hast.',
};

/** Hält je Konto drei getrennte Zustände: Anmeldung, Freigabe zur Modellnutzung, Limit. */
export class Connections {
  private readonly store: Store;
  private readonly adapters: Adapters;
  private readonly status = new Map<ProviderId, AccountStatus>();
  private readonly catalog = new Map<ProviderId, { models: CatalogModel[]; error: string | null }>();

  constructor(store: Store, adapters: Adapters) {
    this.store = store;
    this.adapters = adapters;
  }

  /** Liest Anmeldung und Modellliste neu. Löst keinen Modellaufruf aus. */
  async check(provider: ProviderId): Promise<ConnectionView> {
    const adapter = this.adapters[provider];
    const status = await adapter.status();
    this.status.set(provider, status);
    const row = this.store.getConnection(provider);
    if (status.state === 'connected') {
      if (!row.connectionId) this.store.saveConnection(provider, { connectionId: randomUUID() });
      try {
        this.catalog.set(provider, { models: await adapter.listModels(), error: null });
      } catch (err) {
        this.catalog.set(provider, { models: [], error: err instanceof ProviderError ? err.message : 'Modellliste nicht verfügbar.' });
        if (err instanceof ProviderError && err.code === 'auth') this.status.set(provider, await adapter.status());
      }
    } else {
      this.catalog.set(provider, { models: [], error: null });
    }
    this.store.saveConnection(provider, { checkedAt: Date.now() });
    return this.view(provider);
  }

  checkAll() { return Promise.all(PROVIDERS.map((p) => this.check(p))); }

  view(provider: ProviderId): ConnectionView {
    const adapter = this.adapters[provider];
    const status = this.status.get(provider);
    const row = this.store.getConnection(provider);
    const limit = this.limit(provider);
    const release: ConnectionView['release'] = !status
      ? { state: 'unknown', text: 'Noch nicht geprüft.', confirmedAt: null }
      : status.release.state === 'granted' && adapter.needsTerms && !row.confirmedAt
        ? { state: 'unconfirmed', text: `${status.release.text} ${RELEASE_HINT[provider]}`, confirmedAt: null }
        : { ...status.release, confirmedAt: row.confirmedAt };
    return {
      provider,
      simulated: adapter.simulated,
      needsTerms: adapter.needsTerms,
      connectionId: row.connectionId,
      account: status
        ? { state: status.state, label: status.label, text: status.text }
        : { state: 'disconnected', label: null, text: 'Noch nicht geprüft.' },
      release,
      limit,
      models: this.models(provider),
      modelsError: this.catalog.get(provider)?.error ?? null,
      checkedAt: row.checkedAt,
    };
  }

  private limit(provider: ProviderId): ConnectionView['limit'] {
    const row = this.store.getConnection(provider);
    const active = row.limitReached && (row.limitUntil === null || row.limitUntil > Date.now());
    return active
      ? { reached: true, until: row.limitUntil, text: row.limitText ?? 'Nutzungslimit erreicht.' }
      : { reached: false, until: null, text: 'Kein Limit gemeldet.' };
  }

  private models(provider: ProviderId): ModelView[] {
    const { connectionId } = this.store.getConnection(provider);
    const checks = this.store.modelChecks(provider, connectionId);
    return (this.catalog.get(provider)?.models ?? []).map((m) => {
      const check = checks.get(m.id);
      const state = this.adapters[provider].simulated || check?.ok ? 'verified' : check ? 'blocked' : 'listed';
      return { ...m, state, reason: state === 'blocked' ? (check?.reason ?? 'Der Testaufruf ist fehlgeschlagen.') : null };
    });
  }

  /** Kontogründe, aus denen dieser Anbieter gerade nicht aufgerufen werden darf. */
  accountBlockers(provider: ProviderId): Blocker[] {
    const v = this.view(provider);
    const name = ACCOUNT_LABEL[provider];
    if (v.account.state !== 'connected') {
      return [{ provider, code: 'account', text: v.account.state === 'expired' ? `${name}: Die Anmeldung ist abgelaufen.` : `${name}: Kein Konto verbunden.` }];
    }
    if (v.release.state !== 'granted') return [{ provider, code: 'release', text: `${name}: ${v.release.text}` }];
    if (v.limit.reached) return [{ provider, code: 'limit', text: `${name}: ${v.limit.text}` }];
    return [];
  }

  /** Alles, was einem Auftrag mit diesem Modell und Denkaufwand entgegensteht. */
  blockers(provider: ProviderId, modelId: string | null, effort: string | null): Blocker[] {
    const account = this.accountBlockers(provider);
    if (account.length) return account;
    const name = ACCOUNT_LABEL[provider];
    if (!modelId) return [{ provider, code: 'model', text: `${name}: Noch kein Modell gewählt.` }];
    const model = this.models(provider).find((m) => m.id === modelId);
    if (!model) return [{ provider, code: 'model', text: `${name}: „${modelId}“ steht nicht in der Modellliste deines Kontos. Wähle ein anderes Modell.` }];
    if (model.state === 'blocked') return [{ provider, code: 'model', text: `${name}: ${model.label} ist gesperrt. ${model.reason}` }];
    if (model.state === 'listed') return [{ provider, code: 'model', text: `${name}: ${model.label} ist noch nicht geprüft.` }];
    if (effort && !model.efforts.includes(effort)) return [{ provider, code: 'effort', text: `${name}: ${model.label} unterstützt den Denkaufwand „${effort}“ nicht.` }];
    return [];
  }

  /** Eine kurze echte Anfrage. Erst sie belegt, dass das Modell über dieses Konto antwortet. */
  async probe(provider: ProviderId, modelId: string, acceptCost = false): Promise<ConnectionView> {
    const blocked = this.accountBlockers(provider);
    if (blocked[0]) throw new ProviderError('not_approved', blocked[0].text);
    const model = this.models(provider).find((m) => m.id === modelId);
    if (!model) throw new ProviderError('model_unavailable', 'Diese Modellkennung ist nicht bestätigt.');
    if (model.extraCost && !acceptCost) throw new ProviderError('extra_billing', `${model.label} kann je nach Tarif bezahlte Zusatznutzung auslösen. Bestätige das zuerst.`);
    const connectionId = this.store.getConnection(provider).connectionId!;
    try {
      const events = this.adapters[provider].stream({
        model: modelId, system: 'Antworte nur mit dem Wort OK.', prompt: 'Verbindungstest', effort: null, length: 'kurz',
        signal: AbortSignal.timeout(90_000),
        meta: { kind: 'probe', stepKey: 'probe', attempt: 1, task: 'Verbindungstest', lastText: null, additions: [] },
      });
      let done = false;
      for await (const ev of events) {
        if (ev.type === 'model' || ev.type === 'done') requireModel(modelId, ev.model);
        if (ev.type === 'done') done = true;
      }
      if (!done) throw new ProviderError('incomplete', 'Der Testaufruf endete ohne Abschluss.');
      this.store.saveModelCheck(provider, modelId, connectionId, true, null);
    } catch (err) {
      const e = err instanceof ProviderError ? err : new ProviderError('timeout', 'Der Testaufruf hat nicht rechtzeitig geantwortet.');
      if (model.extraCost && e.code === 'extra_billing') {
        // Betrifft nur dieses Modell. Die übrigen laufen weiter im Tarif.
        this.store.saveModelCheck(provider, modelId, connectionId, false, 'In deinem Tarif nur gegen bezahlte Zusatznutzung.');
        return this.view(provider);
      }
      this.noteFailure(provider, e);
      // Nur Gründe, die am Modell liegen, sperren das Modell.
      if (['model_unavailable', 'model_switched'].includes(e.code)) this.store.saveModelCheck(provider, modelId, connectionId, false, e.message);
      else throw e;
    }
    return this.view(provider);
  }

  noteFailure(provider: ProviderId, err: ProviderError) {
    if (err.code === 'rate_limit' || err.code === 'extra_billing') {
      this.store.saveConnection(provider, { limitReached: true, limitUntil: err.until, limitText: redact(err.message) });
    }
    const status = this.status.get(provider);
    if (err.code === 'auth' && status) this.status.set(provider, { ...status, state: 'expired', text: err.message });
    if (err.code === 'not_approved' && status) this.status.set(provider, { ...status, release: { state: 'missing', text: err.message } });
  }

  clearLimit(provider: ProviderId) {
    this.store.saveConnection(provider, { limitReached: false, limitUntil: null, limitText: null });
  }

  confirmRelease(provider: ProviderId, confirmed: boolean): ConnectionView {
    this.store.saveConnection(provider, { confirmedAt: confirmed ? Date.now() : null });
    return this.view(provider);
  }

  async connect(provider: ProviderId): Promise<ConnectStep> {
    const step = await this.adapters[provider].connect(() => {
      // Neue Anmeldung, neue Kennung: alte Modellprüfungen gelten nicht weiter.
      this.store.saveConnection(provider, { connectionId: randomUUID(), limitReached: false, limitUntil: null, limitText: null });
      void this.check(provider);
    });
    if (step.kind === 'done') await this.check(provider);
    return step;
  }

  async disconnect(provider: ProviderId): Promise<{ text: string; revoked: boolean }> {
    const result = await this.adapters[provider].disconnect();
    this.store.saveConnection(provider, { connectionId: null, confirmedAt: null, limitReached: false, limitUntil: null, limitText: null });
    await this.check(provider);
    return result;
  }
}

/** Bricht ab, sobald ein anderes Modell antwortet als das gewählte oder der Anbieter keines nennt. */
export function requireModel(requested: string, served: string) {
  if (sameModel(requested, served)) return;
  throw new ProviderError('model_switched', served
    ? `Statt des gewählten Modells hat ${served} geantwortet. Der Beitrag wird nicht verwendet.`
    : 'Der Anbieter hat nicht gemeldet, welches Modell geantwortet hat. Der Beitrag wird nicht verwendet.');
}

/** Gleiche Kennung oder datierte Ausgabe derselben Kennung, etwa „name“ und „name-2026-01-31“. */
export function sameModel(requested: string, served: string): boolean {
  if (!served) return false;
  const strip = (s: string) => s.replace(/\[[^\]]*\]$/, '').replace(/-(\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  return strip(requested) === strip(served);
}
