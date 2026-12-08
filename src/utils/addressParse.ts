import usStatesConfig from '../config/usStates.json';

export interface ParsedAddress {
  street: string;
  city: string;
  state: string;
  zip: string;
}

const STATES = usStatesConfig.states as Record<string, string>;
const NAME_TO_ABBR: Record<string, string> = Object.fromEntries(Object.entries(STATES).map(([abbr, name]) => [name, abbr]));
const COUNTRIES = new Set(usStatesConfig.countrySuffixes);

const toStateAbbr = (s: string): string | null => {
  const t = s.trim().toUpperCase().replace(/\./g, '');
  if (STATES[t]) return t;
  return NAME_TO_ABBR[t] ?? null;
};

// Splits a pasted one-line (or multi-line) US address — e.g. "1320 Arrow Point Dr, Ste 501,
// Cedar Park, TX 78613, USA" — into street / city / state / zip, all uppercase. Works from the
// END, where the format is reliable: optional country, then "STATE ZIP" (or state and zip as
// separate parts, state as abbreviation or full name), then the city; everything before that is
// the street (unit/suite parts kept). Returns null when no state or zip can be found, so the
// caller can fall back to a plain paste.
export function parseUsAddress(raw: string): ParsedAddress | null {
  const parts = raw
    .replace(/\r?\n/g, ',')
    .split(',')
    .map(p => p.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  if (parts.length === 0) return null;

  while (parts.length > 1 && COUNTRIES.has(parts[parts.length - 1].toUpperCase())) parts.pop();

  let state = '';
  let zip = '';
  // "TX 78613" / "Texas 78613-1234" / "TX" as the last part, or "78613" alone after a state part.
  const last = parts[parts.length - 1];
  const stateZip = last.match(/^(.*?)\s*(\d{5}(?:-\d{4})?)$/);
  if (stateZip) {
    zip = stateZip[2];
    const abbr = stateZip[1] ? toStateAbbr(stateZip[1]) : null;
    if (abbr) {
      state = abbr;
      parts.pop();
    } else if (!stateZip[1]) {
      parts.pop();
      const s = parts.length > 1 ? toStateAbbr(parts[parts.length - 1]) : null;
      if (s) { state = s; parts.pop(); }
    } else {
      // "Cedar Park TX 78613" with no comma before the state: pull the state off the end.
      const words = stateZip[1].split(' ');
      for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
        const s = toStateAbbr(words.slice(-n).join(' '));
        if (s) {
          state = s;
          parts[parts.length - 1] = words.slice(0, -n).join(' ');
          break;
        }
      }
      if (!state) return null;
    }
  } else {
    const s = parts.length > 1 ? toStateAbbr(last) : null;
    if (!s) return null;
    state = s;
    parts.pop();
  }

  // City = the part right before state/zip, but only when there's still a street left before it.
  const city = parts.length > 1 ? parts.pop()! : '';
  const street = parts.join(', ');
  if (!street) return null;
  return { street: street.toUpperCase(), city: city.toUpperCase(), state, zip };
}
