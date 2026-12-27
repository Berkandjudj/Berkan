import { PROVIDER_LABEL, type ChatDetail, type Message } from '../shared/types.ts';
import { redactKeys } from './redact.ts';

const KIND: Record<Message['kind'], string> = {
  task: 'Aufgabe', addition: 'Ergänzung', opening: 'Einstieg', turn: 'Gesprächsbeitrag', final: 'Schlussbeitrag', direct: 'Einzelantwort',
};
const STATUS: Record<Message['status'], string> = { running: 'läuft', complete: 'fertig', failed: 'fehlgeschlagen', stopped: 'gestoppt' };
const name = (p: Message['author'] | Message['target']) => (p === 'user' ? 'Du' : p === 'both' ? 'beide Modelle' : PROVIDER_LABEL[p]);
const time = (ms: number) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

export function exportMarkdown(chat: ChatDetail, demo: boolean): string {
  const number = new Map(chat.messages.map((m, i) => [m.id, i + 1]));
  const out = [`# ${chat.title}`, '', `Exportiert am ${time(Date.now())}${demo ? '. Alle Modellbeiträge stammen aus der Simulation.' : ''}`, ''];
  for (const job of chat.jobs) {
    for (const m of chat.messages.filter((x) => x.jobId === job.id)) {
      const solo = m.kind === 'final' && job.soloProvider ? 'Einzelantwort nach Ausfall' : KIND[m.kind];
      out.push(`## ${number.get(m.id)}. ${name(m.author)} an ${name(m.target)}: ${solo}`, '');
      const facts = [
        ...(m.modelRequested ? [`Modell: ${m.modelServed ?? m.modelRequested}`] : []),
        ...(m.replyToId && number.has(m.replyToId) ? [`Bezug: Beitrag ${number.get(m.replyToId)}`] : []),
        ...(m.round ? [`Runde ${m.round}`] : []),
        `Status: ${STATUS[m.status]}`,
        time(m.createdAt),
      ];
      out.push(`_${facts.join(' | ')}_`, '');
      if (m.text) out.push(m.text.trim(), '');
      if (m.errorText) out.push(`> Fehler: ${m.errorText}`, '');
    }
    if (job.status === 'stopped') out.push('_Dieser Auftrag wurde gestoppt. Es gibt keinen Schlussbeitrag._', '');
  }
  return redactKeys(out.join('\n'));
}
