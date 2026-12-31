// Startseite: zeigt, was EStyle macht, statt es nur zu behaupten. Drei Szenen:
// Porträt (vier Messpunkte, dann die Farben), Augentest (zwei gleiche Farben) und Raumlicht
// (Lichtfoto als Rechenbeispiel). Alles läuft auf dem Gerät, nichts wird gesendet.

import { lichtfotoFarbe, raumlicht, unterLicht } from "./logik.js";

const $ = (id) => document.getElementById(id);
const warte = (ms) => new Promise((fertig) => setTimeout(fertig, ms));
const ruhig = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const STOFF = "#B9A999";
const WAND = "#D9CDBF";
const ZONEN = ["haare", "augen", "haut", "lippen"];

// Gezeichnete Beispiele, keine echten Personen. Merkmale und Farben stammen aus der Farbanalyse
// (estyle_vision 0.2.0: ColorDNAAnalyzer.from_measurements, build_color_recommendation) für genau
// diese Haut-, Augen-, Lippen- und Haarfarben. Wer Farben ändert, rechnet sie dort neu.
const BEISPIELE = Object.freeze([
  {
    haar: "lang",
    zonen: { haut: "#E9BE9C", augen: "#6E7F4A", lippen: "#C9705F", haare: "#A4572B" },
    merkmale: ["warm", "hell", "mittlerer Kontrast"],
    farben: [["Peach", "#F5B79A"], ["Pistazie", "#A8C686"], ["Vanille", "#F3E5AB"]],
  },
  {
    haar: "locken",
    zonen: { haut: "#7A4A32", augen: "#3B2417", lippen: "#8E4A46", haare: "#1E1715" },
    merkmale: ["tief", "mittlerer Kontrast", "Temperatur noch offen"],
    farben: [["Kastanie", "#6E2C22"], ["Navy", "#1B2A6B"], ["Pflaume", "#5B2A4A"]],
  },
  {
    haar: "kurz",
    zonen: { haut: "#E6C3BA", augen: "#6F8FB0", lippen: "#C4707E", haare: "#3A3336" },
    merkmale: ["kühl", "hell", "hoher Kontrast"],
    farben: [["Kornblumenblau", "#5072C8"], ["Bonbonrosa", "#F7A8C8"], ["Lagune", "#3FD0B0"]],
  },
]);

function porträt(beispiel) {
  const bild = $("portraet-vorlage").content.firstElementChild.cloneNode(true);
  färbe(bild, beispiel.zonen);
  bild.dataset.haar = beispiel.haar;
  return bild;
}

function färbe(bild, zonen) {
  for (const zone of ZONEN) bild.style.setProperty(`--${zone}`, zonen[zone]);
}

// --- Porträt -----------------------------------------------------------------------------

let lauf = 0; // jede neue Vorführung beendet die vorige

function zeigeFarben(beispiel, bis) {
  [...$("buehne-farben").children].forEach((feld, i) => {
    const [name, farbe] = beispiel.farben[i];
    feld.style.setProperty("--farbe", farbe);
    feld.lastElementChild.textContent = name;
    feld.classList.toggle("da", i < bis);
  });
}

async function führeVor(nummer) {
  const eigener = ++lauf;
  const vorbei = () => eigener !== lauf || $("start").hidden;
  const beispiel = BEISPIELE[nummer];
  const bühne = $("buehne");
  const bild = porträt(beispiel);
  $("buehne-bild").replaceChildren(bild);
  for (const knopf of $("buehne-wahl").children) {
    knopf.setAttribute("aria-pressed", String(Number(knopf.dataset.beispiel) === nummer));
  }
  for (const zone of ZONEN) {
    const messpunkt = bühne.querySelector(`[data-zone="${zone}"]`);
    messpunkt.style.setProperty("--farbe", beispiel.zonen[zone]);
    messpunkt.querySelector("small").textContent = beispiel.zonen[zone];
    messpunkt.classList.remove("da");
  }
  zeigeFarben(beispiel, 0);
  $("buehne-text").textContent = "Vier Bereiche, einzeln gemessen";
  bühne.dataset.phase = "messen";
  if (ruhig()) {
    for (const punkt of bühne.querySelectorAll(".messpunkt")) punkt.classList.add("da");
    zeigeFarben(beispiel, beispiel.farben.length);
    bild.style.setProperty("--stoff", beispiel.farben[0][1]);
    $("buehne-text").textContent = `Ergebnis: ${beispiel.merkmale.join(" · ")}`;
    bühne.dataset.phase = "fertig";
    return false;
  }
  await warte(500);
  for (const zone of ZONEN) {
    if (vorbei()) return false;
    bühne.querySelector(`[data-zone="${zone}"]`).classList.add("da");
    await warte(520);
  }
  if (vorbei()) return false;
  $("buehne-text").textContent = `Ergebnis: ${beispiel.merkmale.join(" · ")}`;
  bühne.dataset.phase = "fertig";
  await warte(900);
  for (let i = 0; i < beispiel.farben.length; i++) {
    if (vorbei()) return false;
    bild.style.setProperty("--stoff", beispiel.farben[i][1]);
    zeigeFarben(beispiel, i + 1);
    await warte(1150);
  }
  return !vorbei();
}

/** Zeigt die Beispiele einmal nacheinander und bleibt beim letzten stehen. */
async function führeAlleVor() {
  for (let i = 0; i < BEISPIELE.length; i++) {
    if (!(await führeVor(i))) return;
    const eigener = lauf;
    if (i < BEISPIELE.length - 1) await warte(1400);
    if (eigener !== lauf) return;
  }
}

// --- Augentest ---------------------------------------------------------------------------

function löseAugentest(antwort) {
  $("augentest").classList.add("geloest");
  for (const knopf of $("augentest-antworten").children) knopf.setAttribute("aria-pressed", String(knopf.dataset.antwort === antwort));
  $("augentest-titel").textContent = antwort === "gleich" ? "Stimmt. Beide sind gleich." : "Beide sind genau gleich.";
  $("augentest-text").textContent =
    "Dein Auge vergleicht jede Farbe mit ihrer Umgebung. Darum täuscht es sich, auch vor dem Spiegel. EStyle misst jede Farbe für sich.";
  $("augentest-loesung").hidden = false;
}

// --- Raumlicht ---------------------------------------------------------------------------

function zeigeRaumlicht() {
  const regler = $("licht-regler");
  const licht = raumlicht(Number(regler.value) / 100);
  const zonen = BEISPIELE[0].zonen;
  const mit = (rechne) => Object.fromEntries(ZONEN.map((zone) => [zone, rechne(zonen[zone])]));
  const foto = mit((farbe) => unterLicht(farbe, licht.farbe));
  const abgleich = mit((farbe) => lichtfotoFarbe(farbe, licht.farbe));
  // auch Kleidung und Wand nehmen im Foto die Farbe des Lichts an
  for (const [id, zonen, rechne] of [["licht-foto", foto, unterLicht], ["licht-lichtfoto", abgleich, lichtfotoFarbe]]) {
    färbe($(id).firstElementChild, zonen);
    $(id).firstElementChild.style.setProperty("--stoff", rechne(STOFF, licht.farbe));
    $(id).style.setProperty("--wand", rechne(WAND, licht.farbe));
  }
  $("licht-foto-wert").textContent = foto.haut;
  $("licht-lichtfoto-wert").textContent = abgleich.haut;
  $("licht-foto-wert").style.setProperty("--farbe", foto.haut);
  $("licht-lichtfoto-wert").style.setProperty("--farbe", abgleich.haut);
  $("licht-name").textContent = licht.name;
  regler.setAttribute("aria-valuetext", `${licht.name}. Haut im Foto ${foto.haut}, im Lichtfoto ${abgleich.haut}`);
}

// --- Aufbau ------------------------------------------------------------------------------

export function richteStartEin() {
  for (const knopf of $("buehne-wahl").children) {
    knopf.addEventListener("click", () => führeVor(Number(knopf.dataset.beispiel)));
  }
  for (const knopf of $("augentest-antworten").children) {
    knopf.addEventListener("click", () => löseAugentest(knopf.dataset.antwort));
  }
  for (const id of ["licht-foto", "licht-lichtfoto"]) $(id).append(porträt(BEISPIELE[0]));
  $("licht-regler").addEventListener("input", zeigeRaumlicht);
  zeigeRaumlicht();
  // Vorführung und Weg beginnen erst, wenn sie zu sehen sind (die Startseite ist oft verborgen)
  const beobachter = new IntersectionObserver(
    (einträge) => {
      for (const { isIntersecting, target } of einträge) {
        if (!isIntersecting) continue;
        beobachter.unobserve(target);
        if (target === $("buehne")) führeAlleVor();
        else target.classList.add("da");
      }
    },
    { threshold: 0.35 },
  );
  for (const ziel of [$("buehne"), ...document.querySelectorAll(".schritte > li")]) beobachter.observe(ziel);
}
