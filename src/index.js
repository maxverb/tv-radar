// TV-radar: wie en wat uit de regio van Omroep West en Rijnmond is op landelijke tv.
// Draait een paar keer per dag via GitHub Actions en schrijft docs/data.json voor de pagina.
import { appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { bouwGazetteer } from './lib/gazetteer.js';
import { analyseer, zonderAi, heeftSleutel, controleerSleutel } from './lib/mistral.js';
import { leesJson, schrijfJson, legeState, maakSignaal, voegToe, status, ruimOp } from './lib/store.js';
import { norm } from './lib/tekst.js';
import * as gids from './bronnen/gids.js';
import * as deelnemers from './bronnen/deelnemers.js';
import * as nieuws from './bronnen/nieuws.js';
import * as ondertitels from './bronnen/ondertitels.js';

const pad = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const BRONNEN = { nieuws, deelnemers, ondertitels, gids };

/** Zoek bij een programmatitel de eerstvolgende uitzending in de gids. */
export function volgendeUitzending(programma, uitzendingen, nu) {
  const p = norm(programma);
  if (p.length < 4) return null;
  const komend = uitzendingen
    .filter((u) => new Date(u.start) >= new Date(nu.getTime() - 3600e3))
    .sort((a, b) => a.start.localeCompare(b.start));
  // Eerst de exacte titel; pas als die er niet is een titel die ermee begint
  // (anders wint 'Heel Holland Bakt Kids' van 'Heel Holland Bakt').
  let straks = komend.filter((u) => norm(u.titel) === p);
  if (!straks.length) {
    straks = komend.filter((u) => {
      const t = norm(u.titel);
      return t.startsWith(p + ' ') || (t.length >= 6 && p.startsWith(t + ' '));
    });
  }
  if (!straks.length) return null;
  // Liever de eerste gewone uitzending dan een nachtelijke herhaling.
  const beste = straks.find((u) => !u.herhaling) || straks[0];
  return { start: beste.start, zender: beste.zender, titel: beste.titel, herhaling: beste.herhaling };
}

export async function draai({ nu = new Date(), log = console.log, uitvoerMap = null } = {}) {
  // uitvoerMap is alleen voor de tests: dan komen data.json en state.json in een tijdelijke map.
  const uit = (p) => (uitvoerMap ? `${uitvoerMap}/${p}` : pad(p));
  const regio = await leesJson(pad('config/regio.json'), null);
  const config = await leesJson(pad('config/bronnen.json'), null);
  if (!regio || !config) throw new Error('config/regio.json of config/bronnen.json ontbreekt of is geen geldige JSON');
  const state = { ...legeState(), ...(await leesJson(uit('data/state.json'), {})) };
  const gaz = bouwGazetteer(regio);
  const nuIso = nu.toISOString();
  // Werkt de AI? Eerst de sleutel proberen, zodat we niet op een weigerende sleutel gaan bouwen.
  const proef = heeftSleutel() ? await controleerSleutel({ model: config.ai?.model }) : { ok: false, melding: null };
  const ai = proef.ok;
  let aiFout = proef.melding;
  log(`TV-radar ${nuIso} | ${gaz.aantal} namen in de regiolijst | AI: ${ai ? 'aan' : aiFout ? `uit (${aiFout})` : 'uit (geen MISTRAL_API_KEY)'}`);

  // Zodra de AI werkt: alles wat zonder AI is gevonden opnieuw laten beoordelen.
  if (ai) {
    for (const [k, sig] of Object.entries(state.signalen)) if (sig.onbevestigd) delete state.signalen[k];
    let ingehaald = 0;
    for (const [id, v] of Object.entries(state.verwerkt)) {
      if (!String(v.hash).startsWith('zonder-ai:')) continue;
      delete state.verwerkt[id];
      ingehaald++;
    }
    // Deelnemerspagina's met iemand uit de regio dan ook meteen opnieuw bezoeken.
    if (ingehaald) for (const info of Object.values(state.deelnemers || {})) if (info.regio) delete info.op;
  }

  // 1. Bronnen ophalen.
  const ctx = { config, state, gaz, nu, log };
  const bronStatus = [];
  const documenten = [];
  let uitzendingen = [];
  for (const [id, mod] of Object.entries(BRONNEN)) {
    const naam = config[id]?.naam || id;
    if (!config[id]?.actief) {
      bronStatus.push({ id, naam, ok: true, uit: true, aantal: 0, melding: 'Uitgezet in config/bronnen.json' });
      continue;
    }
    try {
      const r = await mod.haalOp(ctx);
      documenten.push(...r.documenten);
      if (r.uitzendingen) uitzendingen = r.uitzendingen;
      bronStatus.push({ id, naam, ...r.status, op: nuIso });
    } catch (e) {
      log(`${id}: mislukt: ${e.message}`);
      bronStatus.push({ id, naam, ok: false, aantal: 0, melding: `Mislukt: ${e.message}`, op: nuIso });
    }
  }

  // 2. Beoordelen: alleen documenten die nieuw of veranderd zijn.
  const maxAi = config.ai?.max_aanroepen_per_run ?? 160;
  const tel = { beoordeeld: 0, nieuw: 0, moment: 0, dubbel: 0, uitgesteld: 0, aanroepen: 0 };
  for (const doc of documenten) {
    const merk = ai ? doc.hash : `zonder-ai:${doc.hash}`;
    if (state.verwerkt[doc.id]?.hash === merk) continue;
    let ruw;
    // Dezelfde gidstekst komt vaak terug (herhalingen, dagelijkse programma's): die beoordelen we één keer.
    const eerder = ai && doc.bron === 'gids' ? state.oordelen[doc.hash] : null;
    if (eerder) {
      ruw = eerder.ruw;
      eerder.op = nuIso;
    } else if (ai) {
      if (aiFout || tel.aanroepen >= maxAi) {
        tel.uitgesteld++;
        continue;
      }
      try {
        tel.aanroepen++;
        ruw = await analyseer(doc, doc.hits, { model: config.ai?.model });
        if (doc.bron === 'gids') state.oordelen[doc.hash] = { ruw, op: nuIso };
      } catch (e) {
        aiFout = e.message;
        log(`AI: ${e.message}. De rest schuift door naar de volgende ronde.`);
        tel.uitgesteld++;
        continue;
      }
    } else {
      ruw = zonderAi(doc, doc.hits);
    }
    tel.beoordeeld++;
    for (const r of ruw) {
      const s = maakSignaal(r, doc, gaz, nuIso);
      if (s) tel[voegToe(state, s)]++;
    }
    state.verwerkt[doc.id] = { hash: merk, op: nuIso };
  }
  log(`beoordeeld: ${tel.beoordeeld} teksten, ${tel.nieuw} nieuwe signalen, ${tel.moment} nieuwe momenten bij bestaande signalen, ${tel.uitgesteld} uitgesteld`);

  // 3. Eerstvolgende uitzending erbij zoeken.
  for (const s of Object.values(state.signalen)) {
    s.volgende = s.programma && uitzendingen.length ? volgendeUitzending(s.programma, uitzendingen, nu) : uitzendingen.length ? null : s.volgende || null;
    if (s.volgende && new Date(s.volgende.start) < new Date(nu.getTime() - 3 * 3600e3)) s.volgende = null;
    if (s.volgende && !s.zender) s.zender = s.volgende.zender;
  }

  // 4. Opruimen en wegschrijven.
  ruimOp(state, nu);
  const grens = nu.getTime() - 60 * 864e5;
  const signalen = Object.values(state.signalen)
    .filter((s) => s.volgende || new Date(s.bijgewerkt).getTime() > grens)
    .map((s) => ({ ...s, status: status(s) }))
    .sort((a, b) => b.bijgewerkt.localeCompare(a.bijgewerkt));
  const uitvoer = {
    gemaakt: nuIso,
    ai,
    aiMelding: aiFout,
    omroepen: regio.omroepen,
    controleren: regio.gemeenten.filter((g) => g.controleren).map((g) => ({ gemeente: g.gemeente, omroep: g.omroep })),
    bronnen: bronStatus,
    telling: tel,
    signalen,
  };
  await schrijfJson(uit('docs/data.json'), uitvoer);
  await schrijfJson(uit('data/state.json'), state);
  log(`klaar: ${signalen.length} signalen op de pagina`);

  if (process.env.GITHUB_STEP_SUMMARY) {
    const regels = [
      `### TV-radar ${nuIso.slice(0, 16).replace('T', ' ')} UTC`,
      `${signalen.length} signalen op de pagina, ${tel.nieuw} nieuw deze ronde. AI: ${ai ? (aiFout ? `fout (${aiFout})` : 'aan') : 'uit'}.`,
      '',
      '| Bron | Status | Melding |',
      '|---|---|---|',
      ...bronStatus.map((b) => `| ${b.naam} | ${b.uit ? 'uit' : b.ok ? 'goed' : 'mislukt'} | ${b.melding} |`),
    ];
    await appendFile(process.env.GITHUB_STEP_SUMMARY, regels.join('\n') + '\n');
  }
  return uitvoer;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  draai().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
