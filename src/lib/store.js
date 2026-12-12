// Bewaart wat al verwerkt is en voegt nieuwe momenten toe aan bestaande signalen,
// zodat een kandidaat het hele seizoen gevolgd wordt.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { norm, knip } from './tekst.js';
import { ROLLEN, GEBEURTENISSEN } from './mistral.js';

export async function leesJson(pad, standaard) {
  try {
    return JSON.parse(await readFile(pad, 'utf8'));
  } catch {
    return standaard;
  }
}

export async function schrijfJson(pad, data) {
  await mkdir(dirname(pad), { recursive: true });
  await writeFile(pad, JSON.stringify(data, null, 1) + '\n', 'utf8');
}

export function legeState() {
  return { versie: 1, verwerkt: {}, oordelen: {}, signalen: {}, deelnemers: {}, laatsteZoektocht: null };
}

const ERNST = { genoemd: 0, opname: 1, te_gast: 1, doet_mee: 1, door: 2, afgevallen: 3, finale: 3, gewonnen: 4 };

function zelfdePersoon(a, b) {
  if (!a || !b) return false;
  const x = norm(a).split(' ');
  const y = norm(b).split(' ');
  if (x.join(' ') === y.join(' ')) return true;
  // 'Lisa' en 'Lisa de Vries' zijn dezelfde kandidaat als de rest gelijk is.
  return x[0] === y[0] && (x.length === 1 || y.length === 1);
}

/**
 * Maak van een ruw AI-antwoord een net signaal, of null als het niet bruikbaar is.
 */
export function maakSignaal(ruw, doc, gaz, nuIso) {
  const plek = gaz.opzoek(ruw?.plaats);
  if (!plek) return null;
  const zekerheid = Math.max(1, Math.min(5, Math.round(Number(ruw.zekerheid) || 1)));
  if (zekerheid < 2 && !ruw.onbevestigd) return null;
  const m = doc.meta || {};
  const programma = knip(m.programma || ruw.programma || '', 80) || null;
  const persoon = ruw.persoon && !/^(null|onbekend|geen)$/i.test(String(ruw.persoon).trim()) ? knip(ruw.persoon, 60) : null;
  const dag = /^\d{4}-\d{2}-\d{2}$/.test(ruw.uitzenddatum || '') ? ruw.uitzenddatum : null;
  return {
    omroep: plek.omroep,
    gemeente: plek.gemeente,
    plaats: plek.naam,
    persoon,
    programma,
    zender: m.zender || (ruw.zender && ruw.zender !== 'null' ? knip(ruw.zender, 30) : null),
    rol: ROLLEN.includes(ruw.rol) ? ruw.rol : 'onderwerp',
    zekerheid,
    onbevestigd: Boolean(ruw.onbevestigd),
    moment: {
      gezien: nuIso,
      gebeurtenis: GEBEURTENISSEN.includes(ruw.gebeurtenis) ? ruw.gebeurtenis : 'genoemd',
      samenvatting: knip(ruw.samenvatting, 240),
      citaat: knip(ruw.citaat, 160),
      bron: doc.bronNaam || doc.bron,
      soort: doc.bron,
      url: doc.url,
      titel: knip(doc.titel, 140),
      uitzending: m.start || (dag ? `${dag}T00:00:00` : null),
      heeftTijd: Boolean(m.start),
      tijdcode: doc.tijdcode || null,
    },
  };
}

/** Voeg een signaal toe aan de verzameling. Geeft 'nieuw', 'moment' of 'dubbel' terug. */
export function voegToe(state, s) {
  const progNorm = norm(s.programma || s.moment.titel);
  let bestaand = null;
  for (const b of Object.values(state.signalen)) {
    if (b.omroep !== s.omroep || norm(b.programma || b.momenten[0]?.titel) !== progNorm) continue;
    if (s.persoon && b.persoon ? zelfdePersoon(s.persoon, b.persoon) : !s.persoon && !b.persoon && b.gemeente === s.gemeente) {
      bestaand = b;
      break;
    }
  }
  if (!bestaand) {
    const sleutel = [s.omroep, norm(s.persoon || s.gemeente), progNorm].join('|');
    state.signalen[sleutel] = {
      sleutel,
      omroep: s.omroep,
      gemeente: s.gemeente,
      plaats: s.plaats,
      persoon: s.persoon,
      programma: s.programma,
      zender: s.zender,
      rol: s.rol,
      zekerheid: s.zekerheid,
      onbevestigd: s.onbevestigd,
      eerstGezien: s.moment.gezien,
      bijgewerkt: s.moment.gezien,
      momenten: [s.moment],
    };
    return 'nieuw';
  }
  // Wanneer is iets geen nieuw moment?
  // - een kandidaat doet maar één keer mee, valt één keer af, wint één keer;
  // - dezelfde uitzenddag met dezelfde gebeurtenis;
  // - dezelfde pagina zonder nieuwe uitzenddatum.
  const eenmalig = ['doet_mee', 'afgevallen', 'finale', 'gewonnen'];
  const dag = (x) => (x ? x.slice(0, 10) : null);
  const n = s.moment;
  const dubbel = bestaand.momenten.some((m) => {
    if (m.gebeurtenis !== n.gebeurtenis) return false;
    if (s.persoon && eenmalig.includes(n.gebeurtenis)) return true;
    if (dag(m.uitzending) && dag(n.uitzending)) return dag(m.uitzending) === dag(n.uitzending);
    if (m.url === n.url) return true;
    return !m.uitzending && !n.uitzending && m.soort === n.soort;
  });
  if (s.persoon && (!bestaand.persoon || s.persoon.length > bestaand.persoon.length)) bestaand.persoon = s.persoon;
  if (!bestaand.zender && s.zender) bestaand.zender = s.zender;
  if (s.zekerheid > bestaand.zekerheid) bestaand.zekerheid = s.zekerheid;
  if (!s.onbevestigd) bestaand.onbevestigd = false;
  if (dubbel) return 'dubbel';
  bestaand.momenten.push(s.moment);
  bestaand.bijgewerkt = s.moment.gezien;
  return 'moment';
}

/** Hoogste status van een signaal (bijvoorbeeld 'afgevallen' boven 'doet_mee'). */
export function status(signaal) {
  let beste = signaal.momenten[0];
  for (const m of signaal.momenten) if ((ERNST[m.gebeurtenis] ?? 0) >= (ERNST[beste.gebeurtenis] ?? 0)) beste = m;
  return beste.gebeurtenis;
}

/** Gooi oude boekhouding weg, zodat het bestand klein blijft. */
export function ruimOp(state, nu, { dagenVerwerkt = 45, dagenSignaal = 120 } = {}) {
  const grensV = nu.getTime() - dagenVerwerkt * 864e5;
  for (const [id, v] of Object.entries(state.verwerkt)) if (new Date(v.op).getTime() < grensV) delete state.verwerkt[id];
  for (const [id, v] of Object.entries(state.oordelen || {})) if (new Date(v.op).getTime() < grensV) delete state.oordelen[id];
  const grensS = nu.getTime() - dagenSignaal * 864e5;
  for (const [k, s] of Object.entries(state.signalen)) if (new Date(s.bijgewerkt).getTime() < grensS) delete state.signalen[k];
}
