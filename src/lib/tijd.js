// Rekenen met Nederlandse tijd zonder extra pakketten.
const TZ = 'Europe/Amsterdam';
const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Onderdelen van een moment in Nederlandse tijd. */
export function nl(datum = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(datum).map((x) => [x.type, x.value]));
  return { j: +p.year, m: +p.month, d: +p.day, u: +p.hour, min: +p.minute };
}

/** 'YYYY-MM-DD' in Nederlandse tijd. */
export function nlDag(datum = new Date()) {
  const { j, m, d } = nl(datum);
  return `${j}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Maak een Date van een Nederlandse kloktijd (houdt rekening met zomer- en wintertijd). */
export function vanNl(j, m, d, u = 0, min = 0) {
  let gok = new Date(Date.UTC(j, m - 1, d, u, min));
  for (let i = 0; i < 3; i++) {
    const p = nl(gok);
    const verschil = Date.UTC(j, m - 1, d, u, min) - Date.UTC(p.j, p.m - 1, p.d, p.u, p.min);
    if (verschil === 0) break;
    gok = new Date(gok.getTime() + verschil);
  }
  return gok;
}

/** Tel dagen op bij een 'YYYY-MM-DD'. */
export function plusDagen(dag, n) {
  const [j, m, d] = dag.split('-').map(Number);
  const t = new Date(Date.UTC(j, m - 1, d + n, 12));
  return t.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' -> 'DD-MM-YYYY'. */
export function ddmmjjjj(dag) {
  const [j, m, d] = dag.split('-');
  return `${d}-${m}-${j}`;
}
