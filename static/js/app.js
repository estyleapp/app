// Steuerung der EStyle-App: Start, Einwilligung, Mappe mit Aufnahmen und Farbpass.
// Texte werden nie als HTML eingesetzt; alle Knoten entstehen über das DOM.

import { ApiFehler, api, gespeicherteMappe, merkeEmail, merkeMappe, vergissMappe } from "./api.js";
import {
  GRENZEN,
  anzahlText,
  aufnahmenKnopf,
  beschreibeFarbe,
  enthüllung,
  farbDetail,
  farbpassAnsicht,
  groß,
  kameraFehlerText,
  lädtNach,
  neuStarten,
  pruefeDatei,
  pruefeScan,
  teilweg,
  text,
  wegSchritt,
} from "./logik.js";
import { FarbScanner } from "./scanner.js";
import { richteStartEin } from "./start.js";
import { bildfolge, lichtHinweis, ohneFarblicht, packe, profiMetadaten, profiUrteil } from "./profi.js";
import {
  alsPng,
  auswahl,
  bildGreifen,
  einstellungen,
  entsperre,
  fähigkeiten,
  mittelwerte,
  sperre,
  starteKamera,
  stoppeKamera,
} from "./profikamera.js";

const $ = (id) => document.getElementById(id);
const ANSICHTEN = ["start", "einwilligung", "mappe"];
const TABS = Object.freeze({
  farbpass: "Farbpass",
  farben: "Farben",
  styling: "Styling",
  aufnahmen: "Aufnahmen",
  mehr: "Mehr",
});
const GRUPPEN = Object.freeze({
  kraft: "Nah am Gesicht getragen, unterstützen diese Farben deine natürliche Farbigkeit. Tippe eine Farbe an.",
  alltag: "Ruhige Grundfarben für größere Teile und jeden Tag.",
  vorsicht: "Kein Verbot. Hier stehen die Töne, die deiner Farbigkeit widersprechen, und was stattdessen wirkt.",
});
// SVG-Namensraum aus einem Symbol der Seite (keine Adresse im Programm)
const svgNamensraum = () => document.querySelector(".tab svg").namespaceURI;
const ABFRAGE_MS = 2500;
const MAX_MELDUNGEN = 6;
const ART = Object.freeze({ video: "Video", profi: "Lichtfoto" });
const PROFI_EINREGELN_MS = 1500; // Kamera regelt nach dem Start Belichtung und Weißabgleich ein
const PROFI_COUNTDOWN = 3;
const PREMIERE = "estyle-premiere"; // zuletzt enthüllter Farbpass, damit die Enthüllung einmal läuft
const MESSUNG_BILDER = 4;
const warte = (ms) => new Promise((fertig) => setTimeout(fertig, ms));

const zustand = {
  zugang: null,
  mappe: null,
  ansicht: null,
  grenzen: GRENZEN,
  fassung: null,
  vorschauen: new Map(),
  farbpassDateien: new Map(),
  ergebnisKennung: null,
  vorherArbeitet: false,
  hochladend: [],
  abfrage: null,
  installation: null,
  tab: "farbpass",
  gruppe: "kraft",
  look: 0,
  haarweg: 0,
  toast: null,
  scanner: null,
  scanTreffer: null,
  scanProbe: false,
};
const profi = { strom: null, spur: null, takt: null, paket: null, vorschau: null, läuft: false, start: null };

function el(tag, eigenschaften = {}, ...kinder) {
  const knoten = document.createElement(tag);
  for (const [name, wert] of Object.entries(eigenschaften)) {
    if (wert === undefined || wert === null || wert === false) continue;
    if (name === "klasse") knoten.className = wert;
    else if (name === "text") knoten.textContent = wert;
    else if (name.startsWith("--")) knoten.style.setProperty(name, wert);
    else if (name === "bei") for (const [art, f] of Object.entries(wert)) knoten.addEventListener(art, f);
    else knoten.setAttribute(name, wert === true ? "" : String(wert));
  }
  knoten.append(...kinder.filter((k) => k !== null && k !== undefined && k !== false));
  return knoten;
}

function zeige(name, fokus) {
  for (const ansicht of ANSICHTEN) $(ansicht).hidden = ansicht !== name;
  document.body.classList.toggle("app-modus", name === "mappe");
  window.scrollTo({ top: 0 });
  if (fokus) $(fokus).focus();
}

function wähleTab(name, { fokus = false } = {}) {
  if (!TABS[name]) return;
  const wechsel = () => {
    zustand.tab = name;
    for (const tab of document.querySelectorAll(".tab")) {
      const aktiv = tab.dataset.tab === name;
      tab.setAttribute("aria-selected", String(aktiv));
      tab.tabIndex = aktiv ? 0 : -1;
      $(tab.getAttribute("aria-controls")).hidden = !aktiv;
    }
    $("mappe-titel").textContent = TABS[name];
    history.replaceState(null, "", `#${name}`);
    window.scrollTo({ top: 0 });
    if (fokus) $(`tab-${name}`).focus();
  };
  if (document.startViewTransition && !document.hidden && zustand.tab !== name) {
    // Übersprungene Übergänge sind kein Fehler.
    const übergang = document.startViewTransition(wechsel);
    for (const versprechen of [übergang.ready, übergang.finished, übergang.updateCallbackDone]) {
      versprechen.catch(() => {});
    }
  } else wechsel();
}

function zeigeToast(meldung) {
  const toast = $("toast");
  toast.textContent = meldung;
  toast.hidden = false;
  clearTimeout(zustand.toast);
  zustand.toast = setTimeout(() => {
    toast.hidden = true;
  }, 2600);
}

function startHinweis(meldung) {
  const hinweis = $("start-hinweis");
  hinweis.textContent = meldung || "";
  hinweis.hidden = !meldung;
}

function melde(meldung) {
  const liste = $("meldungen");
  liste.prepend(el("li", { text: meldung }));
  while (liste.children.length > MAX_MELDUNGEN) liste.lastElementChild.remove();
}

function frage(titel, erklärung, jaText) {
  const dialog = $("frage");
  $("frage-titel").textContent = titel;
  $("frage-text").textContent = erklärung;
  $("frage-ja").textContent = jaText;
  dialog.returnValue = "";
  return new Promise((antwort) => {
    dialog.addEventListener("close", () => antwort(dialog.returnValue === "ja"), { once: true });
    dialog.showModal();
    $("frage-nein").focus();
  });
}

// --- Verbindung, Installation, Service Worker --------------------------------------------

function beobachteVerbindung() {
  const hinweis = $("offline");
  hinweis.textContent = text("offline");
  const aktualisiere = () => {
    hinweis.hidden = navigator.onLine;
  };
  window.addEventListener("online", () => {
    aktualisiere();
    if (zustand.zugang) ladeMappe();
  });
  window.addEventListener("offline", aktualisiere);
  aktualisiere();
}

function bieteInstallationAn() {
  const knöpfe = [...document.querySelectorAll("[data-installieren]")];
  const zeigeKnöpfe = (sichtbar) => {
    for (const knopf of knöpfe) knopf.hidden = !sichtbar;
  };
  window.addEventListener("beforeinstallprompt", (ereignis) => {
    ereignis.preventDefault();
    zustand.installation = ereignis;
    zeigeKnöpfe(true);
  });
  for (const knopf of knöpfe) {
    knopf.addEventListener("click", async () => {
      if (!zustand.installation) return;
      zustand.installation.prompt();
      await zustand.installation.userChoice;
      zustand.installation = null;
      zeigeKnöpfe(false);
    });
  }
  window.addEventListener("appinstalled", () => zeigeKnöpfe(false));
}

function registriereServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  const adresse = new URL("../sw.js", import.meta.url);
  navigator.serviceWorker.register(adresse, { scope: "/app/" }).catch(() => {});
}

// --- Start und Einwilligung --------------------------------------------------------------

async function zeigeEinwilligung() {
  zeige("einwilligung", "einwilligung-titel");
  const fehler = $("einwilligung-fehler");
  fehler.hidden = true;
  try {
    const einwilligung = await api.einwilligung();
    zustand.fassung = einwilligung.fassung;
    $("einwilligung-text").replaceChildren(...einwilligung.absaetze.map((absatz) => el("p", { text: absatz })));
  } catch (f) {
    fehler.textContent = f.message;
    fehler.hidden = false;
  }
}

async function legeMappeAn(ereignis) {
  ereignis.preventDefault();
  const fehler = $("einwilligung-fehler");
  const knopf = $("anlegen");
  if (!$("zustimmung").checked || !zustand.fassung) {
    fehler.textContent = "Bitte bestätige die Einwilligung.";
    fehler.hidden = false;
    return;
  }
  knopf.disabled = true;
  fehler.hidden = true;
  try {
    const antwort = await api.anlegen($("name").value.trim() || null, zustand.fassung);
    merkeMappe(antwort.mappe.id, antwort.zugang);
    zustand.zugang = { id: antwort.mappe.id, zugang: antwort.zugang };
    zustand.mappe = antwort.mappe;
    $("einwilligung-formular").reset();
    zeige("mappe");
    render();
    wähleTab("aufnahmen");
  } catch (f) {
    fehler.textContent = f.message;
    fehler.hidden = false;
    knopf.disabled = false;
  }
}

// --- Mappe -------------------------------------------------------------------------------

function vergiss() {
  clearTimeout(zustand.abfrage);
  vergissMappe();
  merkePremiere(null);
  history.replaceState(null, "", location.pathname);
  for (const eintrag of [...zustand.vorschauen.values(), ...zustand.farbpassDateien.values()]) {
    eintrag.then((wert) => wert && URL.revokeObjectURL(wert.url || wert));
  }
  Object.assign(zustand, {
    zugang: null,
    mappe: null,
    vorschauen: new Map(),
    farbpassDateien: new Map(),
    ergebnisKennung: null,
    vorherArbeitet: false,
    hochladend: [],
  });
  $("meldungen").replaceChildren();
}

function verschwunden() {
  vergiss();
  startHinweis(text("verschwunden"));
  zeige("start", "start-titel");
}

async function ladeMappe(fokus = false) {
  clearTimeout(zustand.abfrage);
  try {
    zustand.mappe = await api.mappe(zustand.zugang);
  } catch (f) {
    if (f instanceof ApiFehler && f.status === 404) return verschwunden();
    if (!zustand.mappe) {
      startHinweis(f.message);
      zeige("start");
    }
    zustand.abfrage = setTimeout(() => ladeMappe(), ABFRAGE_MS * 4);
    return;
  }
  if ($("mappe").hidden) {
    zeige("mappe");
    render(); // zuerst: legt fest, welche Tabs es gibt
    const gewünscht = location.hash.slice(1);
    const möglich = TABS[gewünscht] && !$(`tab-${gewünscht}`).hidden;
    wähleTab(möglich ? gewünscht : zustand.mappe.aufnahmen.length ? "farbpass" : "aufnahmen");
    if (fokus) $("mappe-titel").focus();
    return;
  }
  render();
}

function render() {
  const mappe = zustand.mappe;
  const ansicht = farbpassAnsicht(mappe);
  zustand.ansicht = ansicht;
  $("app-kicker").textContent = mappe.kundin ? `Farbpass für ${mappe.kundin}` : "Deine Farbpass-Mappe";
  const adresse = mappe.email || "";
  for (const id of ["email", "email-aufnahmen"]) {
    const feld = $(id);
    if (feld && document.activeElement !== feld) feld.value = adresse;
  }
  renderAufnahmen(mappe, ansicht);
  renderStand(ansicht);
  renderWeg(ansicht);
  renderErgebnis(ansicht);
  $("nachlegen").hidden = !lädtNach(mappe, zustand.grenzen);
  $("tab-farbpass").classList.toggle("punkt", ansicht.arbeitet || ansicht.zustand === "veraltet");
  clearTimeout(zustand.abfrage);
  if (ansicht.arbeitet) zustand.abfrage = setTimeout(() => ladeMappe(), ABFRAGE_MS);
  if (zustand.vorherArbeitet && !ansicht.arbeitet) {
    zeigeToast(ansicht.zustand === "fertig" ? "Dein Farbpass ist fertig." : ansicht.beschreibung);
    if (navigator.vibrate) navigator.vibrate(12);
    wähleTab("farbpass");
    if (ansicht.zustand === "fertig") $("farbwelt").focus({ preventScroll: true });
  }
  zustand.vorherArbeitet = ansicht.arbeitet;
  zeigePremiere(ansicht);
}

function renderWeg(ansicht) {
  const schritt = wegSchritt(ansicht);
  $("weg-leiste").hidden = schritt === 3;
  [...$("weg-leiste").children].forEach((punkt, i) => {
    punkt.classList.toggle("erledigt", i + 1 < schritt);
    if (i + 1 === schritt) punkt.setAttribute("aria-current", "step");
    else punkt.removeAttribute("aria-current");
  });
}

/** Während der Auswertung: die eigenen Aufnahmen und was mit ihnen geschieht. */
function renderMessung(arbeitet) {
  $("messung").hidden = !arbeitet;
  if (!arbeitet) return $("messung-bilder").replaceChildren();
  const ids = zustand.mappe.aufnahmen.slice(0, MESSUNG_BILDER).map((a) => a.id);
  if ($("messung-bilder").dataset.ids === ids.join() && $("messung-bilder").children.length) return;
  $("messung-bilder").dataset.ids = ids.join();
  $("messung-bilder").replaceChildren(
    ...ids.map((id, i) => {
      const bild = el("img", { alt: "", decoding: "async" });
      const platz = el("li", { "--i": String(i), hidden: true }, bild);
      vorschau(id).then((url) => {
        if (!url) return;
        bild.onload = () => (platz.hidden = false); // Videos haben keine Vorschau und bleiben weg
        bild.src = url;
      });
      return platz;
    }),
  );
}

// --- Enthüllung --------------------------------------------------------------------------

function premiereGesehen() {
  try {
    return localStorage.getItem(PREMIERE);
  } catch {
    return null;
  }
}

function merkePremiere(erstellt) {
  try {
    if (erstellt) localStorage.setItem(PREMIERE, erstellt);
    else localStorage.removeItem(PREMIERE);
  } catch {
    // Ohne Speicher läuft die Enthüllung beim nächsten Öffnen noch einmal.
  }
}

/** Beim ersten Öffnen eines neuen Farbpasses: erst die Messwerte, dann die Farben daraus. */
async function zeigePremiere(ansicht) {
  const dialog = $("premiere");
  if (dialog.open || document.hidden || zustand.tab !== "farbpass" || document.querySelector("dialog[open]")) return;
  const inhalt = enthüllung(ansicht);
  if (!inhalt || !ansicht.erstellt || premiereGesehen() === ansicht.erstellt) return;
  merkePremiere(ansicht.erstellt);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const vorbei = () => !dialog.open;
  dialog.dataset.phase = "messen";
  $("premiere-kicker").textContent = "An dir gemessen";
  $("premiere-titel").textContent =
    inhalt.töne > inhalt.zonen.length ? `${inhalt.töne} Farbtöne. Alle von dir.` : "Deine eigenen Töne.";
  $("premiere-wirkung").textContent = inhalt.wirkung;
  $("premiere-zonen").replaceChildren(
    ...inhalt.zonen.map((zone, i) => el("li", { "--i": String(i) }, ring(zone), el("span", { text: zone.zone }))),
  );
  $("premiere-farben").replaceChildren(...farbfächer(inhalt.farben));
  dialog.showModal();
  $("premiere-titel").focus({ preventScroll: true });
  await warte(1400 + inhalt.zonen.length * 450);
  if (vorbei()) return;
  dialog.dataset.phase = "farben";
  $("premiere-kicker").textContent = "Daraus entsteht";
  $("premiere-titel").textContent = inhalt.titel;
  if (navigator.vibrate) navigator.vibrate(12);
}

function farbfächer(farben) {
  const mitte = (farben.length - 1) / 2;
  const abstand = Math.min(30, 102 / Math.max(1, farben.length - 1)); // wenige Farben weiter auffächern
  return farben.map((f, i) =>
    el("span", { klasse: "blatt", "--farbe": f.farbe, "--i": String(i), "--winkel": `${(i - mitte) * abstand}deg` }),
  );
}

function vorschau(aufnahmeId) {
  if (!zustand.vorschauen.has(aufnahmeId)) {
    const pfad = `aufnahmen/${encodeURIComponent(aufnahmeId)}/vorschau`;
    zustand.vorschauen.set(aufnahmeId, api.blob(zustand.zugang, pfad).catch(() => null));
  }
  return zustand.vorschauen.get(aufnahmeId);
}

function kachel(aufnahme, nummer, gesperrt) {
  const bild = el("img", { alt: `Vorschau deiner Aufnahme ${nummer}`, decoding: "async" });
  vorschau(aufnahme.id).then((url) => {
    if (url) bild.src = url;
  });
  const eignung = aufnahme.eignung;
  return el(
    "li",
    { klasse: "aufnahme-eintrag" },
    el(
      "div",
      { klasse: "aufnahme" },
      bild,
      aufnahme.art !== "foto" ? el("span", { klasse: "art", text: ART[aufnahme.art] }) : null,
      el("button", {
        type: "button",
        klasse: "entfernen",
        "aria-label": `Aufnahme ${nummer} löschen`,
        disabled: gesperrt,
        text: "×",
        bei: { click: () => entferneAufnahme(aufnahme) },
      }),
    ),
    eignung
      ? el(
          "div",
          { klasse: eignung.balken === null ? "eignung verworfen" : "eignung" },
          el("p", { klasse: "eignung-stufe", text: eignung.stufe }),
          eignung.balken === null
            ? null
            : el("span", { klasse: "balken", "aria-hidden": "true" }, el("span", { "--anteil": String(eignung.balken) })),
          eignung.grund ? el("p", { klasse: "eignung-grund", text: eignung.grund }) : null,
        )
      : null,
  );
}

function renderAufnahmen(mappe, ansicht) {
  const aktuelle = new Set(mappe.aufnahmen.map((a) => a.id));
  for (const [id, adresse] of zustand.vorschauen) {
    if (!aktuelle.has(id)) {
      adresse.then((url) => url && URL.revokeObjectURL(url));
      zustand.vorschauen.delete(id);
    }
  }
  const gesperrt = ansicht.arbeitet || zustand.hochladend.length > 0;
  $("aufnahmen").replaceChildren(
    ...mappe.aufnahmen.map((a, i) => kachel(a, i + 1, gesperrt)),
    ...zustand.hochladend,
  );
  $("anzahl").textContent = anzahlText(mappe.aufnahmen.length, zustand.grenzen);
  const voll = mappe.aufnahmen.length >= zustand.grenzen.max_aufnahmen;
  for (const id of ["dateiwahl", "kamera"]) $(id).disabled = voll || ansicht.arbeitet;
  const knopf = aufnahmenKnopf(ansicht.zustand);
  const weiter = $("zum-farbpass");
  weiter.hidden = mappe.aufnahmen.length === 0;
  weiter.textContent = knopf.text;
  weiter.dataset.aktion = knopf.aktion;
  weiter.disabled = !knopf.aktiv || zustand.hochladend.length > 0;
  $("aufnahmen-hinweis").hidden = !mappe.aufnahmen.some((a) => a.eignung);
}

function renderStand(ansicht) {
  $("stand").hidden = ansicht.zustand === "fertig";
  $("stand-text").textContent = ansicht.beschreibung;
  $("warteanimation").hidden = !ansicht.arbeitet;
  $("warteanimation").classList.add("wartet");
  renderMessung(ansicht.arbeitet);
  $("warteanimation").style.setProperty("--anteil", "1");
  $("stand-zusatz").hidden = !ansicht.arbeitet;
  $("stand-zusatz").textContent = "Das dauert meist wenige Minuten.";
  const knopf = $("farbpass-knopf");
  knopf.hidden = !ansicht.knopf.sichtbar;
  knopf.textContent = ansicht.knopf.text;
  knopf.disabled = !ansicht.knopf.aktiv || zustand.hochladend.length > 0;
  $("retake").hidden = !(ansicht.retake && ansicht.zustand === "retake");
  $("retake-liste").replaceChildren(...ansicht.gründe.map((grund) => el("li", { text: grund })));
  const postSichtbar = ansicht.knopf.sichtbar && ansicht.zustand !== "leer";
  for (const id of ["benachrichtigung", "benachrichtigung-aufnahmen"]) $(id).hidden = !postSichtbar;
}

// --- Ergebnis ----------------------------------------------------------------------------

function farbpassDatei(pfad) {
  if (!zustand.farbpassDateien.has(pfad)) {
    const eintrag = api
      .datei(zustand.zugang, `farbpass/dateien/${pfad}`)
      .then((blob) => ({ blob, url: URL.createObjectURL(blob) }))
      .catch(() => null);
    zustand.farbpassDateien.set(pfad, eintrag);
  }
  return zustand.farbpassDateien.get(pfad);
}

const punkt = (farbe, klein = false) =>
  el("span", { klasse: klein ? "punkt-farbe klein" : "punkt-farbe", "--farbe": farbe || undefined, "aria-hidden": "true" });

function textBlock(titel, zeile) {
  return el("span", {}, el("span", { klasse: "liste-titel", text: titel }), zeile ? el("span", { klasse: "liste-text", text: zeile }) : null);
}

function segment(container, einträge, aktiv, wähle) {
  container.replaceChildren(
    ...einträge.map((titel, index) =>
      el("button", {
        type: "button",
        "aria-pressed": String(index === aktiv),
        text: titel,
        bei: { click: () => wähle(index) },
      }),
    ),
  );
  container.hidden = einträge.length < 2;
}

function renderErgebnis(ansicht) {
  const sichtbar = Boolean(ansicht.titel);
  $("ergebnis").hidden = !sichtbar;
  for (const [leer, inhalt] of [
    ["farben-leer", "farben-inhalt"],
    ["styling-leer", "styling-inhalt"],
    ["mehr-leer", "mehr-inhalt"],
  ]) {
    $(leer).hidden = sichtbar;
    $(inhalt).hidden = !sichtbar;
  }
  // Farben und Styling erscheinen erst, wenn es etwas zu sehen gibt
  for (const name of ["farben", "styling"]) $(`tab-${name}`).hidden = !sichtbar;
  if ($(`tab-${zustand.tab}`).hidden) wähleTab(zustand.mappe.aufnahmen.length ? "farbpass" : "aufnahmen");
  if (!sichtbar) {
    zustand.ergebnisKennung = null;
    return;
  }
  $("veraltet").hidden = ansicht.zustand === "fertig";
  if (zustand.ergebnisKennung === ansicht.erstellt) return;
  zustand.ergebnisKennung = ansicht.erstellt;
  for (const eintrag of zustand.farbpassDateien.values()) eintrag.then((wert) => wert && URL.revokeObjectURL(wert.url));
  zustand.farbpassDateien = new Map();
  zustand.look = 0;
  zustand.haarweg = 0;

  $("farbwelt").textContent = ansicht.titel;
  $("wirkung").textContent = ansicht.wirkung || "";
  $("held-kicker").textContent = ansicht.erstellt
    ? `Dein Farbpass · ${new Date(ansicht.erstellt).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric" })}`
    : "Dein Farbpass";
  $("held-bild").replaceChildren(...(ansicht.porträt ? [bild(ansicht.porträt, "")] : []));
  $("held-bild").hidden = !ansicht.porträt;
  $("farbreihe").replaceChildren(...farbfächer(ansicht.kraftfarben.filter((f) => f.farbe).slice(0, 7)));
  renderQualität(ansicht.qualität);
  $("achsen").replaceChildren(...ansicht.achsen.map(achsenZeile));
  $("achsen").closest("section").hidden = ansicht.achsen.length === 0;
  $("zonen-kicker").textContent = ansicht.basisBilder > 1 ? `Gemessen auf ${ansicht.basisBilder} Bildern` : "Gemessen";
  $("zonen").replaceChildren(...ansicht.zonen.map(zonenKarte));
  $("zonen").closest("section").hidden = ansicht.zonen.length === 0;
  renderVertrauen(ansicht);
  $("warum-text").textContent = ansicht.erklärung || "";
  const begründet = ansicht.kraftfarben.filter((f) => f.farbe && f.begründung).slice(0, 3);
  $("ableitung").replaceChildren(
    ...begründet.map((f) =>
      el(
        "li",
        {},
        el("button", { type: "button", klasse: "ableitung-knopf", bei: { click: () => öffneFarbblatt(f) } }, punkt(f.farbe), textBlock(f.name, f.begründung)),
      ),
    ),
  );
  $("warum-karte").hidden = !ansicht.erklärung && !begründet.length;
  renderFarben(ansicht);
  renderStyling(ansicht);
  renderMehr(ansicht);
}

function bild(pfad, alt, klasse) {
  const knoten = el("img", { alt, decoding: "async", klasse });
  farbpassDatei(pfad).then((wert) => {
    if (wert) knoten.src = wert.url;
  });
  return knoten;
}

function renderQualität(q) {
  $("qualitaet").hidden = !q;
  $("gate-karte-titel").closest("section").hidden = !q;
  if (!q) return;
  $("gate-segmente").replaceChildren(
    ...q.merkmale.map((m, i) => el("span", { klasse: m.sicher ? "voll" : "", "--i": String(i) })),
  );
  $("gate-titel").textContent = q.titel;
  $("gate-liste").replaceChildren(
    ...q.merkmale.map((m) =>
      el(
        "li",
        { klasse: m.sicher ? "gate-zeile sicher" : m.neueAufnahme ? "gate-zeile neu" : "gate-zeile offen" },
        el("span", { klasse: "gate-symbol", "aria-hidden": "true" }),
        el("span", { klasse: "gate-merkmal", text: m.merkmal }),
        el("span", { klasse: "gate-status", text: m.status }),
      ),
    ),
  );
  $("gate-handlung").textContent = q.handlung;
  $("gate-schritt").hidden = !q.handlung;
}

function skalaVerlauf(achse) {
  const farben = achse.skala;
  if (!achse.blöcke) return `linear-gradient(90deg, ${farben.join(", ")})`;
  const teil = 100 / farben.length;
  return `linear-gradient(90deg, ${farben.map((f, i) => `${f} ${i * teil}% ${(i + 1) * teil}%`).join(", ")})`;
}

function achsenZeile(achse) {
  return el(
    "li",
    { klasse: achse.offen ? "achse offen" : "achse" },
    el(
      "div",
      { klasse: "achse-kopf" },
      el("span", { klasse: "achse-name", text: achse.achse }),
      achse.marke && !achse.offen ? el("span", { klasse: "etikett", text: achse.marke }) : null,
    ),
    el("p", { klasse: "achse-wert", text: achse.offen ? "Noch offen" : groß(achse.wert) }),
    el("p", { klasse: "achse-bedeutung", text: achse.bedeutung }),
    el(
      "div",
      { klasse: "skala", "--skala": achse.skala.length ? skalaVerlauf(achse) : undefined, "aria-hidden": "true" },
      achse.position === null ? null : el("span", { klasse: "skala-punkt", "--pos": String(achse.position) }),
    ),
    el("div", { klasse: "skala-enden", "aria-hidden": "true" }, el("span", { text: achse.enden[0] }), el("span", { text: achse.enden[1] })),
  );
}

const SPALT = 0.8; // Prozent zwischen zwei Tönen des Rings

function ringVerlauf(spektrum) {
  const teile = [];
  let lage = 0;
  spektrum.forEach((ton, i) => {
    const ende = i === spektrum.length - 1 ? 100 : lage + ton.anteil * 100;
    teile.push(`${ton.farbe} ${lage + (i ? SPALT / 2 : 0)}% ${ende - (i < spektrum.length - 1 ? SPALT / 2 : 0)}%`);
    if (i < spektrum.length - 1) teile.push(`transparent ${ende - SPALT / 2}% ${ende + SPALT / 2}%`);
    lage = ende;
  });
  return `conic-gradient(from -90deg, ${teile.join(", ")})`;
}

function ring(zone, klein = false) {
  return el("span", {
    klasse: klein ? "ring klein" : "ring",
    "--ring": zone.spektrum.length ? ringVerlauf(zone.spektrum) : undefined,
    "--kern": zone.farbe || undefined,
    "aria-hidden": "true",
  });
}

function zonenKarte(zone) {
  const anteile = zone.spektrum.length
    ? el(
        "div",
        { klasse: "spektrum", "aria-hidden": "true" },
        ...zone.spektrum.map((ton) =>
          el(
            "span",
            { klasse: "spektrum-ton", "--farbe": ton.farbe, "--anteil": String(ton.anteil) },
            ton.anteil >= 0.24 ? el("span", { klasse: "spektrum-anteil", text: `${Math.round(ton.anteil * 100)} %` }) : null,
          ),
        ),
      )
    : null;
  return el(
    "li",
    { klasse: zone.sicher ? "zone" : "zone unsicher" },
    ring(zone),
    el("h3", { klasse: "zone-titel", text: zone.zone }),
    el("p", { klasse: zone.sicher ? "zone-text leise" : "zone-text etikett", text: zone.text }),
    anteile,
    zone.beschriftung ? el("p", { klasse: "zone-beschriftung leise", text: zone.beschriftung }) : null,
  );
}

function renderVertrauen(ansicht) {
  const v = ansicht.vertrauen;
  $("vertrauen").hidden = !v;
  if (!v) return;
  $("vertrauen-titel").textContent = v.titel;
  $("vertrauen-text").textContent = v.text;
  $("jahreszeiten").replaceChildren(
    ...v.jahreszeiten.map((j) =>
      el(
        "li",
        { klasse: "jahreszeit" },
        el("span", { klasse: "jahreszeit-name", text: j.name }),
        el("span", { klasse: "jahreszeit-farben", "aria-hidden": "true" }, ...j.farben.map((f) => el("span", { "--farbe": f }))),
      ),
    ),
  );
  $("vertrauen-punkte").replaceChildren(
    el(
      "li",
      { klasse: "eigene-farben" },
      el("span", { klasse: "liste-titel", text: "Deine gemessenen Farben" }),
      el("span", { klasse: "mini-ringe" }, ...ansicht.zonen.filter((z) => z.spektrum.length).map((z) => el("span", { klasse: "mini-ring" }, ring(z, true), el("span", { text: z.zone })))),
    ),
    ...v.punkte.map((p) => el("li", {}, el("span", { klasse: "liste-titel", text: p.titel }), el("span", { klasse: "liste-text", text: p.text }))),
  );
}

// --- Farben ------------------------------------------------------------------------------

function farbkachel(farbe, index) {
  return el(
    "li",
    {},
    el(
      "button",
      {
        type: "button",
        klasse: "farbkachel",
        "--i": String(index),
        "aria-label": `${farbe.name}${farbe.farbsprache ? `, ${farbe.farbsprache}` : ""}${farbe.vorläufig ? ", vorläufig" : ""}, Details ansehen`,
        bei: { click: () => öffneFarbblatt(farbe) },
      },
      el("span", { klasse: "muster", "--farbe": farbe.farbe || undefined, "aria-hidden": "true" }),
      el(
        "span",
        { klasse: "farbkachel-text" },
        el("span", { klasse: "farbe-name", text: farbe.name }),
        farbe.farbsprache ? el("span", { klasse: "farbe-steht leise", text: farbe.farbsprache }) : null,
        farbe.abstufungen.length
          ? el("span", { klasse: "stufen", "aria-hidden": "true" }, ...farbe.abstufungen.map((s) => el("span", { "--farbe": s.farbe })))
          : null,
        farbe.vorläufig ? el("span", { klasse: "entwurfsmarke", text: "vorläufig" }) : null,
      ),
    ),
  );
}

function renderFarben(ansicht) {
  const gruppen = { kraft: ansicht.kraftfarben, alltag: ansicht.alltag };
  for (const knopf of $("farbgruppen").children) {
    const gruppe = knopf.dataset.gruppe;
    knopf.hidden = gruppe === "vorsicht" ? !ansicht.vorsicht.titel : !gruppen[gruppe].length;
    knopf.setAttribute("aria-pressed", String(gruppe === zustand.gruppe));
  }
  $("gruppen-text").textContent = GRUPPEN[zustand.gruppe];
  const vorsicht = zustand.gruppe === "vorsicht";
  $("farbraster").hidden = vorsicht;
  $("vorsicht").hidden = !vorsicht;
  renderAnprobe(ansicht, zustand.gruppe === "kraft");
  if (!vorsicht) {
    $("farbraster").replaceChildren(...(gruppen[zustand.gruppe] || []).map(farbkachel));
    return;
  }
  const v = ansicht.vorsicht;
  $("vorsicht").dataset.art = v.art;
  $("vorsicht-titel").textContent = v.titel;
  $("vorsicht-text").textContent = v.text;
  $("tausch-liste").replaceChildren(
    ...v.farben.map((f, i) =>
      el(
        "li",
        { klasse: "tausch", "--i": String(i) },
        el(
          "div",
          { klasse: "tausch-paar" },
          el("span", { klasse: "tausch-seite statt" }, el("span", { klasse: "punkt-farbe", "--farbe": f.farbe || undefined }), el("span", { klasse: "kicker", text: "Statt" }), el("span", { klasse: "farbe-name", text: f.name })),
          el("span", { klasse: "tausch-pfeil", "aria-hidden": "true", text: "→" }),
          el("span", { klasse: "tausch-seite lieber" }, el("span", { klasse: "punkt-farbe gross", "--farbe": f.alternative.farbe || undefined }), el("span", { klasse: "kicker", text: "Lieber" }), el("span", { klasse: "farbe-name", text: f.alternative.name })),
        ),
        f.warum ? el("p", { klasse: "tausch-grund leise", text: `Warum: ${f.warum}` }) : null,
      ),
    ),
  );
  $("vorsicht-punkte").replaceChildren(...v.punkte.map((p) => el("li", { text: p })));
}

function wähleGruppe(gruppe) {
  zustand.gruppe = gruppe;
  renderFarben(zustand.ansicht);
}

function anprobeKarte(titel, bildPfad, alt, farbe, i) {
  const kraft = farbe && zustand.ansicht.kraftfarben.find((f) => f.name === farbe.name);
  const inhalt = [
    el("span", { klasse: "anprobe-bild" }, bild(bildPfad, alt)),
    el(
      "span",
      { klasse: "anprobe-text" },
      farbe ? el("span", { klasse: "punkt-farbe", "--farbe": farbe.farbe, "aria-hidden": "true" }) : null,
      el(
        "span",
        {},
        el("span", { klasse: farbe ? "farbe-name" : "kicker", text: titel }),
        farbe && farbe.farbsprache ? el("span", { klasse: "liste-text", text: farbe.farbsprache }) : null,
      ),
    ),
  ];
  return el(
    "li",
    { klasse: farbe ? "anprobe-karte" : "anprobe-karte eigen", "--i": String(i) },
    kraft
      ? el("button", { type: "button", klasse: "anprobe-knopf", "aria-label": `${farbe.name} an dir, Details ansehen`, bei: { click: () => öffneFarbblatt(kraft) } }, ...inhalt)
      : el("div", { klasse: "anprobe-knopf" }, ...inhalt),
  );
}

function renderAnprobe(ansicht, sichtbar) {
  const a = ansicht.anprobe;
  $("anprobe").hidden = !a || !sichtbar;
  if (!a || !sichtbar) return;
  $("anprobe-text").textContent = a.text;
  $("anprobe-hinweis").textContent = a.hinweis;
  $("anprobe-reihe").replaceChildren(
    anprobeKarte(a.ohne.titel, a.ohne.bild, `${a.ohne.titel}, unverändert`, null, 0),
    ...a.farben.map((f, i) => anprobeKarte(f.name, f.bild, `Dein Foto in ${f.name}`, f, i + 1)),
  );
}

// --- Farb-Scanner ------------------------------------------------------------------------

function zeigeScan(messung) {
  const ansicht = zustand.ansicht;
  $("scanner").style.setProperty("--gemessen", messung.farbe || "transparent");
  $("scan-farbe").style.setProperty("--farbe", messung.farbe || "");
  if (!messung.farbe) {
    $("scanner-titel").textContent = messung.hinweis;
    $("scan-treffer").style.removeProperty("--farbe");
    $("scan-text").textContent = "";
    zustand.scanTreffer = null;
    return;
  }
  if (zustand.scanProbe) {
    $("scanner-titel").textContent = beschreibeFarbe(messung.farbe).text;
    $("scan-text").textContent = `Gemessen ${messung.farbe}`;
    $("scan-hinweis").textContent = `So misst EStyle später auch deine Haut, Augen, Lippen und Haare. ${text("annäherung")}`;
    return;
  }
  const prüfung = pruefeScan(messung.farbe, ansicht.kraftfarben, ansicht.alltag);
  $("scanner").dataset.stufe = prüfung.stufe || "";
  $("scanner-titel").textContent = prüfung.text;
  $("scan-treffer").style.setProperty("--farbe", prüfung.nächste ? prüfung.nächste.farbe : "");
  $("scan-text").textContent = prüfung.nächste
    ? `Gemessen ${messung.farbe} · ${prüfung.stufe === "fremd" ? "am nächsten" : "deine Farbe"} ${prüfung.nächste.name}`
    : "";
  $("scan-hinweis").textContent = prüfung.hinweis;
  const treffer = `${prüfung.stufe}:${prüfung.nächste && prüfung.nächste.name}`;
  if (treffer !== zustand.scanTreffer && prüfung.stufe === "passt" && navigator.vibrate) navigator.vibrate(10);
  zustand.scanTreffer = treffer;
}

/** „probe": auf der Startseite, ohne Farbpass; beschreibt die Farbe, statt sie zu vergleichen. */
async function öffneScanner({ probe = false } = {}) {
  const dialog = $("scanner");
  zustand.scanProbe = probe;
  dialog.dataset.stufe = "";
  dialog.classList.toggle("nur-messen", probe);
  dialog.style.removeProperty("--gemessen");
  $("scan-farbe").style.removeProperty("--farbe");
  $("scanner-titel").textContent = "Richte den Kreis auf eine einfarbige Stelle.";
  $("scan-text").textContent = "";
  $("scan-hinweis").textContent = "";
  $("scan-halten").textContent = "Festhalten";
  $("scan-halten").hidden = false;
  beendeScan();
  dialog.showModal();
  zustand.scanner = new FarbScanner({
    video: $("scanner-video"),
    beiMessung: zeigeScan,
    beiFehler: (name) => {
      $("scanner-titel").textContent = kameraFehlerText(name);
      $("scan-halten").hidden = true;
    },
  });
  await zustand.scanner.start();
}

function beendeScan() {
  if (zustand.scanner) zustand.scanner.stop();
  zustand.scanner = null;
}

function schließeScanner() {
  beendeScan();
  const dialog = $("scanner");
  if (dialog.open) dialog.close();
}

function halteScan() {
  if (!zustand.scanner) return;
  const pausiert = !zustand.scanner.pausiert;
  zustand.scanner.halte(pausiert);
  $("scan-halten").textContent = pausiert ? "Weiter scannen" : "Festhalten";
}

// --- Profi-Foto --------------------------------------------------------------------------

function zeigeProfiStart() {
  profi.start ??= { titel: $("profi-titel").textContent, text: $("profi-text").textContent };
  $("profi-titel").textContent = profi.start.titel;
  $("profi-text").textContent = profi.start.text;
  for (const id of ["profi-tipps", "profi-farblicht", "profi-video", "profi-oval", "profi-licht", "profi-start"]) $(id).hidden = false;
  for (const id of ["profi-ergebnis", "profi-nehmen", "profi-nochmal", "profi-countdown"]) $(id).hidden = true;
  $("profi-start").textContent = "Aufnahme starten";
  profi.paket = null;
  aktualisiereProfiStart();
}

function aktualisiereProfiStart() {
  $("profi-start").disabled = !profi.spur || profi.läuft;
}

async function öffneProfi() {
  if (zustand.mappe && zustand.mappe.aufnahmen.length >= zustand.grenzen.max_aufnahmen) {
    melde(text("voll"));
    return;
  }
  const dialog = $("profi");
  zeigeProfiStart();
  dialog.showModal();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    profiFehler(window.isSecureContext ? "NotFoundError" : "SecurityError");
    return;
  }
  try {
    const { strom, spur } = await starteKamera($("profi-video"));
    if (!dialog.open) {
      stoppeKamera(strom);
      return;
    }
    Object.assign(profi, { strom, spur });
  } catch (f) {
    if (dialog.open) profiFehler(f.name);
    return;
  }
  aktualisiereProfiStart();
  starteProfiLicht();
}

function profiFehler(name) {
  $("profi-titel").textContent = kameraFehlerText(name);
  $("profi-text").textContent = "";
  $("profi-start").hidden = true;
  $("profi-licht").hidden = true;
  $("profi-farblicht").hidden = true;
}

function starteProfiLicht() {
  clearInterval(profi.takt);
  const video = $("profi-video");
  profi.takt = setInterval(() => {
    if (!video.videoWidth || profi.läuft) return;
    const hinweis = lichtHinweis(mittelwerte(video, video.videoWidth, video.videoHeight).gesicht);
    $("profi-licht").textContent = hinweis.text;
    $("profi-licht").dataset.gut = String(hinweis.gut);
  }, 300);
}

function beendeProfi() {
  clearInterval(profi.takt);
  profi.takt = null;
  stoppeKamera(profi.strom);
  profi.strom = null;
  profi.spur = null;
  $("profi-video").srcObject = null;
  $("profi-blitz").hidden = true;
}

function schließeProfi(erzwingen = false) {
  if (profi.läuft && !erzwingen) return;
  beendeProfi();
  if (profi.vorschau) URL.revokeObjectURL(profi.vorschau);
  profi.vorschau = null;
  $("profi-ergebnis").removeAttribute("src");
  const dialog = $("profi");
  if (dialog.open) dialog.close();
}

async function zähleHerunter() {
  const feld = $("profi-countdown");
  feld.hidden = false;
  for (let n = PROFI_COUNTDOWN; n > 0; n--) {
    feld.textContent = String(n);
    await warte(1000);
  }
  feld.hidden = true;
}

async function greifeProfi(rolle, licht, beginn) {
  const leinwand = await bildGreifen($("profi-video"), profi.spur);
  return {
    leinwand,
    rolle,
    zeit_ms: Math.round(performance.now() - beginn),
    breite: leinwand.width,
    hoehe: leinwand.height,
    displayfarbe: licht,
    einstellungen: auswahl(einstellungen(profi.spur)),
  };
}

// Bildfolge wie in der Aufnahme-App: Umgebung bei schwarzem Display, zweimal weißes Display,
// auf Wunsch Rot, Grün und Blau mit Umgebungsbild davor, zuletzt wieder Umgebung.
async function nimmProfiAuf() {
  if (profi.läuft || !profi.spur) return;
  profi.läuft = true;
  const knopf = $("profi-start");
  const blitz = $("profi-blitz");
  const folge = bildfolge($("profi-farben").checked);
  knopf.disabled = true;
  knopf.textContent = "Bitte still halten …";
  $("profi-tipps").hidden = true;
  $("profi-farblicht").hidden = true;
  let wachhalten = null;
  try {
    wachhalten = navigator.wakeLock ? await navigator.wakeLock.request("screen") : null;
  } catch {
    wachhalten = null;
  }
  try {
    await zähleHerunter();
    await warte(Math.max(0, PROFI_EINREGELN_MS - ($("profi-video").currentTime || 0) * 1000));
    const fähig = auswahl(fähigkeiten(profi.spur));
    const vorher = auswahl(einstellungen(profi.spur));
    const gesperrt = await sperre(profi.spur);
    const bilder = [];
    blitz.style.setProperty("--blitz", folge[0].licht);
    blitz.hidden = false;
    const beginn = performance.now();
    for (const phase of folge) {
      blitz.style.setProperty("--blitz", phase.licht);
      const anfang = performance.now();
      for (const schritt of phase.bilder) {
        await warte(Math.max(0, anfang + schritt.nach - performance.now()));
        bilder.push(await greifeProfi(schritt.rolle, phase.licht, beginn));
      }
      await warte(Math.max(0, anfang + phase.ms - performance.now()));
    }
    blitz.hidden = true;
    await entsperre(profi.spur);
    // erst nach der Folge messen, damit die Bilder auf langsamen Geräten nicht auseinanderliegen
    for (const b of bilder) {
      const { gesicht, rand } = mittelwerte(b.leinwand, b.breite, b.hoehe);
      b.mittel_rgb_gesicht = gesicht;
      b.mittel_rgb_rand = rand;
    }
    await zeigeProfiErgebnis(bilder, gesperrt, fähig, vorher);
  } catch {
    blitz.hidden = true;
    $("profi-countdown").hidden = true;
    $("profi-titel").textContent = "Das hat nicht geklappt.";
    $("profi-text").textContent = text("allgemein");
  } finally {
    if (wachhalten && wachhalten.release) wachhalten.release();
    profi.läuft = false;
    knopf.textContent = "Aufnahme starten";
    aktualisiereProfiStart();
  }
}

async function zeigeProfiErgebnis(bilder, gesperrt, fähig, vorher) {
  const erstellt = new Date().toISOString();
  const pngs = [];
  for (const b of bilder) pngs.push(await alsPng(b.leinwand));
  const packeBilder = (auswahlBilder) => {
    const urteil = profiUrteil(auswahlBilder, gesperrt);
    const metadaten = profiMetadaten({
      erstellt,
      sperre: gesperrt,
      fähigkeiten: fähig,
      einstellungenStart: vorher,
      bilder: auswahlBilder,
      urteil,
    });
    return { urteil, zip: packe(metadaten, pngs.slice(0, auswahlBilder.length)) };
  };
  let { urteil, zip } = packeBilder(bilder);
  // Mit Farblicht wird das Paket groß: lieber ohne die Farbbilder als gar nicht übernehmen
  if (!pruefeDatei(zip, zustand.grenzen).geeignet) ({ urteil, zip } = packeBilder(ohneFarblicht(bilder)));
  const stempel = erstellt.replace(/[-:]/g, "").slice(0, 15);
  profi.paket = new File([zip], `estyle-lichtfoto-${stempel}.zip`, { type: "application/zip" });
  const umgebung = bilder.find((b) => b.rolle === "umgebung");
  const vorschau = await new Promise((fertig) => umgebung.leinwand.toBlob(fertig, "image/jpeg", 0.85));
  profi.paket.vorschau = vorschau; // Kachel in der Mappe; ein ZIP zeigt der Browser nicht an
  if (profi.vorschau) URL.revokeObjectURL(profi.vorschau);
  profi.vorschau = URL.createObjectURL(vorschau);
  clearInterval(profi.takt);
  $("profi-ergebnis").src = profi.vorschau;
  for (const id of ["profi-ergebnis", "profi-nehmen", "profi-nochmal"]) $(id).hidden = false;
  for (const id of ["profi-video", "profi-oval", "profi-licht", "profi-start"]) $(id).hidden = true;
  $("profi-titel").textContent = urteil.titel;
  $("profi-text").textContent = urteil.text;
  $("profi-nehmen").textContent = urteil.gut ? "Übernehmen" : "Trotzdem übernehmen";
  $("profi-nehmen").className = urteil.gut ? "haupt-hell" : "knopf";
  $("profi-nochmal").className = urteil.gut ? "knopf" : "haupt-hell";
  $(urteil.gut ? "profi-nehmen" : "profi-nochmal").focus();
}

function nochmalProfi() {
  zeigeProfiStart();
  starteProfiLicht();
}

async function übernimmProfi() {
  const datei = profi.paket;
  if (!datei) return;
  schließeProfi();
  await nimmDateien([datei]);
}

function öffneFarbblatt(farbe) {
  const blatt = farbDetail(farbe);
  $("blatt-farbe").style.setProperty("--farbe", blatt.farbe || "");
  $("blatt-titel").textContent = blatt.titel;
  $("blatt-steht").textContent = blatt.farbsprache || "";
  $("blatt-steht").hidden = !blatt.farbsprache;
  $("blatt-einsatz").textContent = blatt.einsatz || "";
  $("blatt-wirkung").textContent = blatt.wirkung || "";
  $("blatt-grund").textContent = blatt.begründung || "";
  $("blatt-anprobe").hidden = !blatt.anprobe;
  $("blatt-anprobe-bild").replaceChildren(...(blatt.anprobe ? [bild(blatt.anprobe, `Dein Foto in ${blatt.titel}`)] : []));
  $("blatt-farbsprache").textContent = blatt.farbsprache;
  $("blatt-stufen").replaceChildren(
    ...blatt.abstufungen.map((stufe) =>
      el("li", {}, el("span", { klasse: "muster", "--farbe": stufe.farbe, "aria-hidden": "true" }), el("span", { text: stufe.stufe })),
    ),
  );
  $("blatt-stufen").previousElementSibling.hidden = blatt.abstufungen.length === 0;
  $("blatt-kombinationen").replaceChildren(
    ...blatt.kombinationen.map((k) =>
      el("li", {}, el("span", { klasse: "paar" }, punkt(blatt.farbe), punkt(k.farbe)), textBlock(k.name, k.regel), null),
    ),
  );
  $("blatt-kombinationen").previousElementSibling.hidden = blatt.kombinationen.length === 0;
  const dialog = $("farbblatt");
  dialog.showModal();
  dialog.scrollTop = 0;
  history.pushState({ blatt: true }, "", location.hash);
  $("blatt-zu").focus();
}

function schließeFarbblatt() {
  const dialog = $("farbblatt");
  if (!dialog.open) return;
  dialog.close();
  if (history.state && history.state.blatt) history.back();
}

// --- Styling -----------------------------------------------------------------------------

function renderLook(makeup) {
  const look = makeup.looks[zustand.look] || makeup.looks[0];
  segment($("looks"), makeup.looks.map((l) => l.name), zustand.look, (index) => {
    zustand.look = index;
    renderLook(makeup);
  });
  const mitBild = Boolean(look.bild && makeup.ohneBild);
  $("look-bilder").hidden = !mitBild;
  if (mitBild) {
    $("look-bild").replaceChildren(bild(look.bild, `Make-up-Look „${look.name}“ auf deinem Foto`));
    if (!$("look-ohne").firstChild) $("look-ohne").append(bild(makeup.ohneBild, "Dein Foto ohne Make-up"));
  }
  $("look-stufe").textContent = look.intensität ? `Intensität: ${look.intensität}` : "";
  $("look-text").textContent = look.beschreibung;
  $("look-teile").replaceChildren(
    ...look.teile.map((teil) =>
      el(
        "li",
        { klasse: "pille-eintrag" },
        el("span", { klasse: "pille-bereich", text: teil.bereich }),
        el("span", { klasse: "pille", "--farbe": teil.farbe || undefined, "--auf-dir": teil.aufDir || teil.farbe || undefined, "aria-hidden": "true" }),
        el("span", { klasse: "farbe-name", text: teil.name }),
        teil.finish ? el("span", { klasse: "liste-text", text: teil.finish }) : null,
        teil.hinweis ? el("span", { klasse: "etikett", text: teil.hinweis }) : null,
      ),
    ),
  );
}

function haarKarte(v, i, eigene) {
  return el(
    "li",
    { klasse: "haar-karte", "--i": String(i) },
    v.bild
      ? el("div", { klasse: "haar-bild" }, bild(v.bild, `Dein Foto mit der Haarfarbe ${v.name}`))
      : null,
    el(
      "div",
      { klasse: "haar-text" },
      el("span", {
        klasse: "strang-farbe",
        "--farbe": v.farbe || undefined,
        "--licht": v.licht || undefined,
        "--schatten": v.schatten || undefined,
        "--ansatz": eigene || v.farbe || undefined,
        role: "img",
        "aria-label": `Haarsträhne ${v.name}`,
      }),
      el(
        "span",
        {},
        el("span", { klasse: "kicker", text: v.kategorie }),
        el("span", { klasse: "farbe-name", text: v.name }),
        el("span", { klasse: "liste-text", text: v.details.join(" · ") }),
      ),
    ),
  );
}

function renderHaare(haare) {
  const wege = [{ titel: "Empfohlen", vorschlaege: haare.vorschlaege }, ...haare.wege].filter((w) => w.vorschlaege.length);
  const weg = wege[zustand.haarweg] || wege[0];
  segment($("haar-wege"), wege.map((w) => w.titel), zustand.haarweg, (index) => {
    zustand.haarweg = index;
    renderHaare(haare);
  });
  $("haar-weg-text").hidden = haare.wege.length === 0;
  const jetzt = haare.jetztBild
    ? el(
        "li",
        { klasse: "haar-karte jetzt" },
        el("div", { klasse: "haar-bild" }, bild(haare.jetztBild, "Dein Haar jetzt")),
        el("div", { klasse: "haar-text" }, el("span", {}, el("span", { klasse: "kicker", text: "Ausgangspunkt" }), el("span", { klasse: "farbe-name", text: "Dein Haar jetzt" }))),
      )
    : null;
  $("haare").replaceChildren(...[jetzt, ...(weg ? weg.vorschlaege : []).map((v, i) => haarKarte(v, i, haare.eigene))].filter(Boolean));
  $("haare-hinweis").textContent = haare.hinweis;
}

function scheibe(farbe, klasse = "scheibe") {
  return el("span", { klasse, "--farbe": farbe, "aria-hidden": "true" });
}

function svgKnoten(tag, eigenschaften) {
  const knoten = document.createElementNS(svgNamensraum(), tag);
  for (const [name, wert] of Object.entries(eigenschaften)) knoten.setAttribute(name, wert);
  return knoten;
}

function outfitFigur(oben, unten) {
  const figur = svgKnoten("svg", { viewBox: "0 0 100 222", class: "figur", "aria-hidden": "true" });
  figur.style.setProperty("--oben", oben);
  figur.style.setProperty("--unten", unten);
  figur.append(
    svgKnoten("path", { class: "hose", d: "M36 97 L64 97 L71 212 L54 212 L50 128 L46 212 L29 212 Z" }),
    svgKnoten("ellipse", { class: "schuh", cx: "37", cy: "214", rx: "8", ry: "3" }),
    svgKnoten("ellipse", { class: "schuh", cx: "63", cy: "214", rx: "8", ry: "3" }),
    svgKnoten("path", { class: "oberteil", d: "M36 41 L30 48 Q24 70 22 98 L28 99 Q31 76 36 58 Z" }),
    svgKnoten("path", { class: "oberteil", d: "M64 41 L70 48 Q76 70 78 98 L72 99 Q69 76 64 58 Z" }),
    svgKnoten("circle", { class: "haut", cx: "25", cy: "102", r: "3" }),
    svgKnoten("circle", { class: "haut", cx: "75", cy: "102", r: "3" }),
    svgKnoten("rect", { class: "haut", x: "46", y: "30", width: "8", height: "12", rx: "3" }),
    svgKnoten("path", { class: "oberteil", d: "M36 41 L45 39 L50 53 L55 39 L64 41 L70 48 Q67 72 64 98 L36 98 Q33 72 30 48 Z" }),
    svgKnoten("circle", { class: "haar", cx: "50", cy: "6", r: "6" }),
    svgKnoten("ellipse", { class: "haut", cx: "50", cy: "20", rx: "10.5", ry: "12.5" }),
    svgKnoten("path", { class: "guertel", d: "M36 97 L64 97" }),
  );
  return figur;
}

function kombiKarte(k, i) {
  const visuell = k.paar
    ? el("span", { klasse: "kombi-paar" }, scheibe(k.paar[0].farbe), scheibe(k.paar[1].farbe))
    : el("span", { klasse: "kombi-figur" }, outfitFigur(k.oben.farbe, k.unten.farbe));
  const beispiel = k.paar
    ? `Beispiel aus deinen Farben: ${k.paar[0].name} + ${k.paar[1].name}`
    : `Beispiel: oben ${k.oben.name} nah am Gesicht, unten ${k.unten.name}`;
  const verteilung =
    k.paar && k.anteile
      ? el(
          "div",
          { klasse: "verteilung" },
          el("span", { klasse: "verteilung-band", "aria-hidden": "true" }, ...k.paar.map((f, j) => el("span", { "--farbe": f.farbe, "--anteil": String(k.anteile[j]) }))),
          el("span", { klasse: "liste-text", text: `etwa ${k.anteile[0]} % ${k.paar[0].name} · ${k.anteile[1]} % ${k.paar[1].name}` }),
        )
      : null;
  return el(
    "li",
    { klasse: "kombi", "--i": String(i) },
    visuell,
    el("div", { klasse: "kombi-text" }, el("h3", { text: k.name }), el("p", { klasse: "leise", text: k.wann }), el("p", { klasse: "kombi-beispiel", text: beispiel }), verteilung),
  );
}

function renderStyling(ansicht) {
  $("makeup-karte").hidden = !ansicht.makeup;
  $("look-ohne").replaceChildren();
  if (ansicht.makeup) {
    renderLook(ansicht.makeup);
    $("makeup-hinweis").textContent = ansicht.makeup.hinweis;
  }
  $("haare-karte").hidden = !ansicht.haare;
  if (ansicht.haare) renderHaare(ansicht.haare);
  const schmuck = ansicht.schmuck;
  $("schmuck-karte").hidden = !schmuck;
  if (schmuck) {
    $("schmuck-richtung").textContent = schmuck.richtung ? `${groß(schmuck.richtung)}.` : "Deine Metalle.";
    $("schmuck").replaceChildren(
      ...schmuck.metalle.map((m, i) =>
        el(
          "li",
          { klasse: "metall", "--i": String(i) },
          m.bild ? bild(m.bild, "", "ring-bild") : scheibe(m.farbe, "metall-punkt"),
          el("span", { klasse: "farbe-name", text: m.name }),
        ),
      ),
    );
    $("schmuck-text").textContent = schmuck.erklärung;
  }
  $("kombinieren-karte").hidden = ansicht.kombinieren.length === 0;
  $("kombinieren").replaceChildren(...ansicht.kombinieren.map(kombiKarte));
}

// --- Mehr --------------------------------------------------------------------------------

function renderMehr(ansicht) {
  renderKarussell(ansicht.folien);
  const film = $("film");
  film.hidden = true;
  film.removeAttribute("src");
  $("film-laden").hidden = !ansicht.video;
  $("film-titel").closest("section").hidden = !ansicht.video;
  $("film-laden").disabled = false;
  $("film-laden").textContent = "Film ansehen";
  $("teilen-film").hidden = !ansicht.video;
  $("teilen-folie").hidden = ansicht.folien.length === 0;
  zustand.dateien = ansicht;
}

function renderKarussell(folien) {
  const karussell = $("karussell");
  $("folien-anzahl").textContent = folien.length ? `${folien.length} Folien` : "";
  const beobachter = new IntersectionObserver(
    (einträge) => {
      for (const eintrag of einträge) {
        if (!eintrag.isIntersecting) continue;
        beobachter.unobserve(eintrag.target);
        const bild = eintrag.target.querySelector("img");
        farbpassDatei(eintrag.target.dataset.pfad).then((wert) => {
          if (wert) bild.src = wert.url;
        });
      }
    },
    { root: karussell, rootMargin: "0px 100% 0px 100%" },
  );
  karussell.replaceChildren(
    ...folien.map((pfad, i) => {
      const figur = el(
        "figure",
        { klasse: "folie", "data-pfad": pfad },
        el("img", { alt: `Folie ${i + 1} von ${folien.length} deines Farbpasses`, decoding: "async" }),
      );
      beobachter.observe(figur);
      return figur;
    }),
  );
  karussell.scrollLeft = 0;
}

function aktuelleFolie() {
  const karussell = $("karussell");
  const folien = [...karussell.children];
  const mitte = karussell.scrollLeft + karussell.clientWidth / 2;
  let beste = folien[0];
  for (const folie of folien) {
    const abstand = Math.abs(folie.offsetLeft + folie.clientWidth / 2 - mitte);
    if (abstand < Math.abs(beste.offsetLeft + beste.clientWidth / 2 - mitte)) beste = folie;
  }
  return beste;
}

function blättere(richtung) {
  const folie = $("karussell").firstElementChild;
  if (!folie) return;
  $("karussell").scrollBy({ left: richtung * (folie.clientWidth + 14), behavior: "smooth" });
}

async function teile(pfad, dateiname) {
  const wert = await farbpassDatei(pfad);
  if (!wert) return zeigeToast(text("allgemein"));
  const datei = new File([wert.blob], dateiname, { type: wert.blob.type });
  const gerät = {
    teilen: typeof navigator.share === "function",
    dateien: typeof navigator.canShare === "function" && navigator.canShare({ files: [datei] }),
  };
  if (teilweg(gerät) === "teilen") {
    try {
      await navigator.share({ files: [datei], title: "Mein EStyle Farbpass" });
    } catch (f) {
      if (f.name !== "AbortError") zeigeToast(text("allgemein"));
    }
    return;
  }
  const link = el("a", { href: wert.url, download: dateiname });
  document.body.append(link);
  link.click();
  link.remove();
  zeigeToast("Gespeichert");
}

async function zeigeFilm() {
  const knopf = $("film-laden");
  knopf.disabled = true;
  knopf.textContent = "Film wird geladen …";
  const wert = await farbpassDatei(zustand.dateien.video);
  if (!wert) {
    knopf.disabled = false;
    knopf.textContent = "Film ansehen";
    return;
  }
  const film = $("film");
  film.src = wert.url;
  film.hidden = false;
  knopf.hidden = true;
  film.play().catch(() => {});
}

// --- Aktionen ----------------------------------------------------------------------------

async function nimmDateien(auswahl) {
  const dateien = [...auswahl];
  for (const datei of dateien) {
    if (zustand.mappe.aufnahmen.length >= zustand.grenzen.max_aufnahmen) {
      melde(text("voll"));
      break;
    }
    const prüfung = pruefeDatei(datei, zustand.grenzen);
    if (!prüfung.geeignet) {
      melde(`${datei.name}: ${prüfung.hinweis}`);
      continue;
    }
    const zeichen = el(
      "div",
      { klasse: "zeichen", role: "progressbar", "aria-label": "Fortschritt beim Hochladen", "aria-valuenow": "0", "--anteil": "0" },
      el("span", { klasse: "zeichen-glanz" }),
    );
    const platz = el("li", { klasse: "aufnahme-eintrag" }, el("div", { klasse: "aufnahme" }, zeichen));
    zustand.hochladend.push(platz);
    render();
    try {
      const antwort = await api.hochladen(zustand.zugang, datei, (anteil) => {
        zeichen.style.setProperty("--anteil", String(anteil));
        zeichen.setAttribute("aria-valuenow", String(Math.round(anteil * 100)));
      });
      zustand.mappe = antwort.mappe;
      for (const abgelehnt of antwort.abgelehnt) melde(`${datei.name}: ${abgelehnt.grund}`);
    } catch (f) {
      if (f.status === 404) return verschwunden();
      melde(`${datei.name}: ${f.message}`);
    } finally {
      zustand.hochladend = zustand.hochladend.filter((k) => k !== platz);
    }
    if (zustand.mappe) render();
  }
}

async function entferneAufnahme(aufnahme) {
  const mitFarbpass = Boolean(zustand.mappe.farbpass.ergebnis);
  const ja = await frage(
    "Aufnahme löschen?",
    "Die Aufnahme wird endgültig gelöscht." +
      (mitFarbpass ? " Zeigt dein bisheriger Farbpass diese Aufnahme, wird er ebenfalls gelöscht." : ""),
    "Löschen",
  );
  if (!ja) return;
  try {
    zustand.mappe = (await api.aufnahmeEntfernen(zustand.zugang, aufnahme.id)).mappe;
    render();
  } catch (f) {
    if (f.status === 404) return ladeMappe();
    melde(f.message);
  }
}

function aktuelleEmail() {
  const fokus = document.activeElement;
  if (fokus && (fokus.id === "email" || fokus.id === "email-aufnahmen")) return fokus.value;
  return $("email").value || $("email-aufnahmen").value || "";
}

function zeigeUpload(anteil) {
  $("warteanimation").classList.remove("wartet");
  $("warteanimation").style.setProperty("--anteil", String(anteil));
  $("stand-zusatz").textContent = `${Math.round(anteil * 100)} %`;
}

async function erstelleFarbpass() {
  const knopf = $("farbpass-knopf");
  knopf.disabled = true;
  knopf.hidden = true;
  $("zum-farbpass").disabled = true;
  $("stand-text").textContent = "Deine Aufnahmen werden hochgeladen …";
  zeigeUpload(0);
  $("warteanimation").hidden = false;
  $("stand-zusatz").hidden = false;
  for (const id of ["benachrichtigung", "benachrichtigung-aufnahmen"]) $(id).hidden = true;
  try {
    if (zustand.zugang) await merkeEmail(zustand.zugang, aktuelleEmail());
    zustand.mappe = (await api.farbpass(zustand.zugang, zeigeUpload)).mappe;
    render();
  } catch (f) {
    $("stand-text").textContent = f.message;
    $("warteanimation").hidden = true;
    $("stand-zusatz").hidden = true;
    for (const id of ["benachrichtigung", "benachrichtigung-aufnahmen"]) $(id).hidden = false;
    knopf.disabled = false;
    knopf.hidden = false;
    $("zum-farbpass").disabled = false;
    if (zustand.tab === "aufnahmen") melde(f.message);
  }
}

function weiterZumFarbpass() {
  const erstellen = $("zum-farbpass").dataset.aktion === "erstellen";
  wähleTab("farbpass");
  if (erstellen) erstelleFarbpass();
}

function ziehZumSchließen(dialog) {
  let start = null;
  dialog.addEventListener("pointerdown", (e) => {
    start = dialog.scrollTop === 0 && e.clientY - dialog.getBoundingClientRect().top < 200 ? e.clientY : null;
  });
  dialog.addEventListener("pointermove", (e) => {
    if (start === null) return;
    dialog.style.setProperty("transform", `translateY(${Math.max(0, e.clientY - start)}px)`);
  });
  const ende = (e) => {
    if (start === null) return;
    const weg = e.clientY - start;
    start = null;
    dialog.style.removeProperty("transform");
    if (weg > 90) schließeFarbblatt();
  };
  dialog.addEventListener("pointerup", ende);
  dialog.addEventListener("pointercancel", ende);
}

async function zeigeEinwilligungKopie() {
  try {
    const einwilligung = await api.einwilligung();
    $("einwilligung-kopie").replaceChildren(...einwilligung.absaetze.map((absatz) => el("p", { text: absatz })));
  } catch (f) {
    $("einwilligung-kopie").textContent = f.message;
  }
}

async function starteNeu() {
  const ja = await frage(
    "Komplett neu starten?",
    "Auf diesem Gerät werden deine Aufnahmen und dein Farbpass gelöscht. Danach beginnst du von vorn.",
    "Neu starten",
  );
  if (!ja) return;
  const ergebnis = await neuStarten({
    löscheMappe: () => api.loeschen(zustand.zugang),
    vergiss,
    zeigeStart: () => zeige("start", "start-titel"),
  });
  if (ergebnis.neu) startHinweis(ergebnis.hinweis);
  else zeigeToast(ergebnis.hinweis);
}

function verbindeOberfläche() {
  for (const id of ["beginnen", "beginnen-unten"]) $(id).addEventListener("click", zeigeEinwilligung);
  $("abbrechen").addEventListener("click", () => zeige("start", "start-titel"));
  $("zustimmung").addEventListener("change", (e) => {
    $("anlegen").disabled = !e.target.checked;
  });
  $("einwilligung-formular").addEventListener("submit", legeMappeAn);
  for (const id of ["email", "email-aufnahmen"]) {
    const feld = $(id);
    const merkeAdresse = () => {
      for (const anderes of ["email", "email-aufnahmen"]) {
        const ziel = $(anderes);
        if (ziel !== feld) ziel.value = feld.value;
      }
      if (zustand.zugang) merkeEmail(zustand.zugang, feld.value);
    };
    feld.addEventListener("input", merkeAdresse);
    feld.addEventListener("change", merkeAdresse);
  }
  for (const id of ["dateiwahl", "kamera"]) {
    $(id).addEventListener("change", (e) => {
      nimmDateien(e.target.files);
      e.target.value = "";
    });
  }
  const zone = $("ablagezone");
  for (const art of ["dragenter", "dragover"]) {
    zone.addEventListener(art, (e) => {
      e.preventDefault();
      zone.classList.add("aktiv");
    });
  }
  for (const art of ["dragleave", "drop"]) zone.addEventListener(art, () => zone.classList.remove("aktiv"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.dataTransfer && e.dataTransfer.files.length) nimmDateien(e.dataTransfer.files);
  });
  $("farbpass-knopf").addEventListener("click", erstelleFarbpass);
  $("neu-starten").addEventListener("click", starteNeu);
  $("scan-starten").addEventListener("click", () => öffneScanner());
  $("held-scan").addEventListener("click", () => öffneScanner());
  $("probe-messen").addEventListener("click", () => öffneScanner({ probe: true }));
  for (const id of ["premiere-zu", "premiere-weiter"]) $(id).addEventListener("click", () => $("premiere").close());
  $("scan-halten").addEventListener("click", halteScan);
  $("scan-fertig").addEventListener("click", schließeScanner);
  $("scanner-zu").addEventListener("click", schließeScanner);
  $("scanner").addEventListener("close", () => {
    if (!$("scanner").open) beendeScan();
  });
  $("profi-knopf").addEventListener("click", öffneProfi);
  $("nachlegen-profi").addEventListener("click", öffneProfi);
  $("nachlegen-fotos").addEventListener("click", () => wähleTab("aufnahmen", { fokus: true }));
  $("profi-start").addEventListener("click", nimmProfiAuf);
  $("profi-nochmal").addEventListener("click", nochmalProfi);
  $("profi-nehmen").addEventListener("click", übernimmProfi);
  $("profi-zu").addEventListener("click", () => schließeProfi());
  $("profi").addEventListener("cancel", (e) => {
    e.preventDefault();
    schließeProfi();
  });
  $("vorige-folie").addEventListener("click", () => blättere(-1));
  $("folgende-folie").addEventListener("click", () => blättere(1));
  $("karussell").addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") blättere(1);
    if (e.key === "ArrowLeft") blättere(-1);
  });
  $("film-laden").addEventListener("click", zeigeFilm);
  $("teilen-film").addEventListener("click", () => teile(zustand.dateien.video, "estyle-farbpass-film.mp4"));
  $("teilen-folie").addEventListener("click", () => {
    const folie = aktuelleFolie();
    if (!folie) return;
    const nummer = String([...folie.parentElement.children].indexOf(folie) + 1).padStart(2, "0");
    teile(folie.dataset.pfad, `estyle-farbpass-folie-${nummer}.png`);
  });
  const tableiste = document.querySelector(".tableiste");
  const tabs = [...tableiste.querySelectorAll(".tab")];
  for (const tab of tabs) tab.addEventListener("click", () => wähleTab(tab.dataset.tab));
  tableiste.addEventListener("keydown", (e) => {
    const sichtbare = tabs.filter((tab) => !tab.hidden);
    const index = sichtbare.findIndex((tab) => tab.dataset.tab === zustand.tab);
    const schritt = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!schritt) return;
    e.preventDefault();
    wähleTab(sichtbare[(index + schritt + sichtbare.length) % sichtbare.length].dataset.tab, { fokus: true });
  });
  for (const knopf of $("farbgruppen").children) knopf.addEventListener("click", () => wähleGruppe(knopf.dataset.gruppe));
  $("zu-farben").addEventListener("click", () => wähleTab("farben"));
  $("zum-farbpass").addEventListener("click", weiterZumFarbpass);
  $("retake-aufnahmen").addEventListener("click", () => wähleTab("aufnahmen"));
  $("blatt-zu").addEventListener("click", schließeFarbblatt);
  const blatt = $("farbblatt");
  blatt.addEventListener("click", (e) => {
    if (e.target === blatt) schließeFarbblatt();
  });
  blatt.addEventListener("cancel", (e) => {
    e.preventDefault();
    schließeFarbblatt();
  });
  ziehZumSchließen(blatt);
  window.addEventListener("popstate", () => {
    if (blatt.open) blatt.close();
  });
  $("einwilligung-kopie").parentElement.addEventListener("toggle", zeigeEinwilligungKopie, { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      schließeScanner();
      schließeProfi(true);
    }
    if (document.visibilityState === "visible" && zustand.zugang) ladeMappe();
  });
}

async function starte() {
  registriereServiceWorker();
  beobachteVerbindung();
  bieteInstallationAn();
  verbindeOberfläche();
  richteStartEin();
  try {
    const status = await api.status();
    zustand.grenzen = status.grenzen;
    $("ablage-text").textContent =
      `oder Dateien hierher ziehen · Fotos bis ${status.grenzen.max_foto_mb} MB, ` +
      `Videos bis ${status.grenzen.max_video_sekunden} Sekunden`;
  } catch {
    // Ohne Verbindung gelten die eingebauten Grenzen; der Server prüft ohnehin.
  }
  const gemerkt = gespeicherteMappe();
  if (gemerkt) {
    zustand.zugang = gemerkt;
    await ladeMappe(true);
  } else {
    zeige("start");
  }
}

starte();
