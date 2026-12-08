// Node: Build fetch list
// Joins the researched inputs with the last pipeline run, then lists every page and job board to re-read.
// Watched: every INCLUDED account, plus EXCLUDED accounts whose exclusion was the SOC 2 baseline
// (they can become eligible). Accounts excluded only for size or vendor category are skipped.
const cfg = $('Config').first().json;
const input = parseCSV($('Get accounts_input.csv').first().json.csv);
const scored = parseCSV($('Get accounts_scored.csv').first().json.csv);
const prevByDomain = Object.fromEntries(scored.map(r => [r.domain.toLowerCase(), r]));
const DEFAULT_PATHS = ['', '/security', '/trust', '/trust-center', '/compliance', '/security-compliance'];

const viaProxy = (url) => cfg.fetch_proxy ? cfg.fetch_proxy.replace('{url}', encodeURIComponent(url)) : url;
const out = [];
for (const row of input) {
  const domain = row.domain.toLowerCase();
  const prev = prevByDomain[domain];
  if (!prev) continue;
  const watch = prev.status === 'INCLUDED' || /baseline not met/i.test(prev.exclusion_reasons);
  if (!watch) continue;

  const urls = new Set();
  if (prev.soc2_url) urls.add(prev.soc2_url);
  for (const u of (row.security_urls || '').split(';').map(x => x.trim()).filter(Boolean)) urls.add(u);
  // Accounts without a confirmed statement get the usual on-domain trust paths as well.
  const guesses = new Set();
  if (prev.soc2_status !== 'CONFIRMED_TYPE_II') for (const p of DEFAULT_PATHS) { const u = `https://${domain}${p}`; if (!urls.has(u)) guesses.add(u); }
  for (const u of urls) out.push({ json: { kind: 'page', guess: false, domain, company: row.company, source_url: u, url: viaProxy(u) } });
  for (const u of guesses) out.push({ json: { kind: 'page', guess: true, domain, company: row.company, source_url: u, url: viaProxy(u) } });

  const tpl = cfg[`${row.ats}_api`];
  if (row.ats && row.ats_board && tpl) {
    out.push({ json: { kind: 'ats', domain, company: row.company, ats: row.ats, source_url: tpl.replace('{board}', row.ats_board), url: tpl.replace('{board}', row.ats_board) } });
  }
}
return out;
