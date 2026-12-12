// Herkent plaatsnamen uit de regio in een tekst en koppelt ze aan gemeente en omroep.
import { norm } from './tekst.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const VOORZETSEL = /(?:^|[^\p{L}])(?:uit|in|te|bij|naar|van|vanuit|richting|rond|nabij)\s+$/iu;
// 'Dirk van Rijswijk' is een achternaam, geen woonplaats.
const ACHTERNAAM = /\p{Lu}[\p{Ll}]+ [Vv]an (?:de |der |den )?$/u;

export function bouwGazetteer(regio) {
  const ingangen = new Map(); // naam -> ingang
  const zet = (naam, gemeente, omroep, soort) => {
    if (!ingangen.has(naam)) ingangen.set(naam, { naam, gemeente, omroep, soort });
  };
  for (const g of regio.gemeenten) {
    zet(g.gemeente, g.gemeente, g.omroep, 'plaats');
    for (const p of g.plaatsen || []) zet(p, g.gemeente, g.omroep, 'plaats');
    for (const p of g.strikt || []) zet(p, g.gemeente, g.omroep, 'strikt');
    for (const p of g.inwoners || []) zet(p, g.gemeente, g.omroep, 'inwoner');
  }
  for (const s of regio.streken_en_plekken || []) zet(s.naam, s.gemeente, s.omroep, 'plek');

  // Langste namen eerst, zodat 'Krimpen aan den IJssel' wint van een korter stuk.
  const namen = [...ingangen.keys()].sort((a, b) => b.length - a.length);
  const patroon = new RegExp(`(?<![\\p{L}\\p{N}])(?:${namen.map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  const negeer = (regio.negeer_patronen || []).length
    ? new RegExp((regio.negeer_patronen || []).map(esc).join('|'), 'g')
    : null;

  const opNorm = new Map();
  for (const i of ingangen.values()) if (!opNorm.has(norm(i.naam))) opNorm.set(norm(i.naam), i);
  const gemeenteOmroep = new Map(regio.gemeenten.map((g) => [norm(g.gemeente), g]));

  /** Alle treffers in een tekst, met positie. */
  function zoek(tekst) {
    let t = String(tekst || '').replace(/[‘’ʼ`´]/g, "'");
    // Vaste combinaties die niets over de regio zeggen wegstrepen (zelfde lengte, posities blijven kloppen).
    if (negeer) t = t.replace(negeer, (m) => ' '.repeat(m.length));
    const hits = [];
    for (const m of t.matchAll(patroon)) {
      const ingang = ingangen.get(m[0]);
      if (!ingang) continue;
      const ervoor = t.slice(Math.max(0, m.index - 30), m.index);
      if (ingang.soort === 'strikt' && !VOORZETSEL.test(ervoor.slice(-14))) continue;
      if (ingang.soort !== 'inwoner' && ACHTERNAAM.test(ervoor)) continue;
      hits.push({ ...ingang, index: m.index });
    }
    return hits;
  }

  /** Zoek een losse naam op (bijvoorbeeld wat de AI teruggeeft). */
  function opzoek(naam) {
    const n = norm(naam);
    if (!n) return null;
    if (opNorm.has(n)) return opNorm.get(n);
    const g = gemeenteOmroep.get(n);
    if (g) return { naam: g.gemeente, gemeente: g.gemeente, omroep: g.omroep, soort: 'plaats' };
    return null;
  }

  return { zoek, opzoek, aantal: ingangen.size };
}

/** Unieke gemeenten in een lijst treffers, voor de opdracht aan de AI. */
export function uniekePlaatsen(hits) {
  const gezien = new Map();
  for (const h of hits) if (!gezien.has(h.naam)) gezien.set(h.naam, h);
  return [...gezien.values()];
}
