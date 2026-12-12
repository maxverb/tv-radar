// Netjes ophalen: herkenbare afzender, pauze per site, tijdslimiet en een tweede poging.
const AFZENDER =
  'tv-radar/0.1 (proef Omroep West en Rijnmond; https://github.com/maxverb/tv-radar)';
const laatste = new Map();
// RADAR_ZONDER_PAUZE is alleen voor de tests, waar niets echt van internet komt.
const wacht = (ms) => new Promise((r) => setTimeout(r, process.env.RADAR_ZONDER_PAUZE ? 0 : ms));

export class HaalFout extends Error {
  constructor(melding, status) {
    super(melding);
    this.status = status;
  }
}

export async function haal(url, { als = 'tekst', tijdslimiet = 25000, pauze = 700, headers = {}, pogingen = 2 } = {}) {
  const host = new URL(url).host;
  let fout;
  for (let poging = 1; poging <= pogingen; poging++) {
    const sinds = Date.now() - (laatste.get(host) || 0);
    if (sinds < pauze) await wacht(pauze - sinds);
    laatste.set(host, Date.now());
    const stop = new AbortController();
    const klok = setTimeout(() => stop.abort(), tijdslimiet);
    try {
      const r = await fetch(url, {
        signal: stop.signal,
        redirect: 'follow',
        headers: { 'user-agent': AFZENDER, 'accept-language': 'nl-NL,nl;q=0.9', ...headers },
      });
      if (!r.ok) {
        // 4xx heeft geen zin om te herhalen, behalve 429 (te druk).
        if (r.status < 500 && r.status !== 429) throw new HaalFout(`HTTP ${r.status} bij ${url}`, r.status);
        fout = new HaalFout(`HTTP ${r.status} bij ${url}`, r.status);
      } else {
        return als === 'json' ? await r.json() : await r.text();
      }
    } catch (e) {
      if (e instanceof HaalFout && e.status && e.status < 500 && e.status !== 429) throw e;
      fout = e instanceof HaalFout ? e : new HaalFout(`${e.name === 'AbortError' ? 'Tijdslimiet' : e.message} bij ${url}`);
    } finally {
      clearTimeout(klok);
    }
    if (poging < pogingen) await wacht(2500 * poging);
  }
  throw fout;
}
