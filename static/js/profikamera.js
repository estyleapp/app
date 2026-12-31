// Kamera des Profi-Fotos: Frontkamera starten, Weißabgleich und Belichtung sperren (wo der Browser
// das erlaubt – meist Chrome auf Android, nicht Safari auf iOS), Bilder greifen und die gemittelten
// Farben von Gesicht und Rand messen. Bilder verlassen das Gerät hier nie.

export async function starteKamera(video) {
  const strom = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "user", width: { ideal: 1920 }, height: { ideal: 1440 } },
    audio: false,
  });
  video.srcObject = strom;
  await video.play().catch(() => {});
  return { strom, spur: strom.getVideoTracks()[0] };
}

export function stoppeKamera(strom) {
  if (strom) for (const spur of strom.getTracks()) spur.stop();
}

export function fähigkeiten(spur) {
  try {
    return spur.getCapabilities ? spur.getCapabilities() : {};
  } catch {
    return {};
  }
}

export function einstellungen(spur) {
  try {
    return spur.getSettings();
  } catch {
    return {};
  }
}

// Nur die für den Lichtabgleich wichtigen Werte (keine Geräte-IDs, kein Gerätename)
const FELDER = [
  "width", "height", "frameRate", "facingMode", "whiteBalanceMode", "colorTemperature",
  "exposureMode", "exposureTime", "exposureCompensation", "iso", "brightness",
];

export function auswahl(objekt) {
  const aus = {};
  for (const feld of FELDER) if (objekt && feld in objekt) aus[feld] = objekt[feld];
  return aus;
}

async function versuche(spur, feld, wert, extra) {
  try {
    await spur.applyConstraints({ advanced: [{ [feld]: wert, ...extra }] });
    return einstellungen(spur)[feld] === wert ? "gesperrt" : "fehlgeschlagen";
  } catch {
    return "fehlgeschlagen";
  }
}

// Weißabgleich auf feste Farbtemperatur (6500 K ≈ weißes Display): nur dann ist das Bild „nur
// Display-Licht" neutral. Chrome auf Android wählt die nächste Voreinstellung (6500 K → 6000 K);
// ein manueller Weißabgleich im Tageslicht-Bereich gilt deshalb als fest (wie capture/paket.py).
const KELVIN = 6500;
const TAGESLICHT = [5000, 7500];

export async function sperre(spur, { belichtung = true } = {}) {
  const cap = fähigkeiten(spur);
  const ergebnis = { weissabgleich: "nicht_unterstuetzt", weissabgleich_kelvin: null, belichtung: "nicht_unterstuetzt" };
  if (Array.isArray(cap.whiteBalanceMode) && cap.whiteBalanceMode.includes("manual")) {
    const ct = cap.colorTemperature;
    if (ct && typeof ct.min === "number" && typeof ct.max === "number") {
      const ziel = Math.min(ct.max, Math.max(ct.min, KELVIN));
      try {
        await spur.applyConstraints({ advanced: [{ whiteBalanceMode: "manual", colorTemperature: ziel }] });
        const s = einstellungen(spur);
        const k = s.colorTemperature || 0;
        const fest = s.whiteBalanceMode === "manual" && k >= TAGESLICHT[0] && k <= TAGESLICHT[1];
        ergebnis.weissabgleich = fest ? "fest" : "gesperrt";
        ergebnis.weissabgleich_kelvin = s.colorTemperature ?? null;
      } catch {
        ergebnis.weissabgleich = "fehlgeschlagen";
      }
    } else {
      ergebnis.weissabgleich = await versuche(spur, "whiteBalanceMode", "manual", {});
    }
  }
  if (Array.isArray(cap.exposureMode) && cap.exposureMode.includes("manual")) {
    if (!belichtung) {
      await löseBelichtung(spur);
      ergebnis.belichtung = "fehlgeschlagen";
      return ergebnis;
    }
    // Chrome merkt sich die Werte vom Kamerastart und frischt sie erst nach applyConstraints auf
    if (ergebnis.weissabgleich === "nicht_unterstuetzt") await löseBelichtung(spur);
    const jetzt = einstellungen(spur);
    const extra = {};
    if (cap.exposureTime && jetzt.exposureTime) extra.exposureTime = jetzt.exposureTime;
    if (cap.iso && jetzt.iso) extra.iso = jetzt.iso;
    ergebnis.belichtung = await versuche(spur, "exposureMode", "manual", extra);
  }
  return ergebnis;
}

/** Nur die Belichtung wieder freigeben, der Weißabgleich bleibt fest. */
export async function löseBelichtung(spur) {
  const cap = fähigkeiten(spur);
  if (!Array.isArray(cap.exposureMode) || !cap.exposureMode.includes("continuous")) return;
  try {
    await spur.applyConstraints({ advanced: [{ exposureMode: "continuous" }] });
  } catch {
    // bleibt gesperrt; die Prüfung des ersten Bildes fängt das ab
  }
}

export async function entsperre(spur) {
  const cap = fähigkeiten(spur);
  const frei = {};
  if (Array.isArray(cap.whiteBalanceMode) && cap.whiteBalanceMode.includes("continuous")) frei.whiteBalanceMode = "continuous";
  if (Array.isArray(cap.exposureMode) && cap.exposureMode.includes("continuous")) frei.exposureMode = "continuous";
  if (!Object.keys(frei).length) return;
  try {
    await spur.applyConstraints({ advanced: [frei] });
  } catch {
    // bleibt gesperrt bis zum Ende der Kamera
  }
}

// Längste Seite der gegriffenen Bilder. Verlustfrei in voller Kameraauflösung wird das Paket 15 bis
// 30 MB groß, und das Hochladen reißt im Mobilfunk leicht ab. Alle Bilder einer Folge sind gleich groß.
const MAX_KANTE = 1280;

// Ein Bild (ImageCapture.grabFrame, sonst aus dem Video), ungespiegelt und höchstens MAX_KANTE groß.
export async function bildGreifen(video, spur) {
  let quelle = video;
  let breite = video.videoWidth;
  let höhe = video.videoHeight;
  let bitmap = null;
  if ("ImageCapture" in window) {
    try {
      bitmap = await new window.ImageCapture(spur).grabFrame();
      quelle = bitmap;
      breite = bitmap.width;
      höhe = bitmap.height;
    } catch {
      bitmap = null;
    }
  }
  const maß = Math.min(1, MAX_KANTE / Math.max(breite, höhe));
  const leinwand = document.createElement("canvas");
  leinwand.width = Math.round(breite * maß);
  leinwand.height = Math.round(höhe * maß);
  const malen = leinwand.getContext("2d");
  malen.imageSmoothingQuality = "high";
  malen.drawImage(quelle, 0, 0, leinwand.width, leinwand.height);
  if (bitmap && bitmap.close) bitmap.close();
  return leinwand;
}

// Gemittelte Farbe (sRGB 0–255) im Gesichtsoval und im Randstreifen (oben, links, rechts). Der
// Rand bekommt vom Display kaum Licht: er zeigt, wie stark die Kamera-Automatik nachregelt.
const KLEIN = 96;
const OVAL = { x: 0.5, y: 0.45, rx: 0.2, ry: 0.27 };
const RAND = 0.08;
const messfläche = document.createElement("canvas");

export function mittelwerte(quelle, breite, höhe) {
  const w = KLEIN;
  const h = Math.max(1, Math.round((KLEIN * höhe) / breite));
  messfläche.width = w;
  messfläche.height = h;
  const malen = messfläche.getContext("2d", { willReadFrequently: true });
  malen.drawImage(quelle, 0, 0, w, h);
  const daten = malen.getImageData(0, 0, w, h).data;
  const gesicht = [0, 0, 0, 0];
  const rand = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = (x / w - OVAL.x) / OVAL.rx;
      const dy = (y / h - OVAL.y) / OVAL.ry;
      const amRand = (y / h < RAND || x / w < RAND || x / w > 1 - RAND) && y / h < 0.7;
      const ziel = dx * dx + dy * dy <= 1 ? gesicht : amRand ? rand : null;
      if (!ziel) continue;
      ziel[0] += daten[i];
      ziel[1] += daten[i + 1];
      ziel[2] += daten[i + 2];
      ziel[3] += 1;
    }
  }
  const mittel = (s) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]].map((v) => +v.toFixed(2)) : null);
  return { gesicht: mittel(gesicht), rand: mittel(rand) };
}

export async function alsPng(leinwand) {
  const blob = await new Promise((fertig) => leinwand.toBlob(fertig, "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}
