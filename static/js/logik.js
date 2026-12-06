// Reine Logik der EStyle-App: Texte, Dateiprüfung vor dem Hochladen, Zustände und die Ansicht
// des Farbpasses. Kein DOM, damit sie sich in Node prüfen lässt (features/pwa/*.feature).

export const GRENZEN = Object.freeze({
  max_aufnahmen: 12,
  max_foto_mb: 25,
  max_video_mb: 80,
  max_video_sekunden: 60,
  max_profi_mb: 40,
});

const MB = 1024 * 1024;
const FOTO_TYPEN = new Set(["image/jpeg", "image/png", "image/webp"]);
const VIDEO_TYPEN = new Set(["video/mp4", "video/quicktime", "video/webm"]);
const PROFI_TYPEN = new Set(["application/zip", "application/x-zip-compressed"]);
const HEIC_TYPEN = new Set(["image/heic", "image/heif", "image/heic-sequence", "image/avif"]);
const UNBESTIMMT = new Set(["", "application/octet-stream"]);

const TEXTE = Object.freeze({
  offline:
    "Du bist offline. Einen neuen Farbpass kannst du erst mit Verbindung anlegen. Ein fertiger Farbpass auf diesem Gerät bleibt sichtbar.",
  allgemein: "Das hat gerade nicht geklappt. Bitte versuch es noch einmal.",
  format:
    "Dieses Format kann EStyle nicht lesen. Bitte nutze Fotos als JPEG, PNG oder WebP und Videos als MP4, MOV oder WebM.",
  heic: "HEIC-Fotos kann EStyle noch nicht lesen. Bitte sende das Foto als JPEG.",
  voll: "Deine Mappe ist voll. Bitte lösche zuerst eine Aufnahme.",
  neuGestartet: "Alles gelöscht. Du kannst jetzt neu beginnen.",
  neuOffline: "Für den Neustart braucht EStyle eine Verbindung, sonst bleibt eine Mappe unbemerkt zurück.",
  annäherung: "Kamerafarben sind eine Annäherung, weil Licht und Kamera sie verändern. Prüfe wichtige Käufe bei Tageslicht.",
  verschwunden: "Deine bisherige Mappe gibt es nicht mehr. Du kannst jederzeit neu beginnen.",
});

export function text(schlüssel) {
  return TEXTE[schlüssel] ?? TEXTE.allgemein;
}

/** Prüft eine Datei mit denselben Grenzen wie der Server (der Server prüft trotzdem). */
export function pruefeDatei(datei, grenzen = GRENZEN) {
  const typ = String(datei.type || "").toLowerCase();
  const größe = Number(datei.size || 0);
  if (HEIC_TYPEN.has(typ)) return { geeignet: false, art: null, hinweis: TEXTE.heic };
  if (FOTO_TYPEN.has(typ)) {
    if (größe > grenzen.max_foto_mb * MB) {
      return { geeignet: false, art: "foto", hinweis: `Dieses Foto ist größer als ${grenzen.max_foto_mb} MB.` };
    }
    return { geeignet: true, art: "foto", hinweis: null };
  }
  if (VIDEO_TYPEN.has(typ)) {
    if (größe > grenzen.max_video_mb * MB) {
      return { geeignet: false, art: "video", hinweis: `Dieses Video ist größer als ${grenzen.max_video_mb} MB.` };
    }
    return { geeignet: true, art: "video", hinweis: null };
  }
  if (PROFI_TYPEN.has(typ)) {
    const grenze = grenzen.max_profi_mb ?? GRENZEN.max_profi_mb;
    if (größe > grenze * MB) {
      return { geeignet: false, art: "profi", hinweis: `Dieses EStyle Lichtfoto ist größer als ${grenze} MB.` };
    }
    return { geeignet: true, art: "profi", hinweis: null };
  }
  if (UNBESTIMMT.has(typ)) return { geeignet: true, art: null, hinweis: null };
  return { geeignet: false, art: null, hinweis: TEXTE.format };
}

const BESCHREIBUNG = Object.freeze({
  leer: "Füge deine ersten Aufnahmen hinzu, zum Beispiel Fotos oder ein kurzes Video.",
  keiner: "Deine Aufnahmen sind bereit.",
  wartet: "Deine Fotos werden ausgewertet. Du kannst die App schließen und später wiederkommen.",
  entsteht: "Deine Fotos werden ausgewertet. Du kannst die App schließen und später wiederkommen.",
  veraltet: "Deine Aufnahmen haben sich geändert. Aktualisiere deinen Farbpass.",
  fertig: "Dein Farbpass ist bereit.",
  retake: "Für einen verlässlichen Farbpass braucht EStyle andere Aufnahmen.",
  fehler: "Dein Farbpass konnte gerade nicht entstehen. Bitte versuch es noch einmal.",
});

export function beschreibeZustand(zustand) {
  return BESCHREIBUNG[zustand] ?? BESCHREIBUNG.keiner;
}

export function zustandDerMappe(mappe) {
  const farbpass = mappe.farbpass;
  if (farbpass.lauf === "wartet" || farbpass.lauf === "entsteht" || farbpass.lauf === "fehler") {
    return farbpass.lauf;
  }
  if (!farbpass.ergebnis) return mappe.aufnahmen.length ? "keiner" : "leer";
  if (!farbpass.aktuell) return "veraltet";
  return farbpass.ergebnis.status === "retake" ? "retake" : "fertig";
}

const KNOPF = Object.freeze({
  leer: { text: "Farbpass erstellen", sichtbar: true, aktiv: false },
  keiner: { text: "Farbpass erstellen", sichtbar: true, aktiv: true },
  veraltet: { text: "Farbpass aktualisieren", sichtbar: true, aktiv: true },
  fehler: { text: "Noch einmal versuchen", sichtbar: true, aktiv: true },
  retake: { text: "Erneut analysieren", sichtbar: true, aktiv: true },
  wartet: { text: "", sichtbar: false, aktiv: false },
  entsteht: { text: "", sichtbar: false, aktiv: false },
  fertig: { text: "", sichtbar: false, aktiv: false },
});

/** Ein aktueller Farbpass mit Platz in der Mappe lädt zu weiteren Aufnahmen ein. */
export function lädtNach(mappe, grenzen = GRENZEN) {
  if (zustandDerMappe(mappe) !== "fertig") return false;
  const grenze = (grenzen && grenzen.max_aufnahmen) || GRENZEN.max_aufnahmen;
  return mappe.aufnahmen.length < grenze;
}

/** Der Knopf unter den Aufnahmen führt direkt zum Farbpass: erstellt ihn oder zeigt ihn. */
export function aufnahmenKnopf(zustand) {
  const knopf = KNOPF[zustand] || KNOPF.keiner;
  if (!knopf.sichtbar) return { text: "Zum Farbpass", aktion: "zeigen", aktiv: true };
  return { text: knopf.text, aktion: "erstellen", aktiv: knopf.aktiv };
}

const HEX = /^#[0-9a-f]{6}$/i;
const STUFEN = Object.freeze({ heller: "heller", kern: "Kern", tiefer: "tiefer" });
const UNSICHER = "noch nicht sicher gemessen";

function farbe(wert) {
  return typeof wert === "string" && HEX.test(wert) ? wert : null;
}

function kombinationen(f) {
  const liste = (f.kombinationen || []).map((k) => ({ name: k.name, farbe: farbe(k.hex), regel: k.regel || "" }));
  const partner = f.partner;
  if (partner && !liste.some((k) => k.name === partner.name)) {
    liste.unshift({ name: partner.name, farbe: farbe(partner.hex), regel: partner.regel || "" });
  }
  return liste.filter((k) => k.farbe);
}

function farbliste(liste) {
  return (liste || []).map((f) => ({
    name: f.name,
    farbe: farbe(f.hex),
    hex: farbe(f.hex) ? f.hex.toUpperCase() : null,
    einsatz: f.einsatz || "",
    vorläufig: Boolean(f.vorlaeufig),
    begründung: f.begruendung || "",
    wirkung: f.wirkung || "",
    abstufungen: (f.abstufungen || [])
      .filter((a) => farbe(a.hex))
      .map((a) => ({ stufe: STUFEN[a.stufe] || a.stufe, farbe: a.hex })),
    kombinationen: kombinationen(f),
    anprobe: f.anprobe || null,
    farbsprache: f.farbsprache || "",
  }));
}

/** Das Detailblatt einer Farbe: alles, was beim Tragen hilft. */
export function farbDetail(f) {
  return {
    titel: f.name,
    hex: f.hex,
    farbe: f.farbe,
    einsatz: f.einsatz,
    wirkung: f.wirkung,
    begründung: f.begründung,
    vorläufig: f.vorläufig,
    abstufungen: f.abstufungen,
    kombinationen: f.kombinationen,
    anprobe: f.anprobe || null,
    farbsprache: f.farbsprache || "",
  };
}

function anprobeAnsicht(anprobe) {
  if (!anprobe) return null;
  return {
    text: anprobe.text || "",
    hinweis: anprobe.hinweis || "",
    ohne: anprobe.ohne,
    farben: (anprobe.farben || [])
      .filter((f) => farbe(f.hex) && f.bild)
      .map((f) => ({ name: f.name, farbe: f.hex, farbsprache: f.farbsprache || "", bild: f.bild })),
  };
}

function makeupAnsicht(makeup) {
  if (!makeup || !Array.isArray(makeup.looks)) return null;
  return {
    vorläufig: makeup.vorlaeufig !== false,
    hinweis: makeup.hinweis || "",
    ohneBild: makeup.ohne_bild || null,
    looks: makeup.looks.map((look) => ({
      name: look.name,
      beschreibung: look.beschreibung || "",
      intensität: look.intensitaet || "",
      bild: look.bild || null,
      teile: (look.teile || []).map((t) => ({
        bereich: t.bereich,
        name: t.name,
        farbe: farbe(t.hex),
        aufDir: farbe(t.auf_dir_hex),
        finish: t.finish || "",
        hinweis: t.unsicher ? UNSICHER : null,
      })),
    })),
  };
}

function haarfarbe(v) {
  return {
    kategorie: v.kategorie,
    name: v.name,
    familie: v.familie || "",
    farbe: farbe(v.hex),
    licht: farbe(v.licht_hex) || farbe(v.hex),
    schatten: farbe(v.schatten_hex) || farbe(v.hex),
    details: [v.harmonie, v.veraenderung, v.ansatz].filter(Boolean),
    begründung: (v.begruendung || []).join(" "),
    bild: v.bild || null,
  };
}

function haarAnsicht(haare) {
  if (!haare) return null;
  const wege = haare.temperatur_offen
    ? [
        { titel: "Wenn warm", vorschlaege: (haare.wenn_warm || []).map(haarfarbe) },
        { titel: "Wenn kühl", vorschlaege: (haare.wenn_kuehl || []).map(haarfarbe) },
      ].filter((weg) => weg.vorschlaege.length)
    : [];
  return {
    vorläufig: haare.vorlaeufig !== false,
    hinweis: haare.hinweis || "",
    eigene: farbe(haare.eigene_hex),
    jetztBild: haare.jetzt_bild || null,
    vorschlaege: (haare.vorschlaege || []).map(haarfarbe),
    wege,
  };
}

function zonenAnsicht(zone) {
  return {
    zone: zone.zone,
    text: zone.text,
    farbe: farbe(zone.hex),
    sicher: Boolean(zone.sicher),
    beschriftung: zone.beschriftung || "",
    spektrum: (zone.spektrum || []).filter((t) => farbe(t.hex)).map((t) => ({ farbe: t.hex, anteil: Number(t.anteil) || 0 })),
  };
}

function achsenAnsicht(a) {
  return {
    achse: a.achse,
    wert: a.wert,
    offen: Boolean(a.offen),
    marke: a.marke || null,
    bedeutung: a.bedeutung || "",
    position: typeof a.position === "number" ? Math.min(1, Math.max(0, a.position)) : null,
    enden: a.enden || ["", ""],
    skala: (a.skala || []).filter(farbe),
    blöcke: Boolean(a.bloecke),
  };
}

function vorsichtAnsicht(v) {
  if (!v) return { art: "keine", titel: "", text: "", punkte: [], farben: [] };
  return {
    art: v.art,
    titel: v.titel || "",
    text: v.text || "",
    punkte: v.punkte || [],
    farben: (v.farben || []).map((f) => ({
      name: f.name,
      farbe: farbe(f.hex),
      warum: f.warum || "",
      alternative: f.alternative
        ? { name: f.alternative.name, farbe: farbe(f.alternative.hex) }
        : { name: "", farbe: null },
    })),
  };
}

function kombinationAnsicht(k) {
  const paar = (k.paar || []).filter((f) => farbe(f.hex)).map((f) => ({ name: f.name, farbe: f.hex }));
  return {
    name: k.name,
    wann: k.wann || "",
    paar: paar.length === 2 ? paar : null,
    anteile: paar.length === 2 && Array.isArray(k.anteile) ? k.anteile : null,
    oben: k.oben && farbe(k.oben.hex) ? { name: k.oben.name, farbe: k.oben.hex } : null,
    unten: k.unten && farbe(k.unten.hex) ? { name: k.unten.name, farbe: k.unten.hex } : null,
  };
}

function qualitätAnsicht(m) {
  if (!m) return null;
  return {
    titel: m.titel || "",
    sicher: Number(m.sicher) || 0,
    gesamt: Number(m.gesamt) || (m.merkmale || []).length,
    handlung: m.handlung || "",
    merkmale: (m.merkmale || []).map((x) => ({
      merkmal: x.merkmal,
      status: x.status,
      sicher: Boolean(x.sicher),
      neueAufnahme: Boolean(x.neue_aufnahme),
    })),
  };
}

/** Teilen über das Teilen-Menü des Geräts, wenn es Dateien teilen kann; sonst speichern. */
export function teilweg(gerät) {
  return gerät.teilen && gerät.dateien ? "teilen" : "speichern";
}

// --- Farbrechnung wie in der Farbanalyse (skimage: sRGB → CIELAB mit D65, CIEDE2000) -------

const XYZ_AUS_RGB = [
  [0.412453, 0.35758, 0.180423],
  [0.212671, 0.71516, 0.072169],
  [0.019334, 0.119193, 0.950227],
];
const WEISSPUNKT = [0.95047, 1.0, 1.08883];
const GRAD = Math.PI / 180;

function rgbZuLab(r, g, b) {
  const linear = [r, g, b].map((k) => {
    const c = k / 255;
    return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
  });
  const f = XYZ_AUS_RGB.map((zeile, i) => {
    const t = (zeile[0] * linear[0] + zeile[1] * linear[1] + zeile[2] * linear[2]) / WEISSPUNKT[i];
    return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  });
  return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
}

export function labAusHex(hex) {
  return rgbZuLab(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
}

function hexAusRgb(rgb) {
  return "#" + rgb.map((k) => Math.round(Math.min(255, Math.max(0, k))).toString(16).padStart(2, "0")).join("").toUpperCase();
}

function polar(x, y) {
  const winkel = Math.atan2(y, x);
  return [Math.hypot(x, y), winkel < 0 ? winkel + 2 * Math.PI : winkel];
}

/** Farbabstand CIEDE2000 wie ``skimage.color.deltaE_ciede2000`` (kL = kC = kH = 1). */
export function deltaE2000([l1, a1, b1], [l2, a2, b2]) {
  const cMittel = 0.5 * (Math.hypot(a1, b1) + Math.hypot(a2, b2));
  const g = 0.5 * (1 - Math.sqrt(cMittel ** 7 / (cMittel ** 7 + 25 ** 7)));
  const [c1, h1] = polar(a1 * (1 + g), b1);
  const [c2, h2] = polar(a2 * (1 + g), b2);
  const lMittel = 0.5 * (l1 + l2);
  const lTerm = (l2 - l1) / (1 + (0.015 * (lMittel - 50) ** 2) / Math.sqrt(20 + (lMittel - 50) ** 2));
  const cNeu = 0.5 * (c1 + c2);
  const cTerm = (c2 - c1) / (1 + 0.045 * cNeu);
  const hDiff = h2 - h1;
  const hSumme = h1 + h2;
  const cc = c1 * c2;
  let dH = hDiff;
  if (hDiff > Math.PI) dH -= 2 * Math.PI;
  if (hDiff < -Math.PI) dH += 2 * Math.PI;
  if (cc === 0) dH = 0;
  let hMittel = hSumme;
  if (cc !== 0 && Math.abs(hDiff) > Math.PI) hMittel += hSumme < 2 * Math.PI ? 2 * Math.PI : -2 * Math.PI;
  if (cc === 0) hMittel *= 2;
  hMittel *= 0.5;
  const t =
    1 -
    0.17 * Math.cos(hMittel - 30 * GRAD) +
    0.24 * Math.cos(2 * hMittel) +
    0.32 * Math.cos(3 * hMittel + 6 * GRAD) -
    0.2 * Math.cos(4 * hMittel - 63 * GRAD);
  const hTerm = (2 * Math.sqrt(cc) * Math.sin(dH / 2)) / (1 + 0.015 * cNeu * t);
  const rc = 2 * Math.sqrt(cNeu ** 7 / (cNeu ** 7 + 25 ** 7));
  const drehung = 30 * GRAD * Math.exp(-(((hMittel / GRAD - 275) / 25) ** 2));
  const rTerm = -Math.sin(2 * drehung) * rc * cTerm * hTerm;
  return Math.sqrt(Math.max(lTerm ** 2 + cTerm ** 2 + hTerm ** 2 + rTerm, 0));
}

export function vergleiche(a, b) {
  const labA = labAusHex(a);
  const labB = labAusHex(b);
  return { labA, labB, abstand: deltaE2000(labA, labB) };
}

// --- Farb-Scanner ------------------------------------------------------------------------

export const SCAN_PASST = 5;
export const SCAN_ÄHNLICH = 10;
const SCAN_DUNKEL = 12;
const SCAN_HELL = 96;
const SCAN_UNRUHIG = 10;
const GRUPPE = Object.freeze({ kraft: "Kraftfarbe", alltag: "Alltagsfarbe" });

/** Misst ein Kamerafeld (RGBA); zu dunkel, zu hell oder unruhig ergibt keine Farbe, nur einen Hinweis. */
export function messeFeld({ daten }) {
  const anzahl = Math.floor(daten.length / 4);
  let r = 0;
  let g = 0;
  let b = 0;
  const helligkeiten = [];
  for (let i = 0; i < anzahl * 4; i += 4) {
    r += daten[i];
    g += daten[i + 1];
    b += daten[i + 2];
    helligkeiten.push(rgbZuLab(daten[i], daten[i + 1], daten[i + 2])[0]);
  }
  const mittel = helligkeiten.reduce((s, l) => s + l, 0) / anzahl;
  const streuung = Math.sqrt(helligkeiten.reduce((s, l) => s + (l - mittel) ** 2, 0) / anzahl);
  if (streuung > SCAN_UNRUHIG) return { farbe: null, hinweis: "Halte die Kamera ruhig auf eine einfarbige Stelle." };
  if (mittel < SCAN_DUNKEL) return { farbe: null, hinweis: "Zu dunkel – mehr Licht, bitte." };
  if (mittel > SCAN_HELL) return { farbe: null, hinweis: "Zu hell – weniger direktes Licht, bitte." };
  return { farbe: hexAusRgb([r / anzahl, g / anzahl, b / anzahl]), hinweis: null };
}

/** Prüft eine gescannte Farbe gegen die eigenen Kraft- und Alltagsfarben (CIEDE2000). */
export function pruefeScan(probe, kraftfarben, alltag) {
  const lab = labAusHex(probe);
  const kandidaten = [
    ...kraftfarben.map((f) => ({ ...f, gruppe: "kraft" })),
    ...alltag.map((f) => ({ ...f, gruppe: "alltag" })),
  ].filter((f) => farbe(f.farbe));
  if (!kandidaten.length) {
    return { stufe: null, text: "Für den Vergleich fehlen noch deine Farben.", hinweis: TEXTE.annäherung, nächste: null };
  }
  let beste = null;
  for (const f of kandidaten) {
    const abstand = deltaE2000(lab, labAusHex(f.farbe));
    if (!beste || abstand < beste.abstand) beste = { f, abstand };
  }
  const nächste = { name: beste.f.name, farbe: beste.f.farbe, gruppe: beste.f.gruppe };
  const art = GRUPPE[beste.f.gruppe];
  let stufe = "fremd";
  let meldung = `Nicht unter deinen Kraft- und Alltagsfarben. Am nächsten: „${beste.f.name}“.`;
  if (beste.abstand <= SCAN_PASST) {
    stufe = "passt";
    meldung = `Passt zu deiner ${art} „${beste.f.name}“.`;
  } else if (beste.abstand <= SCAN_ÄHNLICH) {
    stufe = "ähnlich";
    meldung = `Ähnlich wie deine ${art} „${beste.f.name}“.`;
  }
  return { stufe, text: meldung, hinweis: TEXTE.annäherung, nächste };
}

const KAMERA_FEHLER = Object.freeze({
  NotAllowedError: "Erlaube den Kamerazugriff in deinem Browser, um Farben zu scannen.",
  NotFoundError: "Auf diesem Gerät ist keine Kamera verfügbar.",
  OverconstrainedError: "Auf diesem Gerät ist keine Kamera verfügbar.",
  SecurityError: "Die Kamera funktioniert nur über eine sichere Verbindung (HTTPS).",
  NotReadableError: "Die Kamera wird gerade von einer anderen App genutzt.",
});

export function kameraFehlerText(name) {
  return KAMERA_FEHLER[name] ?? "Die Kamera ließ sich gerade nicht starten. Bitte versuch es noch einmal.";
}

// --- Neustart ----------------------------------------------------------------------------

/** Löscht zuerst die Mappe auf dem Server; nur dann (oder wenn sie schon fehlt) wird vergessen. */
export async function neuStarten(schritte) {
  try {
    await schritte.löscheMappe();
  } catch (f) {
    if (f.status !== 404) return { neu: false, hinweis: f.status === 0 ? TEXTE.neuOffline : TEXTE.allgemein };
  }
  schritte.vergiss();
  schritte.zeigeStart();
  return { neu: true, hinweis: TEXTE.neuGestartet };
}

/** Alles, was die Seite über den Farbpass einer Mappe zeigt, aus der Antwort der App. */
export function farbpassAnsicht(mappe) {
  const zustand = zustandDerMappe(mappe);
  const farbpass = mappe.farbpass;
  const ergebnis = farbpass.ergebnis;
  const z = ergebnis && ergebnis.zusammenfassung;
  const dateien = (ergebnis && ergebnis.dateien) || {};
  const beschreibung = zustand === "fehler" && farbpass.meldung ? farbpass.meldung : beschreibeZustand(zustand);
  return {
    zustand,
    beschreibung,
    knopf: KNOPF[zustand],
    arbeitet: zustand === "wartet" || zustand === "entsteht",
    retake: Boolean(ergebnis && ergebnis.status === "retake"),
    gründe: (ergebnis && ergebnis.gruende) || [],
    titel: z ? z.farbwelt : null,
    wirkung: z ? z.wirkung : null,
    erklärung: z ? z.erklaerung : null,
    basisBilder: z ? z.basis_bilder : null,
    porträt: z ? z.portrait || null : null,
    anprobe: z ? anprobeAnsicht(z.anprobe) : null,
    qualität: z ? qualitätAnsicht(z.messstand) : null,
    achsen: z ? (z.color_dna || []).map(achsenAnsicht) : [],
    zonen: z ? (z.zonen || []).map(zonenAnsicht) : [],
    kraftfarben: z ? farbliste(z.kraftfarben) : [],
    alltag: z ? farbliste(z.alltagsfarben) : [],
    vorsicht: z ? vorsichtAnsicht(z.vorsicht) : vorsichtAnsicht(null),
    schmuck:
      z && z.schmuck
        ? {
            richtung: z.schmuck.richtung,
            metalle: (z.schmuck.metalle || []).map((m) => ({ name: m.name, farbe: farbe(m.hex), bild: m.bild || null })),
            erklärung: z.schmuck.erklaerung || "",
          }
        : null,
    kombinieren: z ? (z.kombinieren || []).map(kombinationAnsicht).filter((k) => k.paar || (k.oben && k.unten)) : [],
    makeup: z ? makeupAnsicht(z.makeup) : null,
    haare: z ? haarAnsicht(z.haare) : null,
    vertrauen: z && z.vertrauen ? z.vertrauen : null,
    folien: dateien.folien || [],
    video: dateien.video || null,
    analysekarte: dateien.analysekarte || null,
    farbwerte: dateien.farbwerte || null,
    erstellt: ergebnis ? ergebnis.erstellt : null,
  };
}

export function anzahlText(anzahl, grenzen = GRENZEN) {
  return `${anzahl} von ${grenzen.max_aufnahmen} Aufnahmen`;
}
