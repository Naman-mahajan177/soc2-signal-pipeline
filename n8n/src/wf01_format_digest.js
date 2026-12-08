// Node: Format Slack digest
// One message per run, only when something changed or the run looks broken.
const cfg = $('Config').first().json;
const items = $input.all().map(i => i.json);
const summary = items.find(i => i.type === 'run_summary') || {};
const alerts = items.filter(i => i.type !== 'run_summary');
if (!alerts.length && !summary.unhealthy) return [];

const order = { act: 0, check: 1, info: 2 };
const label = { act: ':red_circle: *Act*', check: ':large_yellow_circle: *Check*', info: ':white_circle: *Info*' };
alerts.sort((a, b) => order[a.severity] - order[b.severity] || a.company.localeCompare(b.company));
const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
const lines = [`*Account watcher, ${summary.checked_on}*: ${n(alerts.length, 'change')} across ${summary.accounts} accounts (${n(summary.requests, 'request')}, ${n(summary.errors, 'error')})`];
let sev = '';
for (const a of alerts) {
  if (a.severity !== sev) { sev = a.severity; lines.push('', label[sev]); }
  lines.push(`• *${a.company}* (${a.type.replace(/_/g, ' ')}): ${a.message}${a.evidence_url ? ` <${a.evidence_url}|source>` : ''}`);
}
if (summary.unhealthy) {
  lines.push('', `:warning: More than 30% of requests failed. First errors:`);
  for (const e of summary.error_list) lines.push(`• ${e.company}: ${e.why} (${e.url})`);
}
return [{ json: { channel: cfg.slack_channel, text: lines.join('\n'), alert_count: alerts.length } }];
