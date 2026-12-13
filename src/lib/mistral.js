// Laat Mistral bepalen of een passage echt een tv-moment voor onze regio is, en wat er gebeurt.
import { uniekePlaatsen } from './gazetteer.js';
import { knip } from './tekst.js';

const wacht = (ms) => new Promise((r) => setTimeout(r, process.env.RADAR_ZONDER_PAUZE ? 0 : ms));
let laatsteAanroep = 0;

export const ROLLEN = ['kandidaat', 'gast', 'presentator', 'locatie', 'onderwerp'];
export const GEBEURTENISSEN = ['doet_mee', 'door', 'afgevallen', 'finale', 'gewonnen', 'te_gast', 'opname', 'genoemd'];

const SYSTEEM = `Je helpt de redacties van twee regionale omroepen in Zuid-Holland (Omroep West en Rijnmond).
Zij willen weten wanneer iemand uit hun regio, of een plek in hun regio, op de landelijke televisie is (NPO, RTL, SBS/Talpa).
Voorbeelden van wat zij zoeken: een kandidaat in een spelshow of realityprogramma die uit de regio komt, iemand uit de regio die afvalt, de finale haalt of wint, een programma dat in de regio is opgenomen, een gewone inwoner die te gast is.

Je krijgt een tekst en een lijst plaatsnamen uit de regio die in die tekst staan. Geef per echt tv-moment één signaal.

Regels:
- Gebruik alleen plaatsnamen uit de meegegeven lijst, precies zo gespeld.
- Geen signaal als de plaats alleen beeldspraak is ("Den Haag" voor de landelijke politiek of de regering), een voetbalclub, een bedrijf, een universiteit, een achternaam, of een plaats met dezelfde naam elders (Rijswijk in Gelderland, Zwijndrecht in België, Valkenburg in Limburg).
- Geen signaal voor gewoon nieuws, misdaad- of sportverslaggeving, of als de plaats terloops valt zonder dat er iemand vandaan komt of er iets is opgenomen.
- Bekende Nederlanders tellen mee als de tekst zelf zegt dat ze uit de plaats komen of er wonen.
- Verzin niets. Staat er geen naam, laat "persoon" dan null.
- Bij een deelnemerslijst: geef elke deelnemer uit de regio apart, met de status die erbij staat (afvaller, winnaar, nog in de race).

Antwoord uitsluitend met JSON in deze vorm:
{"signalen":[{"plaats":"...","persoon":"volledige naam of null","rol":"kandidaat|gast|presentator|locatie|onderwerp","gebeurtenis":"doet_mee|door|afgevallen|finale|gewonnen|te_gast|opname|genoemd","programma":"titel van het tv-programma of null","zender":"zender of null","uitzenddatum":"JJJJ-MM-DD of null","samenvatting":"één zin van hooguit 25 woorden, bruikbaar voor een redacteur","citaat":"hooguit 18 woorden letterlijk uit de tekst","zekerheid":1}]}
zekerheid: 5 = de tekst zegt het letterlijk, 4 = vrijwel zeker, 3 = waarschijnlijk, 2 = twijfelachtig, 1 = gok.
Is er niets bruikbaars, antwoord dan {"signalen":[]}.`;

function opdracht(doc, hits) {
  const plaatsen = uniekePlaatsen(hits)
    .map((h) => (h.naam === h.gemeente ? h.naam : `${h.naam} (gemeente ${h.gemeente})`))
    .join('; ');
  const m = doc.meta || {};
  return [
    `BRON: ${doc.bronNaam || doc.bron}`,
    `PROGRAMMA: ${m.programma || 'onbekend'} | ZENDER: ${m.zender || 'onbekend'} | UITZENDING: ${m.start || 'onbekend'}`,
    `TITEL: ${doc.titel || ''}`,
    `PLAATSNAMEN UIT ONZE REGIO IN DEZE TEKST: ${plaatsen}`,
    'TEKST:',
    doc.fragmentTekst || doc.tekst,
  ].join('\n');
}

export function heeftSleutel() {
  return Boolean(process.env.MISTRAL_API_KEY);
}

function hardeFout(status) {
  if (status === 402) return 'Mistral vraagt eerst om een betaalmethode of tegoed in het account (HTTP 402)';
  return `Mistral weigert de sleutel (HTTP ${status})`;
}

/**
 * Probeer de sleutel met één piepklein verzoek, voordat we er werk op bouwen.
 * Geeft { ok: true } of { ok: false, melding }.
 */
export async function controleerSleutel({ model = 'mistral-small-latest' } = {}) {
  const sleutel = process.env.MISTRAL_API_KEY;
  if (!sleutel) return { ok: false, melding: null };
  try {
    const r = await fetch('https://api.mistral.ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${sleutel}` },
      body: JSON.stringify({ model: process.env.MISTRAL_MODEL || model, max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }),
      signal: AbortSignal.timeout(30000),
    });
    laatsteAanroep = Date.now();
    if ([401, 402, 403].includes(r.status)) return { ok: false, melding: hardeFout(r.status) };
    // Andere storingen (te druk, tijdelijk plat) vangen we per tekst op: dan schuift het werk door.
    return { ok: true };
  } catch {
    return { ok: true };
  }
}

/** Geeft een lijst ruwe signalen terug, of gooit een fout als de dienst niet bereikbaar is. */
export async function analyseer(doc, hits, { model = 'mistral-small-latest' } = {}) {
  const sleutel = process.env.MISTRAL_API_KEY;
  if (!sleutel) throw new Error('Geen MISTRAL_API_KEY');
  const body = {
    model: process.env.MISTRAL_MODEL || model,
    temperature: 0,
    max_tokens: 1400,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: SYSTEEM },
      { role: 'user', content: opdracht(doc, hits) },
    ],
  };
  let fout;
  for (let poging = 1; poging <= 4; poging++) {
    const sinds = Date.now() - laatsteAanroep;
    if (sinds < 1300) await wacht(1300 - sinds);
    laatsteAanroep = Date.now();
    try {
      const r = await fetch('https://api.mistral.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${sleutel}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
      if ([401, 402, 403].includes(r.status)) {
        const e = new Error(hardeFout(r.status));
        e.fataal = true;
        throw e;
      }
      if (!r.ok) throw new Error(`Mistral HTTP ${r.status}`);
      const data = await r.json();
      const inhoud = data?.choices?.[0]?.message?.content || '{}';
      const json = JSON.parse(typeof inhoud === 'string' ? inhoud : JSON.stringify(inhoud));
      return Array.isArray(json.signalen) ? json.signalen : [];
    } catch (e) {
      if (e.fataal) throw e;
      fout = e;
      await wacht(4000 * poging);
    }
  }
  throw fout;
}

/** Zonder AI: toon de treffer als onbevestigd signaal, zodat de radar toch iets laat zien. */
export function zonderAi(doc, hits) {
  const tekst = doc.fragmentTekst || doc.tekst || '';
  return uniekePlaatsen(hits)
    .filter((h, i, lijst) => lijst.findIndex((x) => x.gemeente === h.gemeente) === i)
    .map((h) => {
      const i = Math.max(0, tekst.indexOf(h.naam));
      return {
        plaats: h.naam,
        persoon: null,
        rol: 'onderwerp',
        gebeurtenis: 'genoemd',
        programma: doc.meta?.programma || null,
        zender: doc.meta?.zender || null,
        uitzenddatum: null,
        samenvatting: knip(tekst.slice(Math.max(0, i - 90), i + 130), 200),
        citaat: '',
        zekerheid: 1,
        onbevestigd: true,
      };
    });
}
