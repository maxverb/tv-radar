import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bouwGazetteer } from '../src/lib/gazetteer.js';
import { vttNaarCues, htmlNaarTekst, fragmenten } from '../src/lib/tekst.js';
import { legeState, maakSignaal, voegToe, status } from '../src/lib/store.js';
import { vanNl, nlDag, plusDagen } from '../src/lib/tijd.js';
import { leesGidsPagina, leesNpoGids } from '../src/bronnen/gids.js';
import { leesDeelnemersPagina, vindPaginas } from '../src/bronnen/deelnemers.js';
import { leesFeed, leesLinks } from '../src/bronnen/nieuws.js';
import { passages } from '../src/bronnen/ondertitels.js';
import { volgendeUitzending } from '../src/index.js';

const lees = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const regio = JSON.parse(lees('../config/regio.json'));
const gaz = bouwGazetteer(regio);
const namen = (t) => gaz.zoek(t).map((h) => h.naam);

test('regio: elke gemeente hoort bij west of rijnmond en geen naam staat dubbel', () => {
  const gezien = new Map();
  for (const g of regio.gemeenten) {
    assert.ok(['west', 'rijnmond'].includes(g.omroep), g.gemeente);
    for (const n of [...(g.plaatsen || []), ...(g.strikt || []), ...(g.inwoners || [])]) {
      assert.ok(!gezien.has(n) || gezien.get(n) === g.gemeente, `${n} staat bij ${gezien.get(n)} en ${g.gemeente}`);
      gezien.set(n, g.gemeente);
    }
  }
  assert.equal(regio.gemeenten.length, 50);
});

test('plaatsen: gewone treffers en de juiste omroep', () => {
  const h = gaz.zoek('Sanne woont in Zoetermeer, Rachid komt uit Schiedam.');
  assert.deepEqual(h.map((x) => [x.naam, x.omroep]), [['Zoetermeer', 'west'], ['Schiedam', 'rijnmond']]);
  assert.equal(gaz.zoek('De Rotterdamse Kim won.')[0].gemeente, 'Rotterdam');
  assert.equal(gaz.zoek('Opgegroeid in Krimpen aan den IJssel.')[0].gemeente, 'Krimpen aan den IJssel');
  assert.equal(gaz.zoek('Zij komt uit Krimpen aan de Lek.')[0].omroep, 'west');
  assert.equal(gaz.zoek('Een bakker uit ’s-Gravenzande.')[0].gemeente, 'Westland');
  assert.equal(gaz.zoek('Opname in de Keukenhof.')[0].gemeente, 'Lisse');
});

test('plaatsen: ruis wordt overgeslagen', () => {
  assert.deepEqual(namen('ADO Den Haag verloor weer.'), []);
  assert.deepEqual(namen('De Haagse politiek is verdeeld, zegt politiek Den Haag.'), []);
  assert.deepEqual(namen('Dirk van Rijswijk komt uit Zwolle.'), []);
  assert.deepEqual(namen('Het monster van Loch Ness. Een Monster energydrink.'), []);
  assert.deepEqual(namen('Hij woont in Monster.'), ['Monster']);
  assert.deepEqual(namen('Delfts blauw en Goudse kaas.'), []);
  assert.deepEqual(namen('Naar Valkenburg voor de kerstmarkt.'), []);
  assert.deepEqual(namen('dat kan leiden tot problemen'), []);
  assert.deepEqual(namen('Zij is Katwijkse van geboorte.'), ['Katwijkse']);
});

test('opzoeken van wat de AI teruggeeft', () => {
  assert.equal(gaz.opzoek('zoetermeer').omroep, 'west');
  assert.equal(gaz.opzoek('Hoeksche Waard').omroep, 'rijnmond');
  assert.equal(gaz.opzoek('Zwolle'), null);
});

test('tijd: Nederlandse kloktijd naar UTC, winter en zomer', () => {
  assert.equal(vanNl(2026, 12, 12, 20, 30).toISOString(), '2026-12-12T19:30:00.000Z');
  assert.equal(vanNl(2026, 7, 1, 20, 30).toISOString(), '2026-07-01T18:30:00.000Z');
  assert.equal(nlDag(new Date('2026-12-12T23:30:00Z')), '2026-12-13');
  assert.equal(plusDagen('2026-12-31', 1), '2027-01-01');
});

test('tv-gids: echte opgeslagen pagina van TVgids.nl', () => {
  const lijst = leesGidsPagina(lees('fixtures/tvgids-npo1.html'), '2025-01-19', { id: 'npo1', naam: 'NPO 1' });
  assert.equal(lijst.length, 62);
  assert.equal(lijst[0].titel, 'Op1');
  assert.equal(lijst[0].start, '2025-01-18T22:57:00.000Z');
  assert.equal(lijst[0].rubriek, 'informatief');
  assert.equal(lijst[1].rubriek, 'nieuws-actualiteiten');
  assert.equal(lijst[61].titel, 'NOS Journaal');
  assert.equal(lijst[61].start, '2025-01-20T01:18:00.000Z');
  assert.ok(lijst[0].beschrijving.startsWith('Talkshow'));
});

test('deelnemerspagina: alleen het lopende seizoen, programma en zender herkend', () => {
  const { document } = leesDeelnemersPagina(lees('fixtures/deelnemers.html'), 'https://www.ziggo.nl/entertainment/series/heel-holland-bakt/deelnemers', gaz);
  assert.equal(document.meta.programma, 'Heel Holland Bakt');
  assert.equal(document.meta.zender, 'NPO 1');
  const gevonden = [...new Set(document.hits.map((h) => h.naam))];
  assert.deepEqual(gevonden, ['Zoetermeer', 'HagaZiekenhuis', 'Schiedam']);
  assert.ok(!document.tekst.includes('Winnaar 2024'), 'archief hoort er niet in');
  assert.ok(document.fragmentTekst.includes('afvaller aflevering 5'));
});

test('overzicht: programmapagina\'s en vermoedelijke deelnemerspagina\'s', () => {
  const urls = vindPaginas(lees('fixtures/overzicht.html'), 'https://www.ziggo.nl/entertainment/series');
  assert.ok(urls.includes('https://www.ziggo.nl/entertainment/series/heel-holland-bakt/deelnemers'));
  assert.ok(urls.includes('https://www.ziggo.nl/entertainment/series/heel-holland-bakt/heel-holland-bakt-2026'));
  assert.ok(urls.includes('https://www.ziggo.nl/entertainment/series/bunt/deelnemers'));
  assert.ok(!urls.some((u) => u.includes('/films/')));
});

test('nieuws: feed en links', () => {
  const items = leesFeed(lees('fixtures/feed.xml'));
  assert.equal(items.length, 2);
  assert.equal(items[0].url, 'https://www.mediacourant.nl/2026/12/rotterdamse-kim-wint-miljoenenjacht/');
  assert.equal(items[0].datum, '2026-12-12T07:30:00.000Z');
  const links = leesLinks('<a href="/nieuws/reality/dit-is-een-lang-artikel-over-tv">x</a><a href="/nieuws/winnen/actie-van-de-dag-vandaag">y</a>', 'https://www.tvgids.nl/nieuws/', '^https://www\\.tvgids\\.nl/nieuws/(amusement|reality)/[a-z0-9-]{12,}$');
  assert.deepEqual(links.map((l) => l.url), ['https://www.tvgids.nl/nieuws/reality/dit-is-een-lang-artikel-over-tv']);
});

test('ondertitels: passage rond de plaatsnaam met tijdcode, zonder de rest', () => {
  const cues = vttNaarCues(lees('fixtures/ondertitel.vtt'));
  assert.equal(cues.length, 6);
  assert.equal(cues[1].tekst, 'Onze volgende kandidaat is Marleen.');
  const p = passages(cues, gaz, { rondom: 1 });
  assert.deepEqual(p.hits.map((h) => h.naam), ['Gouda', 'Den Haag']);
  assert.equal(p.eerste, '12:34');
  assert.ok(p.fragmentTekst.startsWith('[12:30] Onze volgende kandidaat is Marleen. Ze komt helemaal uit Gouda.'));
  assert.ok(!p.fragmentTekst.includes('Welkom bij'));
});

test('signalen: een kandidaat wordt gevolgd, dubbele meldingen vallen weg', () => {
  const state = legeState();
  const doc = (bron, url, extra = {}) => ({ bron, bronNaam: bron, url, titel: 'Heel Holland Bakt', meta: { programma: 'Heel Holland Bakt', zender: 'NPO 1', ...extra } });
  const ruw = (o) => ({ plaats: 'Zoetermeer', persoon: 'Sanne', rol: 'kandidaat', gebeurtenis: 'doet_mee', samenvatting: 'Sanne uit Zoetermeer doet mee.', citaat: 'woont in Zoetermeer', zekerheid: 5, ...o });
  assert.equal(voegToe(state, maakSignaal(ruw(), doc('deelnemers', 'https://a'), gaz, '2026-11-01T06:00:00Z')), 'nieuw');
  // Zelfde nieuws via een andere site, nu met achternaam.
  assert.equal(voegToe(state, maakSignaal(ruw({ persoon: 'Sanne de Bruin' }), doc('nieuws', 'https://b'), gaz, '2026-11-01T11:00:00Z')), 'dubbel');
  assert.equal(voegToe(state, maakSignaal(ruw({ gebeurtenis: 'afgevallen', samenvatting: 'Sanne ligt eruit.' }), doc('ondertitels', 'https://c', { start: '2026-12-06T19:30:00.000Z' }), gaz, '2026-12-07T05:17:00Z')), 'moment');
  const s = Object.values(state.signalen);
  assert.equal(s.length, 1);
  assert.equal(s[0].persoon, 'Sanne de Bruin');
  assert.equal(s[0].omroep, 'west');
  assert.equal(s[0].momenten.length, 2);
  assert.equal(status(s[0]), 'afgevallen');
  // Een plaats buiten de regio of een gok levert niets op.
  assert.equal(maakSignaal(ruw({ plaats: 'Zwolle' }), doc('nieuws', 'https://d'), gaz, 'x'), null);
  assert.equal(maakSignaal(ruw({ zekerheid: 1 }), doc('nieuws', 'https://d'), gaz, 'x'), null);
});

test('eerstvolgende uitzending: exacte titel eerst, liever de avond dan de nachtherhaling', () => {
  const nu = new Date('2026-12-12T10:00:00Z');
  const gids = [
    { titel: 'Heel Holland Bakt', zender: 'NPO 1', start: '2026-12-13T01:10:00.000Z', herhaling: true },
    { titel: 'Heel Holland Bakt', zender: 'NPO 1', start: '2026-12-13T19:30:00.000Z', herhaling: false },
    { titel: 'Heel Holland Bakt Kids', zender: 'NPO 3', start: '2026-12-12T17:00:00.000Z', herhaling: false },
  ];
  assert.equal(volgendeUitzending('Heel Holland Bakt', gids, nu).start, '2026-12-13T19:30:00.000Z');
  assert.equal(volgendeUitzending('Heel Holland', gids, nu).start, '2026-12-12T17:00:00.000Z');
  assert.equal(volgendeUitzending('Wie is de Mol?', gids, nu), null);
});

test('tekst: pagina naar leesbare regels en fragmenten rond treffers', () => {
  const { h1, tekst } = htmlNaarTekst('<html><body><nav>menu</nav><main><h1>Titel</h1><p>' + 'x '.repeat(150) + '</p><p>Zij woont in Leiden.</p></main></body></html>');
  assert.equal(h1, 'Titel');
  assert.ok(!tekst.includes('menu'));
  const f = fragmenten(tekst, gaz.zoek(tekst), { venster: 30 });
  assert.ok(f.includes('Zij woont in Leiden.'));
  assert.ok(f.length < 120);
});

test('NPO-gids: beschrijving met plaatsnaam wordt een gidsregel, nieuws en verleden niet', () => {
  const nu = new Date('2026-12-13T09:00:00Z');
  const om = (iso) => Math.floor(new Date(iso).getTime() / 1000);
  const items = [
    { mainTitle: 'MAX Maakt Mogelijk', synopsis: 'De 99-jarige Geertje uit Rijswijk heeft lang als sopraan gezongen.', programStart: om('2026-12-14T10:30:00Z') },
    { mainTitle: 'NOS Journaal', synopsis: 'Nieuws uit Rotterdam.', programStart: om('2026-12-14T19:00:00Z') },
    { mainTitle: 'Oud programma', synopsis: 'Opgenomen in Leiden.', programStart: om('2026-12-12T19:00:00Z') },
    { mainTitle: 'Zonder plaats', synopsis: 'Niets bijzonders.', programStart: om('2026-12-14T20:00:00Z') },
  ];
  const docs = leesNpoGids(items, 'NPO 2', gaz, ['nos journaal'], nu);
  assert.equal(docs.length, 1);
  assert.equal(docs[0].meta.programma, 'MAX Maakt Mogelijk');
  assert.equal(docs[0].meta.start, '2026-12-14T10:30:00.000Z');
  assert.equal(docs[0].hits[0].gemeente, 'Rijswijk');
});

test('ondertitels: tekens als &amp; worden gewoon leesbaar', () => {
  const cues = vttNaarCues('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nSing &amp; Dance in Rotterdam\n');
  assert.equal(cues[0].tekst, 'Sing & Dance in Rotterdam');
});

test('deelnemerspagina: oude seizoenen onder een jaartal-kop tellen niet mee', () => {
  const html = '<html><body><main><h1>Het Perfecte Plaatje Deelnemers</h1><p>' + 'Dit seizoen op RTL 4. '.repeat(30) + '</p><p>Giel komt uit Haarlem.</p><h2>Deelnemers Het Perfecte Plaatje seizoen 4 - 2019</h2><p>Jan uit Rotterdam won.</p></main></body></html>';
  const { document } = leesDeelnemersPagina(html, 'https://x/deelnemers', gaz, 2026);
  assert.equal(document, null);
});
