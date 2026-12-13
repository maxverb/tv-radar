// NPO-ondertitels: wat er gisteren en vandaag echt gezegd is op NPO 1, 2 en 3.
// We halen het ondertitelbestand op, zoeken plaatsnamen uit de regio en bewaren alleen
// de korte passage eromheen. Het volledige bestand wordt nergens opgeslagen.
import { haal } from '../lib/http.js';
import { nlDag, plusDagen, ddmmjjjj } from '../lib/tijd.js';
import { vttNaarCues, tijdcode, norm, hash } from '../lib/tekst.js';

const API = 'https://npo.nl/start/api/domain';

/** Maak van ondertitelregels de passages rond de treffers, met tijdcode ervoor. */
export function passages(cues, gaz, { rondom = 4, max = 6500 } = {}) {
  const tekst = cues.map((c) => c.tekst).join('\n');
  const hits = gaz.zoek(tekst);
  if (!hits.length) return { hits, fragmentTekst: '', eerste: null };
  // Van tekenpositie naar regelnummer.
  const begin = [];
  let p = 0;
  for (const c of cues) {
    begin.push(p);
    p += c.tekst.length + 1;
  }
  const regelVan = (index) => {
    let lo = 0;
    let hi = begin.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (begin[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const stukken = [];
  for (const h of hits) {
    const r = regelVan(h.index);
    const van = Math.max(0, r - rondom);
    const tot = Math.min(cues.length - 1, r + rondom);
    const vorige = stukken[stukken.length - 1];
    if (vorige && van <= vorige.tot + 1) vorige.tot = Math.max(vorige.tot, tot);
    else stukken.push({ van, tot });
  }
  let uit = '';
  for (const s of stukken) {
    const deel = `[${tijdcode(cues[s.van].t)}] ` + cues.slice(s.van, s.tot + 1).map((c) => c.tekst).join(' ');
    if (uit.length + deel.length > max) break;
    uit += (uit ? '\n' : '') + deel;
  }
  return { hits, fragmentTekst: uit, eerste: tijdcode(cues[regelVan(hits[0].index)].t) };
}

export async function haalOp({ config, state, gaz, nu, log }) {
  const c = config.ondertitels;
  const overslaan = (config.sla_over_titels || []).map(norm);
  const seizoenen = new Map();
  const afleveringen = new Map();
  const fouten = [];

  async function vindProductId(item) {
    const prog = item.program || {};
    if (prog.productId) return prog.productId;
    const serie = item.series?.slug;
    const seizoen = item.season?.slug;
    if (serie && seizoen) {
      if (!seizoenen.has(serie)) seizoenen.set(serie, await haal(`${API}/series-seasons?slug=${encodeURIComponent(serie)}`, { als: 'json', pogingen: 1 }).catch(() => []));
      const s = (seizoenen.get(serie) || []).find((x) => x.slug === seizoen);
      if (s?.guid) {
        if (!afleveringen.has(s.guid)) afleveringen.set(s.guid, await haal(`${API}/programs-by-season?guid=${s.guid}`, { als: 'json', pogingen: 1 }).catch(() => []));
        const p = (afleveringen.get(s.guid) || []).find((x) => x.guid === prog.guid);
        if (p?.productId) return p.productId;
      }
    }
    if (prog.slug) {
      const pagina = await haal(`https://npo.nl/start/video/${prog.slug}`, { pogingen: 1 }).catch(() => '');
      const m = pagina.match(/"productId"\W+"([^"]+)"/) || pagina.match(/productId\\":\\"([^"\\]+)/);
      if (m) return m[1];
    }
    return null;
  }

  let kanalen;
  try {
    kanalen = await haal(`${API}/guide-channels`, { als: 'json' });
  } catch (e) {
    return { documenten: [], status: { ok: false, aantal: 0, melding: `NPO-gids niet bereikbaar: ${e.message}` } };
  }
  const gekozen = (Array.isArray(kanalen) ? kanalen : []).filter((k) => c.zenders.includes(String(k.title || '').replace(/\s+/g, '')));
  if (!gekozen.length) {
    return { documenten: [], status: { ok: false, aantal: 0, melding: 'NPO-gids gaf geen NPO 1, 2 of 3 terug. De opbouw is mogelijk veranderd.' } };
  }

  const vandaag = nlDag(nu);
  const documenten = [];
  state.ondertitelWacht ||= {};
  const wachtrij = state.ondertitelWacht;
  for (const [id, op] of Object.entries(wachtrij)) if (nu - new Date(op) > 3 * 864e5) delete wachtrij[id];
  let wachtend = 0;
  let bekeken = 0;
  let metOndertitel = 0;
  let zonder = 0;
  let voorbeeldGetoond = false;
  uiterste: for (let terug = c.dagen_terug; terug >= 0; terug--) {
    const dag = plusDagen(vandaag, -terug);
    for (const kanaal of gekozen) {
      let items;
      try {
        items = await haal(`${API}/guide-channel?guid=${kanaal.guid}&date=${ddmmjjjj(dag)}`, { als: 'json' });
      } catch (e) {
        fouten.push(e.message);
        continue;
      }
      if (!voorbeeldGetoond && Array.isArray(items) && items[0]) {
        log(`ondertitels: velden in de NPO-gids: ${Object.keys(items[0]).join(', ')}`);
        voorbeeldGetoond = true;
      }
      for (const item of Array.isArray(items) ? items : []) {
        const prog = item.program;
        if (!prog?.guid || !item.programStart) continue;
        const start = new Date(item.programStart * 1000);
        const einde = new Date(start.getTime() + (item.durationInSeconds || 1800) * 1000);
        if (einde > new Date(nu.getTime() - 20 * 60e3)) continue; // nog niet afgelopen
        const titel = item.series?.title || item.mainTitle || prog.title || '';
        const t = norm(titel);
        if (!t || overslaan.some((o) => t === o || t.startsWith(o + ' '))) continue;
        const id = `ot:${prog.guid}`;
        if (state.verwerkt[id]) continue;
        // Was er vorige keer nog geen ondertitel, dan proberen we het pas na vijf uur opnieuw.
        if (wachtrij[id] && nu - new Date(wachtrij[id]) < 5 * 3600e3) {
          wachtend++;
          continue;
        }
        if (bekeken >= c.max_per_run) break uiterste;
        bekeken++;
        try {
          const productId = await vindProductId(item);
          if (!productId) {
            zonder++;
            if (nu - einde > 20 * 3600e3) state.verwerkt[id] = { hash: 'geen-id', op: nu.toISOString() };
            else wachtrij[id] = nu.toISOString();
            continue;
          }
          let vtt;
          try {
            vtt = await haal(`https://cdn.npoplayer.nl/subtitles/nl/${productId}.vtt`, { pogingen: 1 });
          } catch (e) {
            zonder++;
            // Ondertitels komen soms later online: pas na een dag opgeven.
            if (e.status && nu - einde > 20 * 3600e3) state.verwerkt[id] = { hash: 'geen-ondertitel', op: nu.toISOString() };
            else if (e.status) wachtrij[id] = nu.toISOString();
            else fouten.push(e.message);
            continue;
          }
          const cues = vttNaarCues(vtt);
          if (cues.length < 5) {
            zonder++;
            continue;
          }
          metOndertitel++;
          const { hits, fragmentTekst, eerste } = passages(cues, gaz);
          if (!hits.length) {
            state.verwerkt[id] = { hash: '-', op: nu.toISOString() };
            continue;
          }
          const url = item.series?.slug && item.season?.slug && prog.slug
            ? `https://npo.nl/start/serie/${item.series.slug}/${item.season.slug}/${prog.slug}`
            : `https://npo.nl/start/video/${prog.slug || ''}`;
          documenten.push({
            bron: 'ondertitels',
            bronNaam: 'NPO-ondertitels',
            id,
            hash: hash(fragmentTekst),
            url,
            titel: item.mainTitle || titel,
            tekst: fragmentTekst,
            fragmentTekst,
            hits,
            tijdcode: eerste,
            meta: { programma: titel, zender: String(kanaal.title).replace(/^NPO(\d)$/, 'NPO $1'), start: start.toISOString() },
          });
        } catch (e) {
          fouten.push(e.message);
        }
      }
    }
  }
  log(`ondertitels: ${bekeken} uitzendingen bekeken, ${metOndertitel} met ondertitels, ${zonder} zonder, ${wachtend} wachten nog, ${documenten.length} met een plaats uit de regio`);
  // Een ronde zonder nieuwe ondertitels is normaal (alles is al gelezen). Pas als het anderhalve dag
  // niet meer lukt, is er iets mis.
  if (metOndertitel > 0) state.ondertitelsGelukt = nu.toISOString();
  const laatst = state.ondertitelsGelukt ? (nu - new Date(state.ondertitelsGelukt)) / 3600e3 : Infinity;
  const ok = metOndertitel > 0 || laatst < 36;
  const open = zonder + wachtend;
  return {
    documenten,
    status: {
      ok,
      aantal: metOndertitel,
      melding: ok
        ? `${metOndertitel} nieuwe uitzendingen doorzocht${open ? `, bij ${open} is er (nog) geen ondertitel` : ''}`
        : `Al anderhalve dag geen ondertitels kunnen lezen (${bekeken} geprobeerd). ${fouten[0] || 'Mogelijk blokkeert NPO verzoeken van buiten Nederland of is het adres veranderd.'}`,
    },
  };
}
