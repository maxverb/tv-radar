// Tv-nieuws en persberichten: sites die kandidaten bekendmaken en na de uitzending
// melden wie er afviel of won. Elk nieuw artikel wordt één keer gelezen.
import * as cheerio from 'cheerio';
import { haal } from '../lib/http.js';
import { htmlNaarTekst, hash, fragmenten, knip } from '../lib/tekst.js';

/** Lees een RSS- of Atom-feed. */
export function leesFeed(xml) {
  const $ = cheerio.load(xml, { xmlMode: true });
  const items = [];
  $('item, entry').each((_, el) => {
    const $el = $(el);
    const link = $el.find('link').first();
    const url = (link.text() || link.attr('href') || '').trim();
    const titel = $el.find('title').first().text().replace(/\s+/g, ' ').trim();
    const datum = $el.find('pubDate, published, updated').first().text().trim();
    if (url) items.push({ url, titel, datum: datum ? new Date(datum).toISOString() : null });
  });
  return items;
}

/** Haal artikellinks uit een overzichtspagina, gefilterd op een patroon. */
export function leesLinks(html, basis, patroon) {
  const $ = cheerio.load(html);
  const re = new RegExp(patroon);
  const gezien = new Map();
  $('a[href]').each((_, a) => {
    let url;
    try {
      url = new URL($(a).attr('href'), basis);
    } catch {
      return;
    }
    const schoon = `${url.origin}${url.pathname.replace(/\/$/, '')}`;
    if (re.test(schoon) && !gezien.has(schoon)) gezien.set(schoon, { url: schoon, titel: $(a).text().replace(/\s+/g, ' ').trim(), datum: null });
  });
  return [...gezien.values()];
}

export async function haalOp({ config, state, gaz, nu, log }) {
  const c = config.nieuws;
  const documenten = [];
  const fouten = [];
  let gelezen = 0;
  let bronnenGoed = 0;
  const dezeRonde = new Set();
  for (const bron of c.bronnen) {
    let items = [];
    try {
      const inhoud = await haal(bron.url);
      items = bron.soort === 'rss' ? leesFeed(inhoud) : leesLinks(inhoud, bron.url, bron.patroon);
      bronnenGoed++;
    } catch (e) {
      fouten.push(`${bron.naam}: ${e.message}`);
      continue;
    }
    let nieuw = 0;
    for (const item of items) {
      const id = `nw:${item.url}`;
      if (state.verwerkt[id] || dezeRonde.has(id)) continue;
      if (nieuw >= c.max_artikelen_per_bron) break;
      dezeRonde.add(id);
      nieuw++;
      try {
        const { h1, tekst } = htmlNaarTekst(await haal(item.url, { pogingen: 1 }), { selectors: ['article', 'main', 'body'] });
        gelezen++;
        const titel = h1 || item.titel;
        const hits = gaz.zoek(`${titel}\n${tekst}`);
        if (!hits.length) {
          // Niets uit de regio: onthouden zodat we het artikel niet opnieuw ophalen.
          state.verwerkt[id] = { hash: '-', op: nu.toISOString() };
          continue;
        }
        const volledig = `${titel}\n${tekst}`;
        documenten.push({
          bron: 'nieuws',
          bronNaam: bron.naam.replace(/ (nieuws|reality|amusement)$/i, ''),
          id,
          hash: hash(volledig),
          url: item.url,
          titel: knip(titel, 160),
          tekst: volledig,
          fragmentTekst: `${titel}\n${fragmenten(volledig, hits, { venster: 500, max: 5500 })}`,
          hits,
          meta: { programma: null, zender: null, start: null, gepubliceerd: item.datum },
        });
      } catch (e) {
        if (e.status === 404 || e.status === 410) state.verwerkt[id] = { hash: '-', op: nu.toISOString() };
        else fouten.push(e.message);
      }
    }
  }
  log(`nieuws: ${bronnenGoed}/${c.bronnen.length} bronnen bereikbaar, ${gelezen} nieuwe artikelen gelezen, ${documenten.length} met een plaats uit de regio`);
  return {
    documenten,
    status: {
      ok: bronnenGoed > 0,
      aantal: gelezen,
      melding: bronnenGoed
        ? `${bronnenGoed} van ${c.bronnen.length} bronnen bereikbaar, ${gelezen} nieuwe artikelen gelezen${fouten.length ? `. Let op: ${knip(fouten[0], 120)}` : ''}`
        : `Geen enkele bron bereikbaar. ${knip(fouten[0] || '', 140)}`,
    },
  };
}
