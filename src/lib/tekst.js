import { createHash } from 'node:crypto';
import * as cheerio from 'cheerio';

/** Kleine letters, zonder accenten en leestekens. Voor het vergelijken van namen en titels. */
export function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function hash(s) {
  return createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
}

export function knip(s, n) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : s.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';
}

/** Haal leesbare tekst uit een webpagina. Geeft ook de kop (h1) terug. */
export function htmlNaarTekst(html, { selectors = ['article', 'main', 'body'] } = {}) {
  const $ = cheerio.load(html);
  $('script, style, noscript, svg, nav, footer, header, form, iframe, aside').remove();
  const h1 = $('h1').first().text().replace(/\s+/g, ' ').trim();
  let wortel = null;
  for (const sel of selectors) {
    const el = $(sel).first();
    if (el.length && el.text().trim().length > 200) {
      wortel = el;
      break;
    }
  }
  if (!wortel) wortel = $('body').length ? $('body') : $.root();
  // Zet blokken op een eigen regel, zodat namen en bio's bij elkaar blijven.
  wortel.find('p, li, h1, h2, h3, h4, h5, tr, br, div').each((_, el) => {
    $(el).append('\n');
  });
  wortel.find('td, th').each((_, el) => {
    $(el).append(' | ');
  });
  const tekst = wortel
    .text()
    .replace(/[ \t ]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  return { h1, tekst };
}

/** Lees een WebVTT-ondertitelbestand. Geeft regels met starttijd in seconden. */
export function vttNaarCues(vtt) {
  const cues = [];
  const blokken = String(vtt).replace(/\r/g, '').split(/\n{2,}/);
  for (const blok of blokken) {
    const regels = blok.split('\n');
    const i = regels.findIndex((r) => r.includes('-->'));
    if (i === -1) continue;
    const m = regels[i].match(/(?:(\d+):)?(\d{2}):(\d{2})[.,]\d+\s*-->/);
    if (!m) continue;
    const t = (+(m[1] || 0)) * 3600 + +m[2] * 60 + +m[3];
    const tekst = regels
      .slice(i + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (tekst) cues.push({ t, tekst });
  }
  return cues;
}

export function tijdcode(sec) {
  const u = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return (u ? `${u}:` : '') + `${String(m).padStart(u ? 2 : 1, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Knip stukken tekst rond de gevonden plaatsnamen, zodat de AI alleen de relevante passages leest.
 * Overlappende stukken worden samengevoegd.
 */
export function fragmenten(tekst, hits, { venster = 450, max = 6000 } = {}) {
  if (!hits.length) return '';
  const stukken = [];
  for (const h of [...hits].sort((a, b) => a.index - b.index)) {
    let van = Math.max(0, h.index - venster);
    let tot = Math.min(tekst.length, h.index + h.naam.length + venster);
    // Schuif naar een regel- of zinsgrens als die dichtbij is.
    const eindeHit = h.index + h.naam.length;
    const voor = tekst.lastIndexOf('\n', Math.min(van + 80, h.index));
    if (voor !== -1 && voor >= van - 160) van = voor + 1;
    const na = tekst.indexOf('\n', Math.max(tot - 80, eindeHit));
    if (na !== -1 && na <= tot + 160) tot = na;
    const vorige = stukken[stukken.length - 1];
    if (vorige && van <= vorige.tot + 40) vorige.tot = Math.max(vorige.tot, tot);
    else stukken.push({ van, tot });
  }
  let uit = '';
  for (const s of stukken) {
    const deel = tekst.slice(s.van, s.tot).trim();
    if (uit.length + deel.length > max) {
      uit += (uit ? '\n[…]\n' : '') + deel.slice(0, Math.max(0, max - uit.length));
      break;
    }
    uit += (uit ? '\n[…]\n' : '') + deel;
  }
  return uit;
}
