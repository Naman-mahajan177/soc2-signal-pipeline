// Node: Gate digest
// One Slack message per batch: counts by verdict, then every non-PASS contact with its reasons.
const items = $input.all().map(i => i.json);
if (!items.length) return [];
const doc = $('Get clients.json').first().json;
const client = doc.clients[items[0].client_id];
const count = (v) => items.filter(i => i.verdict === v).length;
const icon = { PASS: ':white_check_mark:', FIX: ':pencil2:', HOLD: ':double_vertical_bar:', BLOCK: ':no_entry:' };
const lines = [`*Pre-send gate, ${client ? client.name : items[0].client_id}, ${items[0].checked_on}*: ${items.length} contacts · PASS ${count('PASS')} · FIX ${count('FIX')} · HOLD ${count('HOLD')} · BLOCK ${count('BLOCK')}`];
for (const v of ['BLOCK', 'HOLD', 'FIX', 'PASS']) {
  for (const i of items.filter(x => x.verdict === v)) {
    lines.push(`${icon[v]} *${i.name}*, ${i.title} (${i.company}${i.tier ? ', ' + i.tier : ''}) · ${i.body_words} words`);
    for (const r of i.reasons) lines.push(`    • ${r}`);
  }
}
if (count('PASS')) lines.push('', `${count('PASS')} contact(s) pushed to the sequencer.`);
return [{ json: { channel: client ? client.slack_channel : doc.agency.slack_channel, text: lines.join('\n') } }];
