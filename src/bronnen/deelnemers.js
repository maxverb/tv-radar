// Deelnemerspagina's: per programma wie er meedoet, waar ze vandaan komen en wie er al uit ligt.
// Eén keer per dag wordt gezocht naar nieuwe pagina's; bekende pagina's worden alleen opnieuw
// geanalyseerd als de tekst veranderd is (bijvoorbeeld: iemand is afgevallen).
import * as cheerio from 'cheerio';
import { haal } from '../lib/http.js';
import { htmlNaarTekst, hash, fragmenten } from '../lib/tekst.js';

const ZENDER = /\b(NPO ?[123]|RTL ?[4578Z]|SBS ?6|SBS6|Net ?5|Veronica|Videoland|NPO Start)\b/;

/** Haal uit de overzichtspagina de programmapagina's en de vermoedelijke deelnemerspagina's. */
export function vindPaginas(html, basis) {
  const $ = cheerio.load(html);
  const urls = new Set();
  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') || '';
    let u;
    try {
      u = new URL(href, basis);
    } catch {
      return;
    }
    const m = u.pathname.match(/^\/entertainment\/series\/([a-z0-9-]+)(\/[a-z0-9-/]+)?\/?$/);
    if (!m) return;
    const schoon = `${u.origin}${u.pathname.replace(/\/$/, '')}`;
    urls.add(schoon);
    urls.add(`${u.origin}/entertainment/series/${m[1]}/deelnemers`);
    if (!schoon.endsWith('/deelnemers')) urls.add(`${schoon}/deelnemers`);
  });
  return [...urls];
}

/** Maak van een pagina een document, of null als er geen plaats uit de regio op staat. */
export function leesDeelnemersPagina(html, url, gaz, jaar = null) {
  let { h1, tekst } = htmlNaarTekst(html, { selectors: ['main', 'article', 'body'] });
  // Oude seizoenen staan onder 'Archief': die niet meenemen, anders krijg je signalen van jaren terug.
  const archief = tekst.search(/\n(?:Archief|Eerdere seizoenen|Vorige seizoenen)\b/);
  if (archief > 400) tekst = tekst.slice(0, archief);
  // Sommige pagina's zetten oude seizoenen onder een kop als 'seizoen 4 - 2019': vanaf daar afkappen.
  const ditJaar = jaar || new Date().getFullYear();
  for (const m of tekst.matchAll(/\n[^\n]{0,90}\bseizoen \d+\s*[-–]\s*(20\d\d)\b/gi)) {
    if (+m[1] < ditJaar - 1 && m.index > 400) {
      tekst = tekst.slice(0, m.index);
      break;
    }
  }
  const hits = gaz.zoek(tekst);
  const programma = h1.replace(/\b(deelnemers|kandidaten)\b/gi, '').replace(/\s+/g, ' ').trim() || null;
  return {
    hash: hash(tekst),
    document: hits.length
      ? {
          bron: 'deelnemers',
          bronNaam: 'Deelnemerspagina Ziggo',
          id: `dn:${url}`,
          hash: hash(tekst),
          url,
          titel: h1 || url,
          tekst,
          fragmentTekst: fragmenten(tekst, hits, { venster: 500, max: 7000 }),
          hits,
          meta: { programma, zender: (tekst.match(ZENDER) || [])[1] || null, start: null },
        }
      : null,
  };
}

export async function haalOp({ config, state, gaz, nu, log }) {
  const c = config.deelnemers;
  state.deelnemers ||= {};
  const bekend = state.deelnemers;
  const fouten = [];

  // 1. Zoek hooguit eens per dag naar nieuwe pagina's.
  const urenSinds = state.laatsteZoektocht ? (nu - new Date(state.laatsteZoektocht)) / 3600e3 : Infinity;
  let kandidaten = [...(c.startlijst || [])];
  if (urenSinds >= (c.opnieuw_zoeken_na_uren ?? 20)) {
    try {
      const gevonden = vindPaginas(await haal(c.overzicht), c.overzicht);
      kandidaten.push(...gevonden);
      state.laatsteZoektocht = nu.toISOString();
      log(`deelnemers: ${gevonden.length} mogelijke pagina's gevonden via het overzicht`);
    } catch (e) {
      fouten.push(`Overzicht: ${e.message}`);
    }
  }
  for (const url of kandidaten) bekend[url] ||= { status: 'nieuw' };

  // 2. Bezoek de pagina's. Pagina's die niet bestaan proberen we pas na een week weer.
  const documenten = [];
  let bezocht = 0;
  let goed = 0;
  for (const [url, info] of Object.entries(bekend)) {
    if (bezocht >= c.max_paginas) break;
    const dagenOud = info.op ? (nu - new Date(info.op)) / 864e5 : Infinity;
    if (info.status === 'geen' && dagenOud < 7) continue;
    // Pagina's met iemand uit de regio bekijken we elke ronde, de rest eens per dag.
    if (info.status === 'ok' && dagenOud < (info.regio ? 0.15 : 0.8)) continue;
    bezocht++;
    try {
      const { hash: h, document } = leesDeelnemersPagina(await haal(url, { pogingen: 1 }), url, gaz);
      goed++;
      bekend[url] = { status: 'ok', hash: h, op: nu.toISOString(), regio: Boolean(document) };
      // Of de tekst al beoordeeld is, houdt de radar centraal bij. Zo raakt er niets kwijt als de AI een ronde uitvalt.
      if (document) documenten.push(document);
    } catch (e) {
      if (e.status === 404 || e.status === 410) bekend[url] = { status: 'geen', op: nu.toISOString() };
      else {
        fouten.push(e.message);
        if (fouten.length >= 8) break;
      }
    }
  }
  const metRegio = Object.values(bekend).filter((b) => b.regio).length;
  log(`deelnemers: ${bezocht} pagina's bezocht, ${goed} gelezen, ${documenten.length} met een plaats uit de regio`);
  return {
    documenten,
    status: {
      ok: goed > 0 || bezocht === 0,
      aantal: metRegio,
      melding:
        goed > 0 || bezocht === 0
          ? `${metRegio} pagina's met iemand uit de regio in beeld${fouten.length ? `, ${fouten.length} mislukt` : ''}`
          : `Niets kunnen lezen. ${fouten[0] || ''}`,
    },
  };
}
