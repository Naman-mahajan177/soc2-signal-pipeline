// ---- lib_soc2: JavaScript port of qpilot/soc2.py. Parity with the Python classifier is
// checked by n8n/tests/test_parity.js on every fixture page. ----
const SOC2 = String.raw`SOC\s?-?\s?2(?:®)?`;
const TYPE2 = String.raw`Type\s?(?:II|2|Two)\b`;
const TYPE1 = String.raw`Type\s?(?:I|1|One)\b`;
const RE_TYPE2 = new RegExp(`(?:${SOC2}[^.\\n]{0,40}?${TYPE2})|(?:${TYPE2}[^.\\n]{0,25}?${SOC2})|(?:SOC2\\s?II\\b)`, 'i');
const RE_TYPE1 = new RegExp(`${SOC2}[^.\\n]{0,25}?${TYPE1}`, 'i');
const RE_SOC2_ANY = new RegExp(SOC2, 'i');
const IN_PROGRESS = /\b(in progress|pursuing|working towards?|on the road to|observation period (?:started|began|begins|is underway)|currently in (?:the |an )?observation|readiness|preparing for|expected (?:in|by)|plan(?:ning)? to (?:achieve|complete))\b/i;
const PROVIDER_CLAIM = /(hosted on|hosting provider|certified providers|subprocessors?|data ?cent(?:er|re)s?)|((AWS|Amazon Web Services|Google Cloud|GCP|Azure|NetSuite)\b[^.]{0,40}\b(holds|has|is|maintains)\b)/i;
const FRAMEWORKS = {
  'HITRUST': /\bHITRUST\b/i,
  'HIPAA': /\bHIPAA\b/i,
  'ISO 27001': /\bISO\s?\/?(?:IEC)?\s?27001\b/i,
  'ISO 42001': /\bISO\s?\/?(?:IEC)?\s?42001\b/i,
  'FedRAMP': /\bFedRAMP\b/i,
  'CJIS': /\bCJIS\b/i,
  'PCI DSS': /\bPCI(?:[\s-]?DSS)?\b/i,
  'SOC 1': /\bSOC\s?1\b/i,
};
const STATUS_RANK = { CONFIRMED_TYPE_II: 5, IN_PROGRESS: 4, TYPE_I_ONLY: 3, TYPE_UNSTATED: 2, NOT_FOUND: 1 };

function decodeEntities(t) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', reg: '®', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' };
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return named[e.toLowerCase()] ?? m;
  });
}

function pageText(html) {
  let h = String(html || '');
  h = h.replace(/<!--[\s\S]*?-->/g, ' ');
  h = h.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const alts = [];
  h.replace(/<img\b[^>]*?\balt\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, a, d, s) => { alts.push(d ?? s ?? ''); return m; });
  const text = h.replace(/<[^>]+>/g, '\n');
  return decodeEntities(text) + '\n' + decodeEntities(alts.join(' '));
}

function sentences(text) {
  return text.split(/(?<!\bInc\.)(?<!\bLtd\.)(?<!\bCo\.)(?<=[.!?])\s+|\n+/)
    .filter(p => p && p.trim())
    .map(p => p.replace(/\s+/g, ' ').trim());
}

function classifySentence(s) {
  if (RE_TYPE2.test(s)) {
    if (IN_PROGRESS.test(s)) return ['IN_PROGRESS', 'audit not complete'];
    if (PROVIDER_CLAIM.test(s)) return ['TYPE_UNSTATED', 'claim is about a provider, not the company'];
    return ['CONFIRMED_TYPE_II', ''];
  }
  if (RE_TYPE1.test(s)) return ['TYPE_I_ONLY', 'only Type I named'];
  if (RE_SOC2_ANY.test(s)) return ['TYPE_UNSTATED', 'SOC 2 named without report type'];
  return ['', ''];
}

// Returns {status, quote, url, frameworks[]}; merges into `result` when given (best status wins).
function checkPage(html, url, result) {
  result = result || { status: 'NOT_FOUND', quote: '', url: '', frameworks: [] };
  const text = pageText(html);
  for (const [name, rx] of Object.entries(FRAMEWORKS)) {
    if (rx.test(text) && !result.frameworks.includes(name)) result.frameworks.push(name);
  }
  for (const s of sentences(text)) {
    const [status] = classifySentence(s);
    if (!status) continue;
    if (STATUS_RANK[status] > STATUS_RANK[result.status]) {
      result.status = status; result.quote = s.slice(0, 300); result.url = url;
    }
  }
  return result;
}
