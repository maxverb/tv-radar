// Tv-gids voor de komende dagen. Levert twee dingen:
// 1. alle uitzendingen (om bij elk signaal de eerstvolgende uitzending te vinden);
// 2. programma's waarvan de beschrijving een plaats uit de regio noemt.
import * as cheerio from 'cheerio';
import { haal } from '../lib/http.js';
import { nlDag, plusDagen, ddmmjjjj, vanNl } from '../lib/tijd.js';
import { norm, hash } from '../lib/tekst.js';

/** Lees één gidspagina (één zender, één dag). 'dag' is 'JJJJ-MM-DD'. */
export function leesGidsPagina(html, dag, zender) {
  const $ = cheerio.load(html);
  const uit = [];
  // De pagina begint met het programma dat rond middernacht nog loopt: dat hoort bij de vorige dag.
  let huidigeDag = plusDagen(dag, -1);
  let vorigeMinuten = null;
  $('.guide__guide .program').each((_, el) => {
    const $el = $(el);
    const tijd = $el.find('.program__starttime').clone().children().remove().end().text().trim();
    const m = tijd.match(/^(\d{1,2})[:.](\d{2})$/);
    if (!m) return;
    const minuten = +m[1] * 60 + +m[2];
    if (vorigeMinuten === null && minuten < 20 * 60) huidigeDag = dag; // geen overloper, pagina begint gewoon op de dag zelf
    if (vorigeMinuten !== null && minuten < vorigeMinuten) huidigeDag = plusDagen(huidigeDag, 1);
    vorigeMinuten = minuten;
    const [j, mnd, d] = huidigeDag.split('-').map(Number);
    const pad = $el.attr('href') || '';
    uit.push({
      titel: $el.find('.program__title').text().replace(/\s+/g, ' ').trim(),
      beschrijving: $el.find('.program__text').text().replace(/\s+/g, ' ').trim(),
      start: vanNl(j, mnd, d, +m[1], +m[2]).toISOString(),
      zender: zender.naam,
      rubriek: (pad.split('/')[1] || '').toLowerCase(),
      herhaling: $el.find('.label--rerun').length > 0,
      url: pad ? new URL(pad, 'https://www.tvgids.nl').href : `https://www.tvgids.nl/gids/${zender.id}`,
    });
  });
  return uit;
}

/**
 * De eigen gids van NPO heeft per aflevering een langere beschrijving dan TVgids.nl.
 * Die lezen we erbij voor NPO 1, 2 en 3. Lukt het niet, dan draait de rest gewoon door.
 */
export function leesNpoGids(items, zenderNaam, gaz, overslaan, nu) {
  const documenten = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.programStart) continue;
    const start = new Date(item.programStart * 1000);
    if (start < new Date(nu.getTime() - 3 * 3600e3)) continue;
    const titel = item.series?.title || item.mainTitle || '';
    const t = norm(titel);
    if (!t || overslaan.some((o) => t === o || t.startsWith(o + ' '))) continue;
    const tekst = [item.mainTitle, item.episodeTitle, item.synopsis].filter((x) => typeof x === 'string' && x.trim()).join('. ');
    const hits = gaz.zoek(tekst);
    if (!hits.length) continue;
    documenten.push({
      bron: 'gids',
      bronNaam: `NPO-gids ${zenderNaam}`,
      id: `npogids:${zenderNaam}:${start.toISOString()}:${t}`,
      hash: hash(tekst),
      url: 'https://npo.nl/start/gids',
      titel: item.mainTitle || titel,
      tekst,
      hits,
      meta: { programma: titel, zender: zenderNaam, start: start.toISOString() },
    });
  }
  return documenten;
}

async function npoBeschrijvingen({ config, gaz, nu, log }, overslaan) {
  const API = 'https://npo.nl/start/api/domain';
  const documenten = [];
  try {
    const kanalen = await haal(`${API}/guide-channels`, { als: 'json' });
    const gekozen = (Array.isArray(kanalen) ? kanalen : []).filter((k) => /^NPO ?[123]$/.test(String(k.title || '')));
    const vandaag = nlDag(nu);
    let dagenMetInhoud = 0;
    for (let i = 0; i <= config.gids.dagen_vooruit; i++) {
      const dag = plusDagen(vandaag, i);
      let gevonden = 0;
      for (const k of gekozen) {
        const items = await haal(`${API}/guide-channel?guid=${k.guid}&date=${ddmmjjjj(dag)}`, { als: 'json', pogingen: 1 }).catch(() => []);
        if (Array.isArray(items)) gevonden += items.length;
        documenten.push(...leesNpoGids(items, String(k.title).replace(/^NPO ?(\d)$/, 'NPO $1'), gaz, overslaan, nu));
      }
      if (!gevonden) break;
      dagenMetInhoud++;
    }
    log(`gids: NPO-beschrijvingen voor ${dagenMetInhoud} dagen, ${documenten.length} met een plaats uit de regio`);
  } catch (e) {
    log(`gids: NPO-beschrijvingen overgeslagen (${e.message})`);
  }
  return documenten;
}

export async function haalOp({ config, gaz, nu, log }) {
  const c = config.gids;
  const vandaag = nlDag(nu);
  const uitzendingen = [];
  const fouten = [];
  let paginas = 0;
  for (let i = 0; i <= c.dagen_vooruit; i++) {
    const dag = plusDagen(vandaag, i);
    let leegOpDezeDag = 0;
    for (const zender of c.zenders) {
      const url = i === 0 ? `https://www.tvgids.nl/gids/${zender.id}` : `https://www.tvgids.nl/gids/${ddmmjjjj(dag)}/${zender.id}`;
      try {
        const lijst = leesGidsPagina(await haal(url), dag, zender);
        paginas++;
        if (!lijst.length) leegOpDezeDag++;
        uitzendingen.push(...lijst);
      } catch (e) {
        fouten.push(e.message);
        if (fouten.length >= 6) break;
      }
    }
    if (fouten.length >= 6) break;
    // Verder vooruit heeft de gids soms nog niets: dan stoppen.
    if (leegOpDezeDag === c.zenders.length) break;
  }

  // Dubbele regels eruit (de overloper rond middernacht staat op twee pagina's).
  const uniek = new Map();
  for (const u of uitzendingen) uniek.set(`${u.zender}|${u.start}|${norm(u.titel)}`, u);
  const alle = [...uniek.values()].sort((a, b) => a.start.localeCompare(b.start));

  const overslaan = (config.sla_over_titels || []).map(norm);
  const documenten = [];
  for (const u of alle) {
    if (new Date(u.start) < new Date(nu.getTime() - 3 * 3600e3)) continue;
    if ((c.sla_over_rubrieken || []).includes(u.rubriek)) continue;
    const t = norm(u.titel);
    if (overslaan.some((o) => t === o || t.startsWith(o + ' '))) continue;
    const tekst = `${u.titel}. ${u.beschrijving}`;
    const hits = gaz.zoek(tekst);
    if (!hits.length) continue;
    documenten.push({
      bron: 'gids',
      bronNaam: `Tv-gids ${u.zender}`,
      id: `gids:${u.zender}:${u.start}:${t}`,
      hash: hash(tekst),
      url: u.url,
      titel: u.titel,
      tekst,
      hits,
      meta: { programma: u.titel, zender: u.zender, start: u.start },
    });
  }
  log(`gids: ${paginas} pagina's, ${alle.length} uitzendingen, ${documenten.length} met een plaats uit de regio`);
  if (c.npo_beschrijvingen) documenten.push(...(await npoBeschrijvingen({ config, gaz, nu, log }, overslaan)));
  return {
    documenten,
    uitzendingen: alle,
    status: {
      ok: alle.length > 0,
      aantal: alle.length,
      melding: alle.length
        ? `${alle.length} uitzendingen gelezen${fouten.length ? `, ${fouten.length} pagina's mislukt` : ''}`
        : `Niets kunnen lezen. ${fouten[0] || 'De pagina-opbouw is mogelijk veranderd.'}`,
    },
  };
}
