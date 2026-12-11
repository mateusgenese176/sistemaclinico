export interface Cid10Entry {
  raw: string;
  code: string;
  name: string;
  codeNorm: string;
  nameNorm: string;
  fullNorm: string;
}

export const CID_SEPARATOR_OPTIONS: Array<{ value: string; label: string; description: string }> = [
  { value: ',', label: ',', description: 'Vírgula' },
  { value: ';', label: ';', description: 'Ponto e vírgula' },
  { value: '.', label: '.', description: 'Ponto final' },
  { value: '(', label: '(', description: 'Abre parênteses' },
  { value: ')', label: ')', description: 'Fecha parênteses' },
  { value: '+', label: '+', description: 'Sinal de mais' },
];

const CID10_JSON_URL = '/assets/aistudio/cid10-v2019-sim_47aaceb9.json';

let cachedEntries: Cid10Entry[] | null = null;
let loadingPromise: Promise<Cid10Entry[]> | null = null;

export function normalizeText(str: string): string {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseCidEntry(raw: string): Cid10Entry {
  const dashIdx = raw.indexOf(' - ');
  const code = dashIdx !== -1 ? raw.slice(0, dashIdx).trim() : raw.trim();
  const name = dashIdx !== -1 ? raw.slice(dashIdx + 3).trim() : '';
  const codeNorm = normalizeText(code);
  const nameNorm = normalizeText(name);
  const fullNorm = normalizeText(raw);
  return { raw, code, name, codeNorm, nameNorm, fullNorm };
}

export async function loadCid10Catalog(): Promise<Cid10Entry[]> {
  if (cachedEntries) return cachedEntries;
  if (loadingPromise) return loadingPromise;

  loadingPromise = fetch(CID10_JSON_URL)
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`Falha ao carregar CID-10 (${res.status})`);
      }
      const list = (await res.json()) as string[];
      cachedEntries = list.map(parseCidEntry);
      return cachedEntries;
    })
    .catch((err) => {
      loadingPromise = null;
      throw err;
    });

  return loadingPromise;
}

export function searchCid10(
  catalog: Cid10Entry[],
  query: string,
  excludedCids: string[] = [],
  limit: number = 60
): Cid10Entry[] {
  const normQuery = normalizeText(query);
  if (!normQuery) {
    return catalog.filter((entry) => !excludedCids.includes(entry.raw)).slice(0, limit);
  }

  const tokens = normQuery.split(/\s+/).filter(Boolean);
  const excludedSet = new Set(excludedCids);

  const exactCodeMatches: Cid10Entry[] = [];
  const codePrefixMatches: Cid10Entry[] = [];
  const namePrefixMatches: Cid10Entry[] = [];
  const otherMatches: Cid10Entry[] = [];

  for (let i = 0; i < catalog.length; i++) {
    const entry = catalog[i];
    if (excludedSet.has(entry.raw)) continue;

    let matchesAll = true;
    for (let t = 0; t < tokens.length; t++) {
      if (!entry.fullNorm.includes(tokens[t])) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;

    if (entry.codeNorm === normQuery) {
      exactCodeMatches.push(entry);
    } else if (entry.codeNorm.startsWith(normQuery)) {
      codePrefixMatches.push(entry);
    } else if (entry.nameNorm.startsWith(normQuery)) {
      namePrefixMatches.push(entry);
    } else {
      otherMatches.push(entry);
    }

    if (
      exactCodeMatches.length + codePrefixMatches.length + namePrefixMatches.length + otherMatches.length >=
      limit * 3
    ) {
      // Enough candidates gathered; if we already have plenty of top-tier code matches, stop early
      if (exactCodeMatches.length + codePrefixMatches.length >= limit) break;
    }
  }

  return [...exactCodeMatches, ...codePrefixMatches, ...namePrefixMatches, ...otherMatches].slice(0, limit);
}

export function formatCidChain(cids: string[], separators: string[] = []): string {
  if (!cids || cids.length === 0) return '';
  let out = '';

  for (let i = 0; i < cids.length; i++) {
    const cid = cids[i];
    const hasNext = i < cids.length - 1;
    const rawSep = separators[i] !== undefined ? separators[i] : hasNext ? ',' : '';

    out += cid;

    if (hasNext) {
      if (rawSep === '(') {
        out += ' (';
      } else if (rawSep === ')') {
        out += ') ';
      } else if (rawSep === '+') {
        out += ' + ';
      } else if (rawSep === ',' || rawSep === ';' || rawSep === '.') {
        out += `${rawSep} `;
      } else if (rawSep === '') {
        out += ' ';
      } else {
        out += ` ${rawSep} `;
      }
    } else {
      if (rawSep === ')' || rawSep === '.') {
        out += rawSep;
      }
    }
  }

  return out.trim();
}
