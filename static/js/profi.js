// Profi-Foto: Bildfolge, Urteil nach der Aufnahme, Metadaten und Paket (features/pwa/
// pwa_profi_foto.feature). Kein DOM, damit sie sich in Node prüfen lässt. Das Paket hat das Format
// der Aufnahme-App (estyle-aufnahme/1), die Prüfung ist dieselbe wie in capture/paket.py.

export const FORMAT = "estyle-aufnahme/1";
export const VERSION = "1.0.0";
export const SCHWARZ = "#000000";
export const WEISS = "#FFFFFF";
// Grenzen des Lichtabgleichs, dieselben wie in der Auswertung. Sie entscheiden nur, ob zusätzlich
// unter Display-Licht gemessen wird; als normales Foto zählt die Aufnahme in jedem Fall.
const MAX_ABSTAND_MS = 1500; // erstes Umgebungsbild bis letztes weißes Bild
const MIN_AUFHELLUNG = 1.1;
const MIN_KANAL = 25; // ein Farbkanal darunter: die Kamera arbeitet nahe Schwarz nicht linear
// Helligkeit des Gesichts (0–255): „hinweis" für den Live-Hinweis, „brauchbar" für das Urteil
const LICHT = Object.freeze({
  hinweis: { dunkel: 45, hell: 235 },
  brauchbar: { dunkel: 30, hell: 248 },
});

// Jede Lichtphase mindestens 500 ms (höchstens zwei Lichtwechsel pro Sekunde); gegriffen wird
// „nach" Millisekunden ab Beginn der Phase, wenn Kamera und Display eingeschwungen sind.
const BILDFOLGE = Object.freeze([
  { licht: SCHWARZ, ms: 500, bilder: [{ rolle: "umgebung", nach: 380 }] },
  {
    licht: WEISS,
    ms: 650,
    bilder: [
      { rolle: "display_licht", nach: 350 },
      { rolle: "display_licht", nach: 600 },
    ],
  },
]);
const DUNKEL = Object.freeze({ licht: SCHWARZ, ms: 500, bilder: [{ rolle: "umgebung", nach: 380 }] });
// Farblicht (im Paket „Studienmodus"): vor jeder Lichtfarbe ein Umgebungsbild, damit jede Farbe
// gegen das Licht direkt davor und danach gerechnet wird; Blau ist dunkler, daher etwas länger
const FARBLICHT = Object.freeze([
  { rolle: "display_rot", licht: "#FF0000", ms: 500 },
  { rolle: "display_gruen", licht: "#00FF00", ms: 500 },
  { rolle: "display_blau", licht: "#0000FF", ms: 550 },
]);

export function bildfolge(farblicht = false) {
  const farben = farblicht
    ? FARBLICHT.flatMap((f) => [DUNKEL, { licht: f.licht, ms: f.ms, bilder: [{ rolle: f.rolle, nach: f.ms - 120 }] }])
    : [];
  return [...BILDFOLGE, ...farben, DUNKEL];
}

/** Dieselbe Aufnahme ohne Farblicht: Umgebung, zweimal Weiß und die Umgebung direkt danach. */
export function ohneFarblicht(bilder) {
  return bilder.slice(0, bildfolge().flatMap((phase) => phase.bilder).length);
}

export function helligkeit(rgb) {
  return rgb ? 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2] : 0;
}

/** Live-Hinweis zum Licht im Gesichtsoval. */
export function lichtHinweis(gesicht) {
  if (!gesicht) return { text: "Licht wird geprüft …", gut: false };
  const l = helligkeit(gesicht);
  if (l < LICHT.hinweis.dunkel) return { text: "Etwas mehr Licht, bitte", gut: false };
  if (l > LICHT.hinweis.hell) return { text: "Etwas weniger Licht, bitte", gut: false };
  return { text: "Licht passt", gut: true };
}

// Wann ist die Kamera eingeregelt? Die Helligkeit im Gesicht bleibt über das Fenster fast gleich.
const RUHE = Object.freeze({ fenster_ms: 700, spanne_ms: 500, anteil: 0.08, mindestens: 4 });
// Ab dieser Abweichung vom Livebild stimmt die gesperrte Belichtung nicht
const ABWEICHUNG = Object.freeze({ dunkler: 0.8, heller: 1.25 });
// Bei schwarzem Display darf es dunkler werden, aber nicht um mehr als etwa eine Blende
const EINBRUCH = 0.7;

/** verlauf: [{ zeit, wert }] mit Helligkeiten 0–255. Mittlere Helligkeit, sobald sie ruhig ist, sonst null. */
export function ruhigesLicht(verlauf, jetzt) {
  const fenster = verlauf.filter((m) => m.zeit >= jetzt - RUHE.fenster_ms);
  if (fenster.length < 4 || fenster.at(-1).zeit - fenster[0].zeit < RUHE.spanne_ms) return null;
  const werte = fenster.map((m) => m.wert);
  const mitte = mittel(werte);
  return Math.max(...werte) - Math.min(...werte) <= Math.max(RUHE.mindestens, RUHE.anteil * mitte) ? mitte : null;
}

/** Hat die Sperre die Belichtung verstellt? */
export function sperreVerstellt(danach, live) {
  return Boolean(live) && danach !== null && (danach < ABWEICHUNG.dunkler * live || danach > ABWEICHUNG.heller * live);
}

/** Ist das erste Bild bei schwarzem Display viel dunkler als das Livebild davor? */
export function eingebrochen(erstes, live) {
  return Boolean(live) && erstes < EINBRUCH * live;
}

function mittel(werte) {
  return werte.length ? werte.reduce((a, b) => a + b, 0) / werte.length : 0;
}

/** Taugt die Bildfolge für den Lichtabgleich? Wie capture/paket.py, dazu zu dunkle Farbkanäle. */
function eignung(bilder, sperre) {
  const hinweise = [];
  const blitz = bilder.filter((b) => b.rolle === "display_licht");
  const umgebung = bilder.filter((b) => b.rolle === "umgebung");
  let wenigLicht = false;
  if (!blitz.length || !umgebung.length) hinweise.push("unvollständige Bildfolge – kein Lichtabgleich");
  if (blitz.length && umgebung.length) {
    const dauer = Math.max(...blitz.map((b) => b.zeit_ms)) - umgebung[0].zeit_ms;
    if (dauer > MAX_ABSTAND_MS) {
      hinweise.push(`die Bilder liegen ${(dauer / 1000).toFixed(1)} s auseinander – Bewegung möglich`);
    }
    const ohne = mittel(umgebung.map((b) => helligkeit(b.mittel_rgb_gesicht)));
    const mit = Math.max(...blitz.map((b) => helligkeit(b.mittel_rgb_gesicht)));
    if (!ohne || mit < MIN_AUFHELLUNG * ohne) {
      wenigLicht = true;
      hinweise.push("zu wenig Display-Licht auf dem Gesicht");
    }
  }
  if (umgebung.some((b) => b.mittel_rgb_gesicht && Math.min(...b.mittel_rgb_gesicht) < MIN_KANAL)) {
    hinweise.push("ein Farbkanal des Gesichts ist zu dunkel – kein Lichtabgleich");
  }
  const folgeOk = hinweise.length === 0; // ohne die Gerätegrenze Weißabgleich
  if (!sperre || sperre.weissabgleich !== "fest") {
    hinweise.push("Weißabgleich nicht auf feste Farbtemperatur sperrbar – kein Lichtabgleich");
  }
  const erstes = umgebung.length ? helligkeit(umgebung[0].mittel_rgb_gesicht) : 0;
  const aufhellung = erstes ? Math.max(0, ...blitz.map((b) => helligkeit(b.mittel_rgb_gesicht))) / erstes : 0;
  return { geeignet: hinweise.length === 0, hinweise, folgeOk, wenigLicht, raumlicht: erstes, aufhellung };
}

/** Urteil für die Kundin: Wiederholen soll sie nur, wenn das Gesicht kaum zu erkennen ist. Reicht
 * es bloß nicht für den Lichtabgleich, ist die Aufnahme trotzdem fertig und zählt als Foto. */
export function profiUrteil(bilder, sperre) {
  const e = eignung(bilder, sperre);
  const basis = { lichtabgleich: e.geeignet, hinweise: e.hinweise, aufhellung: e.aufhellung };
  if (e.raumlicht < LICHT.brauchbar.dunkel) {
    return { ...basis, gut: false, titel: "Etwas mehr Licht.", text: "Dein Gesicht ist kaum zu erkennen. Dreh dich zum Fenster oder mach ein Licht an." };
  }
  if (e.raumlicht > LICHT.brauchbar.hell) {
    return { ...basis, gut: false, titel: "Etwas weniger Licht.", text: "Dein Gesicht ist überstrahlt. Geh aus dem direkten Licht." };
  }
  if (!e.folgeOk) {
    const tipp = e.wenigLicht ? " Näher am Gesicht oder in einem dunkleren Raum misst EStyle zusätzlich mit dem Display-Licht." : "";
    return { ...basis, gut: true, titel: "Fertig, danke.", text: `Deine Aufnahme ist bereit und zählt als normales Foto.${tipp}` };
  }
  return { ...basis, gut: true, titel: "Fertig, danke.", text: "Dein EStyle Lichtfoto ist bereit. Übernimm es in deine Mappe." };
}

/** Metadaten im Format der Aufnahme-App, ohne Browser- oder Gerätenamen. */
export function profiMetadaten({ erstellt, sperre, fähigkeiten, einstellungenStart, bilder, urteil }) {
  const farblicht = bilder.some((b) => FARBLICHT.some((f) => f.rolle === b.rolle));
  return {
    format: FORMAT,
    erstellt,
    app: { name: "EStyle Farbpass", version: VERSION },
    kamera: { faehigkeiten: fähigkeiten, einstellungen_start: einstellungenStart, sperre },
    umgebung: {
      displayfarbe: WEISS,
      studienmodus: farblicht,
      displayfarben_studie: farblicht ? Object.fromEntries(FARBLICHT.map((f) => [f.rolle, f.licht])) : null,
    },
    helligkeit: { aufhellung_gesicht: +urteil.aufhellung.toFixed(3) },
    eignung_vor_ort: { geeignet: urteil.lichtabgleich, hinweise: urteil.hinweise },
    bilder: bilder.map((b, i) => ({
      datei: `bild_${i + 1}.png`,
      rolle: b.rolle,
      zeit_ms: b.zeit_ms,
      breite: b.breite,
      hoehe: b.hoehe,
      mittel_rgb_gesicht: b.mittel_rgb_gesicht,
      mittel_rgb_rand: b.mittel_rgb_rand,
      displayfarbe: b.displayfarbe,
      einstellungen: b.einstellungen,
    })),
  };
}

// --- ZIP ohne Kompression („store"): nichts wird verlustbehaftet umgerechnet ------------------

const TABELLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABELLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosZeit(d) {
  return {
    zeit: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    datum: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

function kopf(länge, signatur) {
  const ansicht = new DataView(new ArrayBuffer(länge));
  ansicht.setUint32(0, signatur, true);
  return ansicht;
}

/** dateien: [{ name, daten: Uint8Array }] → ZIP als Blob. */
export function zip(dateien) {
  const kodierer = new TextEncoder();
  const { zeit, datum } = dosZeit(new Date());
  const teile = [];
  const verzeichnis = [];
  let versatz = 0;
  for (const datei of dateien) {
    const name = kodierer.encode(datei.name);
    const crc = crc32(datei.daten);
    const größe = datei.daten.length;
    const lokal = kopf(30, 0x04034b50);
    lokal.setUint16(4, 20, true);
    lokal.setUint16(6, 0x0800, true); // Dateinamen in UTF-8
    lokal.setUint16(10, zeit, true);
    lokal.setUint16(12, datum, true);
    lokal.setUint32(14, crc, true);
    lokal.setUint32(18, größe, true);
    lokal.setUint32(22, größe, true);
    lokal.setUint16(26, name.length, true);
    teile.push(lokal, name, datei.daten);
    const eintrag = kopf(46, 0x02014b50);
    eintrag.setUint16(4, 20, true);
    eintrag.setUint16(6, 20, true);
    eintrag.setUint16(8, 0x0800, true);
    eintrag.setUint16(12, zeit, true);
    eintrag.setUint16(14, datum, true);
    eintrag.setUint32(16, crc, true);
    eintrag.setUint32(20, größe, true);
    eintrag.setUint32(24, größe, true);
    eintrag.setUint16(28, name.length, true);
    eintrag.setUint32(42, versatz, true);
    verzeichnis.push(eintrag, name);
    versatz += 30 + name.length + größe;
  }
  const größeVerzeichnis = verzeichnis.reduce((s, t) => s + t.byteLength, 0);
  const ende = kopf(22, 0x06054b50);
  ende.setUint16(8, dateien.length, true);
  ende.setUint16(10, dateien.length, true);
  ende.setUint32(12, größeVerzeichnis, true);
  ende.setUint32(16, versatz, true);
  return new Blob([...teile, ...verzeichnis, ende], { type: "application/zip" });
}

/** Das Profi-Foto als Paket: metadaten.json und die Bilder als PNG. */
export function packe(metadaten, pngs) {
  const dateien = [{ name: "metadaten.json", daten: new TextEncoder().encode(JSON.stringify(metadaten, null, 2)) }];
  pngs.forEach((daten, i) => dateien.push({ name: `bild_${i + 1}.png`, daten }));
  return zip(dateien);
}
