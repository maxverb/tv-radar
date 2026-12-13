// Draait de hele radar één keer met nagemaakte websites en een nagemaakte AI.
// Zo weten we dat de onderdelen op elkaar aansluiten, zonder iets van internet te halen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draai } from '../src/index.js';
import { vanNl } from '../src/lib/tijd.js';

const lees = (p) => readFileSync(fileURLToPath(new URL(`fixtures/${p}`, import.meta.url)), 'utf8');
const NU = new Date('2026-12-12T09:00:00Z');
process.env.RADAR_ZONDER_PAUZE = '1';

const gidsPagina = (programmas) =>
  `<div class="guide__guide">${programmas
    .map(
      (p) => `<a href="${p.pad}" class="no-link program program--guide"><div class="program__starttime"> ${p.tijd} <h3 class="program__title">${p.titel}</h3></div>
      <p class="program__text">${p.tekst}</p></a>`,
    )
    .join('')}</div>`;

const artikel = (kop, tekst) => `<html><body><article><h1>${kop}</h1><p>${tekst}</p><p>${'Meer tv-nieuws lees je hier. '.repeat(12)}</p></article></body></html>`;

function nepAi(vraag) {
  if (vraag.includes('Sanne de Bruin'))
    return [
      { plaats: 'Zoetermeer', persoon: 'Sanne de Bruin', rol: 'kandidaat', gebeurtenis: 'afgevallen', programma: 'Heel Holland Bakt', samenvatting: 'Sanne de Bruin uit Zoetermeer viel af in aflevering 5.', citaat: 'afvaller aflevering 5', zekerheid: 5 },
      { plaats: 'Schiedam', persoon: 'Rachid El Amrani', rol: 'kandidaat', gebeurtenis: 'doet_mee', programma: 'Heel Holland Bakt', samenvatting: 'Rachid El Amrani uit Schiedam zit nog in de race.', citaat: 'komt uit Schiedam', zekerheid: 5 },
    ];
  if (vraag.includes('Miljoenenjacht'))
    return [{ plaats: 'Rotterdam', persoon: 'Kim', rol: 'kandidaat', gebeurtenis: 'gewonnen', programma: 'Miljoenenjacht', zender: 'SBS6', uitzenddatum: '2026-12-11', samenvatting: 'Kim uit Rotterdam won 250.000 euro in Miljoenenjacht.', citaat: 'De verpleegkundige uit Rotterdam', zekerheid: 5 }];
  if (vraag.includes('Marleen'))
    return [{ plaats: 'Gouda', persoon: 'Marleen', rol: 'kandidaat', gebeurtenis: 'doet_mee', samenvatting: 'Marleen uit Gouda speelde mee voor haar dochter.', citaat: 'Ze komt helemaal uit Gouda.', zekerheid: 4 }];
  if (vraag.includes('Denkend aan Holland'))
    return [
      { plaats: 'Leiden', persoon: null, rol: 'locatie', gebeurtenis: 'opname', samenvatting: 'André en Janny varen door Leiden.', citaat: 'varen van Leiden naar Delft', zekerheid: 5 },
      { plaats: 'Delft', persoon: null, rol: 'locatie', gebeurtenis: 'opname', samenvatting: 'De tocht eindigt in Delft.', citaat: 'varen van Leiden naar Delft', zekerheid: 5 },
      { plaats: 'Zwolle', persoon: null, rol: 'locatie', gebeurtenis: 'opname', samenvatting: 'Hoort niet bij onze regio.', zekerheid: 5 },
    ];
  return [];
}

function nepInternet(teller) {
  const gisterenAvond = Math.floor(vanNl(2026, 12, 11, 19, 30).getTime() / 1000);
  return async (url, opties = {}) => {
    url = String(url);
    const ok = (inhoud, type = 'text/html') => new Response(typeof inhoud === 'string' ? inhoud : JSON.stringify(inhoud), { status: 200, headers: { 'content-type': type } });
    const weg = () => new Response('niet gevonden', { status: 404 });
    if (url.startsWith('https://api.mistral.ai/')) {
      if (teller.betaalmuur) return new Response('{}', { status: 402 });
      if (JSON.parse(opties.body).max_tokens === 1) return ok({ choices: [{ message: { content: 'ok' } }] }, 'application/json');
      teller.ai++;
      const vraag = JSON.parse(opties.body).messages[1].content;
      return ok({ choices: [{ message: { content: JSON.stringify({ signalen: nepAi(vraag) }) } }] }, 'application/json');
    }
    if (url.includes('tvgids.nl/gids/')) {
      if (!url.endsWith('/npo1')) return ok(gidsPagina([]));
      return ok(
        gidsPagina([
          { pad: '/film/nachtfilm', tijd: '23:50', titel: 'Nachtfilm', tekst: 'Loopt door vanaf de vorige avond.' },
          { pad: '/nieuws-actualiteiten/nos-journaal', tijd: '20:00', titel: 'NOS Journaal', tekst: 'Met nieuws uit Den Haag en Rotterdam.' },
          { pad: '/amusement/heel-holland-bakt', tijd: '20:30', titel: 'Heel Holland Bakt', tekst: 'De overgebleven bakkers maken een spektakelstuk.' },
          { pad: '/informatief/denkend-aan-holland', tijd: '21:35', titel: 'Denkend aan Holland', tekst: 'André van Duin en Janny van der Heijden varen van Leiden naar Delft.' },
        ]),
      );
    }
    if (url === 'https://www.ziggo.nl/entertainment/series') return ok(lees('overzicht.html'));
    if (url === 'https://www.ziggo.nl/entertainment/series/heel-holland-bakt/deelnemers') return ok(lees('deelnemers.html'));
    if (url.startsWith('https://www.ziggo.nl/')) return weg();
    if (url === 'https://www.mediacourant.nl/feed/') return ok(lees('feed.xml'), 'application/rss+xml');
    if (url.includes('rotterdamse-kim')) return ok(artikel('Rotterdamse Kim wint Miljoenenjacht', 'Kim (29) heeft vrijdagavond 250.000 euro gewonnen in Miljoenenjacht op SBS6. De verpleegkundige uit Rotterdam bleef tot het laatste moment rustig.'));
    if (url.includes('talkshow-tafelgast')) return ok(artikel('Talkshow krijgt nieuwe tafelgast', 'Een talkshow krijgt een nieuwe vaste gast aan tafel.'));
    if (url.startsWith('https://www.tvgids.nl/nieuws')) return ok('<html><body><main>geen links</main></body></html>');
    if (url.endsWith('/guide-channels')) return ok([{ title: 'NPO1', guid: 'g1' }, { title: 'NPO2', guid: 'g2' }, { title: 'NPO Politiek', guid: 'g9' }], 'application/json');
    if (url.includes('/guide-channel?')) {
      if (url.includes('guid=g1') && url.includes('date=11-12-2026'))
        return ok(
          [
            { mainTitle: 'Per Seconde Wijzer', programStart: gisterenAvond, durationInSeconds: 1500, series: { slug: 'per-seconde-wijzer', title: 'Per Seconde Wijzer' }, season: { slug: 'seizoen-2026' }, program: { guid: 'p1', slug: 'aflevering-40', productId: 'POW_1' } },
            { mainTitle: 'NOS Journaal', programStart: gisterenAvond - 1800, durationInSeconds: 1500, program: { guid: 'p0', slug: 'nos', productId: 'POW_0' } },
          ],
          'application/json',
        );
      return ok([], 'application/json');
    }
    if (url === 'https://cdn.npoplayer.nl/subtitles/nl/POW_1.vtt') return ok(lees('ondertitel.vtt'), 'text/vtt');
    teller.onbekend.push(url);
    return weg();
  };
}

test('proefdraai: alle bronnen, AI, volgen van kandidaten en een tweede ronde zonder dubbel werk', async () => {
  const map = process.env.RADAR_DEMO_UIT || mkdtempSync(join(tmpdir(), 'tv-radar-'));
  mkdirSync(map, { recursive: true });
  const teller = { ai: 0, onbekend: [] };
  const echteFetch = globalThis.fetch;
  globalThis.fetch = nepInternet(teller);
  process.env.MISTRAL_API_KEY = 'nep';
  const regels = [];
  try {
    const uit = await draai({ nu: NU, log: (r) => regels.push(r), uitvoerMap: map });
    assert.deepEqual(teller.onbekend, [], 'elke opgevraagde url moet in de proef bekend zijn');
    for (const b of uit.bronnen) assert.ok(b.ok, `${b.naam}: ${b.melding}`);

    const op = (naam) => uit.signalen.find((s) => s.persoon === naam || (!s.persoon && s.plaats === naam));
    assert.equal(uit.signalen.length, 6, regels.join('\n'));
    assert.equal(teller.ai, 4, 'vier teksten naar de AI: deelnemerspagina, artikel, ondertitel, gidsregel');

    assert.equal(op('Sanne de Bruin').omroep, 'west');
    assert.equal(op('Sanne de Bruin').status, 'afgevallen');
    assert.equal(op('Rachid El Amrani').omroep, 'rijnmond');
    assert.equal(op('Rachid El Amrani').volgende.start, '2026-12-12T19:30:00.000Z');
    assert.equal(op('Rachid El Amrani').zender, 'NPO 1');
    assert.equal(op('Kim').status, 'gewonnen');
    assert.equal(op('Kim').zender, 'SBS6');
    assert.equal(op('Marleen').gemeente, 'Gouda');
    assert.equal(op('Marleen').programma, 'Per Seconde Wijzer');
    assert.equal(op('Marleen').momenten[0].tijdcode, '12:34');
    assert.equal(op('Leiden').rol, 'locatie');
    assert.equal(op('Leiden').momenten[0].uitzending, '2026-12-12T20:35:00.000Z');
    assert.ok(op('Delft'));
    assert.ok(!uit.signalen.some((s) => s.plaats === 'Zwolle'), 'plaats buiten de regio telt niet');
    assert.ok(!regels.join('\n').includes('NOS Journaal'));

    // Tweede ronde, een uur later: niets nieuws, dus geen AI-kosten en geen dubbele signalen.
    const voor = teller.ai;
    const uit2 = await draai({ nu: new Date(NU.getTime() + 3600e3), log: () => {}, uitvoerMap: map });
    assert.equal(teller.ai, voor);
    assert.equal(uit2.signalen.length, 6);
    assert.equal(uit2.telling.nieuw, 0);
  } finally {
    globalThis.fetch = echteFetch;
    delete process.env.MISTRAL_API_KEY;
  }
});

test('proefdraai zonder AI-sleutel: treffers verschijnen als niet beoordeeld', async () => {
  const map = mkdtempSync(join(tmpdir(), 'tv-radar-'));
  const teller = { ai: 0, onbekend: [] };
  const echteFetch = globalThis.fetch;
  globalThis.fetch = nepInternet(teller);
  delete process.env.MISTRAL_API_KEY;
  try {
    const uit = await draai({ nu: NU, log: () => {}, uitvoerMap: map });
    assert.equal(teller.ai, 0);
    assert.equal(uit.ai, false);
    assert.ok(uit.signalen.length >= 5);
    assert.ok(uit.signalen.every((s) => s.onbevestigd));
  } finally {
    globalThis.fetch = echteFetch;
  }
});

test('proefdraai: weigert Mistral (402), dan draait de radar zonder AI en haalt hij het later in', async () => {
  const map = mkdtempSync(join(tmpdir(), 'tv-radar-'));
  const teller = { ai: 0, onbekend: [], betaalmuur: true };
  const echteFetch = globalThis.fetch;
  globalThis.fetch = nepInternet(teller);
  process.env.MISTRAL_API_KEY = 'nep';
  try {
    const uit = await draai({ nu: NU, log: () => {}, uitvoerMap: map });
    assert.equal(uit.ai, false);
    assert.match(uit.aiMelding, /betaalmethode/);
    assert.ok(uit.signalen.length >= 5 && uit.signalen.every((s) => s.onbevestigd));

    // Betaling geregeld: de volgende ronde beoordeelt alles alsnog en de voorlopige treffers verdwijnen.
    teller.betaalmuur = false;
    const uit2 = await draai({ nu: new Date(NU.getTime() + 3600e3), log: () => {}, uitvoerMap: map });
    assert.equal(uit2.ai, true);
    assert.equal(teller.ai, 4);
    assert.equal(uit2.signalen.length, 6);
    assert.ok(uit2.signalen.every((s) => !s.onbevestigd));
  } finally {
    globalThis.fetch = echteFetch;
    delete process.env.MISTRAL_API_KEY;
  }
});
