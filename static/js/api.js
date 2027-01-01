// Verbindung der EStyle-App: Aufnahmen bleiben auf dem Gerät, bis der Farbpass abgegeben wird.
// Fotos werden unverändert hochgeladen, damit Metadaten erhalten bleiben. Danach holt ein
// Cloudflare-Worker kurzlebige Upload-Adressen, die Dateien liegen in R2, und der Status steht
// in Supabase. Fertige Pakete werden einmal geladen und lokal behalten.

import { GRENZEN, pruefeDatei, text } from "./logik.js";

const SPEICHER = "estyle.mappe";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const EINWILLIGUNG = Object.freeze({
  fassung: "2026-12-06",
  absaetze: Object.freeze([
    "EStyle analysiert sichtbare Farbmerkmale wie Haut-, Augen-, Haar- und Lippenfarbe, um einen persönlichen Farbpass zu erstellen. Die Analyse dient ausschließlich der Stil- und Farbberatung. EStyle bewertet keine Schönheit, Herkunft, Gesundheit oder Persönlichkeit.",
    "Deine Aufnahmen werden übertragen und in einem privaten Speicher abgelegt, bis der Farbpass erstellt ist. Danach werden sie dort gelöscht. Das fertige Paket aus Auswertung, Bildern und Film liegt höchstens 14 Tage in diesem Speicher und wird dann automatisch gelöscht.",
    "Sobald dein Farbpass fertig ist, speichert diese App ihn auf deinem Gerät. Dort bleibt er auch offline, und auch nachdem die Online-Kopie gelöscht wurde, bis du ihn hier löschst. Den Zugang zu deinem Farbpass kennt nur dieses Gerät.",
    "Eine E-Mail-Adresse ist freiwillig. Wenn du sie angibst, dient sie nur der Nachricht, dass dein Farbpass fertig ist.",
    "Dein Farbpass zeigt offen, wie sicher jedes Merkmal gemessen ist. Was sich aus deinen Aufnahmen nicht sicher bestimmen lässt, nennt EStyle nicht.",
  ]),
});

export class ApiFehler extends Error {
  constructor(status, meldung) {
    super(meldung);
    this.status = status;
  }
}

/** Nur eigene Meldungen zeigen, nie den englischen Text des Browsers. */
function meldungZu(fehler) {
  if (fehler instanceof ApiFehler) return fehler.message;
  return text(fehler?.name === "QuotaExceededError" ? "speicher" : "allgemein");
}

export function gespeicherteMappe() {
  try {
    const wert = JSON.parse(localStorage.getItem(SPEICHER) || "null");
    return wert && typeof wert.id === "string" && typeof wert.zugang === "string" ? wert : null;
  } catch {
    return null;
  }
}

export function merkeMappe(id, zugang) {
  localStorage.setItem(SPEICHER, JSON.stringify({ id, zugang }));
}

export function vergissMappe() {
  localStorage.removeItem(SPEICHER);
}

let datenbank = null;
let kette = Promise.resolve();

function exklusiv(arbeit) {
  const lauf = kette.then(arbeit, arbeit);
  kette = lauf.then(
    () => undefined,
    () => undefined,
  );
  return lauf;
}

// Safari lässt Anfragen an IndexedDB manchmal ohne Antwort liegen.
const SPEICHER_FRIST_MS = 6000;
const OEFFNEN_FRIST_MS = 2000;

function mitFrist(arbeit, ms = SPEICHER_FRIST_MS) {
  let wecker;
  const frist = new Promise((_, nein) => {
    wecker = setTimeout(() => nein(new ApiFehler(0, text("speicherStumm"))), ms);
  });
  return Promise.race([arbeit, frist]).finally(() => clearTimeout(wecker));
}

/** Bleibt das erste Öffnen ohne Antwort, hilft meist ein zweites. Danach melden statt ewig warten. */
async function idb() {
  if (!("indexedDB" in window)) throw new ApiFehler(0, text("allgemein"));
  if (datenbank) return datenbank;
  const erstes = oeffneDatenbank();
  try {
    return await mitFrist(erstes, OEFFNEN_FRIST_MS);
  } catch {
    const zweites = oeffneDatenbank();
    return mitFrist(Promise.race([zweites, erstes.catch(() => zweites)]), OEFFNEN_FRIST_MS);
  }
}

function oeffneDatenbank() {
  return new Promise((ok, nein) => {
    const auf = indexedDB.open("estyle", 1);
    auf.onupgradeneeded = () => {
      const bank = auf.result;
      for (const name of ["entwurf", "blobs", "ergebnisse"]) {
        if (!bank.objectStoreNames.contains(name)) bank.createObjectStore(name);
      }
    };
    auf.onsuccess = () => {
      datenbank = auf.result;
      datenbank.onclose = () => {
        datenbank = null;
      };
      datenbank.onversionchange = () => {
        auf.result.close();
        datenbank = null;
      };
      ok(datenbank);
    };
    auf.onerror = () => nein(auf.error);
  });
}

async function liesEntwurf() {
  const bank = await idb();
  return new Promise((ok, nein) => {
    const tx = bank.transaction("entwurf", "readonly");
    const anfrage = tx.objectStore("entwurf").get("aktuell");
    anfrage.onsuccess = () => ok(anfrage.result || null);
    anfrage.onerror = () => nein(anfrage.error);
  });
}

async function speichereEntwurf(entwurf) {
  const bank = await idb();
  await new Promise((ok, nein) => {
    const tx = bank.transaction("entwurf", "readwrite");
    tx.objectStore("entwurf").put(entwurf, "aktuell");
    tx.oncomplete = () => ok();
    tx.onerror = () => nein(tx.error);
    tx.onabort = () => nein(tx.error);
  });
}

async function holeBlob(schluessel) {
  const bank = await idb();
  return new Promise((ok, nein) => {
    const tx = bank.transaction("blobs", "readonly");
    const anfrage = tx.objectStore("blobs").get(schluessel);
    anfrage.onsuccess = () => ok(anfrage.result || null);
    anfrage.onerror = () => nein(anfrage.error);
  });
}

async function speichereBlob(schluessel, blob) {
  const bank = await idb();
  await new Promise((ok, nein) => {
    const tx = bank.transaction("blobs", "readwrite");
    tx.objectStore("blobs").put(blob, schluessel);
    tx.oncomplete = () => ok();
    tx.onerror = () => nein(tx.error);
    tx.onabort = () => nein(tx.error);
  });
}

async function loescheBlob(schluessel) {
  const bank = await idb();
  await new Promise((ok, nein) => {
    const tx = bank.transaction("blobs", "readwrite");
    tx.objectStore("blobs").delete(schluessel);
    tx.oncomplete = () => ok();
    tx.onerror = () => nein(tx.error);
    tx.onabort = () => nein(tx.error);
  });
}

async function liesErgebnis(jobId) {
  const bank = await idb();
  return new Promise((ok, nein) => {
    const tx = bank.transaction("ergebnisse", "readonly");
    const anfrage = tx.objectStore("ergebnisse").get(jobId);
    anfrage.onsuccess = () => ok(anfrage.result || null);
    anfrage.onerror = () => nein(anfrage.error);
  });
}

async function speichereErgebnis(jobId, ergebnis) {
  const bank = await idb();
  await new Promise((ok, nein) => {
    const tx = bank.transaction("ergebnisse", "readwrite");
    tx.objectStore("ergebnisse").put(ergebnis, jobId);
    tx.oncomplete = () => ok();
    tx.onerror = () => nein(tx.error);
    tx.onabort = () => nein(tx.error);
  });
}

async function leereSpeicher() {
  const bank = await idb();
  await new Promise((ok, nein) => {
    const tx = bank.transaction(["entwurf", "blobs", "ergebnisse"], "readwrite");
    tx.objectStore("entwurf").clear();
    tx.objectStore("blobs").clear();
    tx.objectStore("ergebnisse").clear();
    tx.oncomplete = () => ok();
    tx.onerror = () => nein(tx.error);
    tx.onabort = () => nein(tx.error);
  });
  if ("caches" in window) {
    const namen = await caches.keys();
    await Promise.all(namen.filter((name) => name.startsWith("estyle-ergebnis-")).map((name) => caches.delete(name)));
  }
}

function entferneDatenbank() {
  datenbank?.close();
  datenbank = null;
  return new Promise((ok) => {
    const weg = indexedDB.deleteDatabase("estyle");
    weg.onsuccess = weg.onerror = weg.onblocked = () => ok();
  });
}

/** Alles leeren, dann `danach`. Ist die Datenbank defekt oder stumm, wird sie dabei neu angelegt. */
async function beginneLeer(danach = async () => {}) {
  const arbeit = async () => {
    await leereSpeicher();
    await danach();
  };
  try {
    await mitFrist(arbeit());
  } catch {
    await mitFrist(entferneDatenbank());
    await mitFrist(arbeit());
  }
}

async function loescheAlles() {
  await beginneLeer();
  vergissMappe();
}

async function raeumeAlteErgebnisse(jobId) {
  const bank = await idb();
  await new Promise((ok, nein) => {
    const tx = bank.transaction(["blobs", "ergebnisse"], "readwrite");
    const blobs = tx.objectStore("blobs");
    const ergebnisse = tx.objectStore("ergebnisse");
    const dateien = blobs.getAllKeys();
    dateien.onsuccess = () => {
      for (const schluessel of dateien.result || []) {
        const name = String(schluessel);
        if (name.startsWith("ergebnis:") && !name.startsWith(`ergebnis:${jobId}:`)) blobs.delete(schluessel);
      }
      const jobs = ergebnisse.getAllKeys();
      jobs.onsuccess = () => {
        for (const schluessel of jobs.result || []) {
          if (schluessel !== jobId) ergebnisse.delete(schluessel);
        }
      };
    };
    tx.oncomplete = () => ok();
    tx.onerror = () => nein(tx.error);
    tx.onabort = () => nein(tx.error);
  });
  if ("caches" in window) {
    const namen = await caches.keys();
    await Promise.all(
      namen
        .filter((name) => name.startsWith("estyle-ergebnis-") && name !== `estyle-ergebnis-${jobId}`)
        .map((name) => caches.delete(name)),
    );
  }
}

function konfig() {
  const wert = globalThis.__ESTYLE__ || {};
  return {
    supabaseUrl: String(wert.supabaseUrl || "").replace(/\/$/, ""),
    supabaseAnonKey: String(wert.supabaseAnonKey || ""),
    workerUrl: String(wert.workerUrl || "").replace(/\/$/, ""),
  };
}

function fehltKonfig() {
  const wert = konfig();
  if (!wert.supabaseUrl || !wert.supabaseAnonKey || !wert.workerUrl) {
    throw new ApiFehler(0, "Der Farbpass kann gerade nicht angelegt werden. Bitte versuch es später noch einmal.");
  }
  return wert;
}

function zufall() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function gleicheAufnahmen(entwurf) {
  const schluessel = (liste) => [...(liste || [])].sort().join("|");
  return schluessel(entwurf.aufnahmen.map((aufnahme) => aufnahme.id)) === schluessel(entwurf.ergebnisAufnahmen);
}

function zuMappe(entwurf, ergebnis) {
  return {
    id: entwurf.id,
    kundin: entwurf.kundin,
    email: entwurf.email || "",
    erstellt: entwurf.erstellt,
    aufnahmen: entwurf.aufnahmen.map((aufnahme) => ({
      id: aufnahme.id,
      art: aufnahme.art,
      hinzugefuegt: aufnahme.hinzugefuegt,
      eignung: null,
    })),
    farbpass: {
      lauf: entwurf.lauf,
      meldung: entwurf.meldung,
      aktuell: Boolean(ergebnis) && !entwurf.lauf && gleicheAufnahmen(entwurf),
      ergebnis: ergebnis || null,
    },
  };
}

async function oeffne(mappe) {
  const entwurf = await liesEntwurf();
  if (!entwurf || entwurf.id !== mappe.id || entwurf.zugang !== mappe.zugang) {
    throw new ApiFehler(404, text("verschwunden"));
  }
  return entwurf;
}

function videoAnsehen(datei) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(datei);
    const video = document.createElement("video");
    let erledigt = false;
    const fertig = (wert) => {
      if (erledigt) return;
      erledigt = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(wert);
    };
    const timer = setTimeout(() => fertig({ dauer: null, vorschau: null }), 5000);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onloadeddata = () => {
      const dauer = Number.isFinite(video.duration) ? video.duration : null;
      try {
        const flaeche = document.createElement("canvas");
        const breite = video.videoWidth || 320;
        const hoehe = video.videoHeight || 320;
        const skala = Math.min(1, 480 / Math.max(breite, hoehe));
        flaeche.width = Math.max(1, Math.round(breite * skala));
        flaeche.height = Math.max(1, Math.round(hoehe * skala));
        flaeche.getContext("2d").drawImage(video, 0, 0, flaeche.width, flaeche.height);
        flaeche.toBlob((blob) => fertig({ dauer, vorschau: blob }), "image/jpeg", 0.8);
      } catch {
        fertig({ dauer, vorschau: null });
      }
    };
    video.onerror = () => fertig({ dauer: null, vorschau: null });
    video.src = url;
  });
}

async function medienart(datei) {
  const typ = String(datei.type || "").toLowerCase();
  if (typ && typ !== "application/octet-stream") return typ;
  const kopf = new Uint8Array(await datei.slice(0, 16).arrayBuffer());
  const ascii = (von, bis) => String.fromCharCode(...kopf.slice(von, bis));
  if (kopf[0] === 0x50 && kopf[1] === 0x4b) return "application/zip";
  if (kopf[0] === 0xff && kopf[1] === 0xd8) return "image/jpeg";
  if (kopf[0] === 0x89 && kopf[1] === 0x50) return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp") return ascii(8, 12).startsWith("qt") ? "video/quicktime" : "video/mp4";
  if (kopf[0] === 0x1a && kopf[1] === 0x45 && kopf[2] === 0xdf && kopf[3] === 0xa3) return "video/webm";
  return typ;
}

async function vorbereiten(datei) {
  const typ = await medienart(datei);
  const pruefung = pruefeDatei({ type: typ, size: datei.size }, GRENZEN);
  if (!pruefung.geeignet) throw new ApiFehler(0, pruefung.hinweis || text("format"));
  if (pruefung.art === "video") {
    const { dauer, vorschau } = await videoAnsehen(datei);
    if (dauer !== null && dauer > GRENZEN.max_video_sekunden) {
      throw new ApiFehler(
        0,
        `Dieses Video dauert länger als ${GRENZEN.max_video_sekunden} Sekunden. Für den Farbpass genügen wenige ruhige Sekunden.`,
      );
    }
    return { art: "video", blob: datei, type: typ, vorschau };
  }
  if (pruefung.art === "profi") {
    return { art: "profi", blob: datei, type: typ === "application/x-zip-compressed" ? "application/zip" : typ, vorschau: datei.vorschau || null };
  }
  if (pruefung.art !== "foto") throw new ApiFehler(0, text("format"));
  return { art: "foto", blob: datei, type: typ, vorschau: datei };
}

function endung(typ) {
  return (
    {
      "image/webp": "webp",
      "image/jpeg": "jpg",
      "image/png": "png",
      "video/mp4": "mp4",
      "video/webm": "webm",
      "video/quicktime": "mov",
      "application/zip": "zip",
      "application/x-zip-compressed": "zip",
    }[typ] || ""
  );
}

async function workerJson(pfad, daten) {
  const wert = fehltKonfig();
  let antwort;
  try {
    antwort = await fetch(`${wert.workerUrl}${pfad}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(daten),
      cache: "no-store",
      credentials: "omit",
    });
  } catch {
    throw new ApiFehler(0, navigator.onLine ? text("allgemein") : text("offline"));
  }
  const inhalt = await antwort.json().catch(() => ({}));
  if (!antwort.ok) throw new ApiFehler(antwort.status, inhalt.meldung || text("allgemein"));
  return inhalt;
}

// Große Aufnahmen brauchen im Mobilfunk Minuten: Reißt die Verbindung ab oder steht sie still,
// beginnt die Datei von selbst neu, statt den ganzen Farbpass scheitern zu lassen.
const PUT_PAUSEN_MS = [1000, 4000];
const PUT_STILLSTAND_MS = 60_000;

let upload = null; // AbortController des laufenden Hochladens

async function sendeSicher(url, blob, typ, gesendet, signal) {
  for (let versuch = 0; ; versuch += 1) {
    try {
      return await sendePut(url, blob, typ, gesendet, signal);
    } catch (fehler) {
      const netz = fehler.status === 0 || fehler.status >= 500;
      if (signal.aborted || !netz || versuch >= PUT_PAUSEN_MS.length) throw fehler;
      await new Promise((weiter) => setTimeout(weiter, PUT_PAUSEN_MS[versuch]));
      if (signal.aborted) throw fehler;
    }
  }
}

/** Bildschirm anlassen: geht er beim Hochladen aus, hält das Handy die Übertragung an. */
async function wachhalten() {
  try {
    return await navigator.wakeLock.request("screen");
  } catch {
    return null;
  }
}

function sendePut(url, blob, typ, gesendet, signal) {
  return new Promise((ok, nein) => {
    const xhr = new XMLHttpRequest();
    let wache = null;
    const lebt = () => {
      clearTimeout(wache);
      wache = setTimeout(() => xhr.abort(), PUT_STILLSTAND_MS);
    };
    const abgerissen = () => nein(new ApiFehler(0, text(navigator.onLine ? "abgerissen" : "offline")));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", typ);
    xhr.upload.addEventListener("progress", (e) => {
      lebt();
      gesendet(Math.min(e.loaded, blob.size));
    });
    xhr.addEventListener("load", () => {
      if (xhr.status >= 200 && xhr.status < 300) ok();
      else nein(new ApiFehler(xhr.status, "Eine Aufnahme konnte nicht gespeichert werden. Bitte versuch es noch einmal."));
    });
    xhr.addEventListener("error", abgerissen);
    xhr.addEventListener("abort", abgerissen);
    xhr.addEventListener("loadend", () => clearTimeout(wache));
    lebt();
    xhr.send(blob);
  });
}

async function legeJobAn(jobId, schluessel, email, name) {
  const wert = fehltKonfig();
  let antwort;
  try {
    antwort = await fetch(`${wert.supabaseUrl}/rest/v1/color_jobs`, {
      method: "POST",
      headers: {
        apikey: wert.supabaseAnonKey,
        Authorization: `Bearer ${wert.supabaseAnonKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        id: jobId,
        status: "pending",
        input_files: schluessel,
        customer_email: email,
        customer_name: name,
      }),
      cache: "no-store",
      credentials: "omit",
    });
  } catch {
    throw new ApiFehler(0, navigator.onLine ? text("allgemein") : text("offline"));
  }
  if (!antwort.ok) throw new ApiFehler(antwort.status, text("allgemein"));
}

async function frageJob(jobId) {
  const wert = fehltKonfig();
  let antwort;
  try {
    antwort = await fetch(`${wert.supabaseUrl}/rest/v1/rpc/color_job`, {
      method: "POST",
      headers: {
        apikey: wert.supabaseAnonKey,
        Authorization: `Bearer ${wert.supabaseAnonKey}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ job_id: jobId }),
      cache: "no-store",
      credentials: "omit",
    });
  } catch {
    throw new ApiFehler(0, navigator.onLine ? text("allgemein") : text("offline"));
  }
  if (!antwort.ok) throw new ApiFehler(antwort.status === 404 ? 0 : antwort.status, text("allgemein"));
  return antwort.json();
}

function alsObjekt(wert) {
  if (typeof wert === "string") {
    try {
      return JSON.parse(wert);
    } catch {
      return null;
    }
  }
  return wert && typeof wert === "object" ? wert : null;
}

async function cacheAblegen(jobId, pfad, blob, typ) {
  if (!("caches" in window)) return;
  try {
    const cache = await caches.open(`estyle-ergebnis-${jobId}`);
    await cache.put(
      `/app/ergebnis/${jobId}/${pfad}`,
      new Response(blob, { headers: { "Content-Type": typ || blob.type || "application/octet-stream" } }),
    );
  } catch {
    // IndexedDB bleibt die Kopie, aus der die App liest.
  }
}

async function ausCache(jobId, pfad) {
  if (!("caches" in window)) return null;
  try {
    const cache = await caches.open(`estyle-ergebnis-${jobId}`);
    const treffer = await cache.match(`/app/ergebnis/${jobId}/${pfad}`);
    return treffer ? treffer.blob() : null;
  } catch {
    return null;
  }
}

async function holeErgebnis(jobId, manifest) {
  const dateien = Array.isArray(manifest?.files) ? manifest.files.filter((datei) => datei && datei.key && datei.path) : [];
  if (!manifest?.data || dateien.length === 0) throw new ApiFehler(0, text("allgemein"));
  const adressen = await workerJson("/create-download-urls", { job_id: jobId, keys: dateien.map((datei) => datei.key) });
  let daten = null;
  for (const datei of dateien) {
    const url = adressen.urls?.[datei.key];
    if (!url) throw new ApiFehler(0, text("allgemein"));
    let antwort;
    let blob;
    try {
      antwort = await fetch(url, { cache: "no-store", credentials: "omit" });
      // Die Verbindung kann auch mitten in der Datei abreißen
      if (antwort.ok) blob = await antwort.blob();
    } catch {
      throw new ApiFehler(0, text("offline"));
    }
    if (!antwort.ok) throw new ApiFehler(antwort.status, text("allgemein"));
    await speichereBlob(`ergebnis:${jobId}:${datei.path}`, blob);
    await cacheAblegen(jobId, datei.path, blob, datei.content_type || blob.type);
    if (datei.key === manifest.data || datei.path === "data.json" || datei.path === "pass.json") {
      try {
        daten = JSON.parse(await blob.text());
      } catch {
        throw new ApiFehler(0, text("allgemein"));
      }
    }
  }
  if (!daten || typeof daten.status !== "string") throw new ApiFehler(0, text("allgemein"));
  await speichereErgebnis(jobId, daten);
  return daten;
}

function emailOderNull(wert) {
  const textWert = String(wert || "").trim();
  if (!textWert) return null;
  if (textWert.length > 200 || !EMAIL.test(textWert)) {
    throw new ApiFehler(0, "Bitte prüfe die E-Mail-Adresse.");
  }
  return textWert;
}

async function farbpassInnen(mappe, fortschritt = () => {}) {
  const entwurf = await oeffne(mappe);
  if (!entwurf.aufnahmen.length) throw new ApiFehler(0, "Bitte wähle mindestens eine Aufnahme aus.");
  if (entwurf.lauf === "wartet" || entwurf.lauf === "entsteht") {
    const bisher = entwurf.ergebnisJobId ? await liesErgebnis(entwurf.ergebnisJobId) : null;
    return zuMappe(entwurf, bisher);
  }
  const dateien = [];
  const wach = wachhalten(); // nicht darauf warten: manche Handys antworten nie
  upload = new AbortController();
  const { signal } = upload;
  try {
    for (let index = 0; index < entwurf.aufnahmen.length; index += 1) {
      const aufnahme = entwurf.aufnahmen[index];
      const blob = await holeBlob(`aufnahme:${aufnahme.id}`);
      if (!blob) throw new ApiFehler(0, "Eine Aufnahme fehlt auf diesem Gerät. Bitte nimm sie noch einmal auf.");
      const typ = aufnahme.type || blob.type;
      const suffix = endung(typ);
      if (!suffix) throw new ApiFehler(0, text("format"));
      dateien.push({
        name: `${String(index + 1).padStart(2, "0")}.${suffix}`,
        content_type: typ,
        size: blob.size,
        blob,
      });
    }
    const vorbereitet = await workerJson("/create-upload-urls", {
      files: dateien.map(({ name, content_type, size }) => ({ name, content_type, size })),
    });
    const uploads = vorbereitet.uploads || [];
    if (!vorbereitet.job_id || uploads.length !== dateien.length) throw new ApiFehler(0, text("allgemein"));
    const gesamt = dateien.reduce((summe, datei) => summe + datei.size, 0) || 1;
    let fertig = 0;
    for (let index = 0; index < dateien.length; index += 1) {
      const { blob, content_type: typ, size } = dateien[index];
      await sendeSicher(uploads[index].url, blob, typ, (bytes) => fortschritt((fertig + bytes) / gesamt), signal);
      fertig += size;
      fortschritt(fertig / gesamt);
    }
    await legeJobAn(
      vorbereitet.job_id,
      uploads.map((datei) => datei.key),
      emailOderNull(entwurf.email),
      entwurf.kundin || null,
    );
    const frisch = (await liesEntwurf()) || entwurf;
    frisch.jobId = vorbereitet.job_id;
    frisch.lauf = "wartet";
    frisch.meldung = null;
    await speichereEntwurf(frisch);
    const bisher = frisch.ergebnisJobId ? await liesErgebnis(frisch.ergebnisJobId) : null;
    return zuMappe(frisch, bisher);
  } catch (fehler) {
    const frisch = (await liesEntwurf()) || entwurf;
    frisch.lauf = "fehler";
    frisch.meldung = meldungZu(fehler);
    await speichereEntwurf(frisch);
    throw fehler instanceof ApiFehler ? fehler : new ApiFehler(0, frisch.meldung);
  } finally {
    upload = null;
    wach.then((sperre) => sperre?.release()).catch(() => {});
  }
}

async function mappeInnen(mappe) {
  let entwurf = await oeffne(mappe);
  let ergebnis = entwurf.ergebnisJobId ? await liesErgebnis(entwurf.ergebnisJobId) : null;
  if (!entwurf.jobId) return zuMappe(entwurf, ergebnis);
  let zeile;
  try {
    zeile = await frageJob(entwurf.jobId);
  } catch (fehler) {
    if (fehler instanceof ApiFehler && fehler.status === 404) throw fehler;
    return zuMappe(entwurf, ergebnis);
  }
  if (!zeile) throw new ApiFehler(404, text("verschwunden"));
  entwurf = (await liesEntwurf()) || entwurf;
  if (zeile.status === "pending" || zeile.status === "processing") {
    entwurf.lauf = zeile.status === "processing" ? "entsteht" : "wartet";
    entwurf.meldung = null;
    await speichereEntwurf(entwurf);
    return zuMappe(entwurf, ergebnis);
  }
  if (zeile.status === "error") {
    entwurf.lauf = "fehler";
    entwurf.meldung = zeile.error_message || text("allgemein");
    await speichereEntwurf(entwurf);
    return zuMappe(entwurf, ergebnis);
  }
  if (zeile.status === "done") {
    if (entwurf.ergebnisJobId === zeile.id) ergebnis = await liesErgebnis(zeile.id);
    if (!ergebnis) {
      entwurf.lauf = "entsteht";
      entwurf.meldung = null;
      await speichereEntwurf(entwurf);
      try {
        ergebnis = await holeErgebnis(zeile.id, alsObjekt(zeile.result_manifest));
      } catch (fehler) {
        const erneut = (await liesEntwurf()) || entwurf;
        const netz = fehler instanceof ApiFehler && (fehler.status === 0 || fehler.status >= 500);
        const alt = erneut.ergebnisJobId ? await liesErgebnis(erneut.ergebnisJobId) : null;
        erneut.lauf = netz ? "entsteht" : "fehler";
        erneut.meldung = netz ? null : meldungZu(fehler);
        await speichereEntwurf(erneut);
        return zuMappe(erneut, alt);
      }
      const fertig = (await liesEntwurf()) || entwurf;
      fertig.lauf = null;
      fertig.meldung = null;
      fertig.ergebnisJobId = zeile.id;
      fertig.ergebnisAufnahmen = fertig.aufnahmen.map((aufnahme) => aufnahme.id);
      await speichereEntwurf(fertig);
      await raeumeAlteErgebnisse(zeile.id);
      return zuMappe(fertig, ergebnis);
    }
    entwurf.lauf = null;
    entwurf.meldung = null;
    await speichereEntwurf(entwurf);
    return zuMappe(entwurf, ergebnis);
  }
  return zuMappe(entwurf, ergebnis);
}

async function ergebnisDatei(mappe, pfad) {
  const relativ = pfad.startsWith("farbpass/dateien/") ? pfad.slice("farbpass/dateien/".length) : pfad;
  if (!relativ || relativ.includes("..")) throw new ApiFehler(404, text("allgemein"));
  const entwurf = await oeffne(mappe);
  if (!entwurf.ergebnisJobId) throw new ApiFehler(404, text("allgemein"));
  let blob = await holeBlob(`ergebnis:${entwurf.ergebnisJobId}:${relativ}`);
  if (!blob) {
    blob = await ausCache(entwurf.ergebnisJobId, relativ);
    if (blob) await speichereBlob(`ergebnis:${entwurf.ergebnisJobId}:${relativ}`, blob);
  }
  if (!blob) throw new ApiFehler(404, text("allgemein"));
  return blob;
}

export function merkeEmail(mappe, wert) {
  return exklusiv(async () => {
    const entwurf = await oeffne(mappe);
    entwurf.email = String(wert || "").trim().slice(0, 200);
    await speichereEntwurf(entwurf);
  }).catch((fehler) => {
    if (fehler instanceof ApiFehler && fehler.status === 404) return;
    throw fehler;
  });
}

export const api = {
  meldung: meldungZu,
  status: () => ({
    grenzen: {
      max_aufnahmen: GRENZEN.max_aufnahmen,
      max_foto_mb: GRENZEN.max_foto_mb,
      max_video_mb: GRENZEN.max_video_mb,
      max_video_sekunden: GRENZEN.max_video_sekunden,
      max_profi_mb: GRENZEN.max_profi_mb,
    },
  }),
  einwilligung: () => ({ fassung: EINWILLIGUNG.fassung, absaetze: [...EINWILLIGUNG.absaetze] }),
  anlegen: (kundin, fassung) => {
    upload?.abort(); // sonst wartet das Anlegen, bis das Hochladen durch ist
    const arbeit = exklusiv(async () => {
      const name = kundin ? String(kundin).trim() : "";
      if (name.length > 40) throw new ApiFehler(0, "Bitte gib einen Namen mit höchstens 40 Zeichen an.");
      const entwurf = {
        id: crypto.randomUUID(),
        zugang: zufall(),
        kundin: name || null,
        email: "",
        fassung,
        erstellt: new Date().toISOString(),
        aufnahmen: [],
        lauf: null,
        meldung: null,
        jobId: null,
        ergebnisJobId: null,
        ergebnisAufnahmen: [],
      };
      await beginneLeer(() => speichereEntwurf(entwurf));
      return { mappe: zuMappe(entwurf, null), zugang: entwurf.zugang };
    });
    return mitFrist(arbeit, SPEICHER_FRIST_MS * 4);
  },
  mappe: (mappe) => exklusiv(() => mappeInnen(mappe)),
  loeschen: () => {
    upload?.abort();
    return exklusiv(() => loescheAlles());
  },
  farbpass: (mappe, fortschritt) => exklusiv(async () => ({ mappe: await farbpassInnen(mappe, fortschritt) })),
  aufnahmeEntfernen: (mappe, aufnahmeId) =>
    exklusiv(async () => {
      const entwurf = await oeffne(mappe);
      if (entwurf.lauf === "wartet" || entwurf.lauf === "entsteht") {
        throw new ApiFehler(0, "Deine Aufnahmen werden gerade ausgewertet.");
      }
      entwurf.aufnahmen = entwurf.aufnahmen.filter((aufnahme) => aufnahme.id !== aufnahmeId);
      await speichereEntwurf(entwurf);
      await loescheBlob(`aufnahme:${aufnahmeId}`);
      await loescheBlob(`vorschau:${aufnahmeId}`);
      const ergebnis = entwurf.ergebnisJobId ? await liesErgebnis(entwurf.ergebnisJobId) : null;
      return { mappe: zuMappe(entwurf, ergebnis) };
    }),
  hochladen(mappe, datei, fortschritt) {
    return exklusiv(async () => {
      const entwurf = await oeffne(mappe);
      if (entwurf.lauf === "wartet" || entwurf.lauf === "entsteht") {
        throw new ApiFehler(0, "Deine Aufnahmen werden gerade ausgewertet.");
      }
      if (entwurf.aufnahmen.length >= GRENZEN.max_aufnahmen) throw new ApiFehler(0, text("voll"));
      fortschritt(0.15);
      const vorbereitet = await vorbereiten(datei);
      const id = crypto.randomUUID();
      await speichereBlob(`aufnahme:${id}`, vorbereitet.blob);
      if (vorbereitet.vorschau) await speichereBlob(`vorschau:${id}`, vorbereitet.vorschau);
      const frisch = (await liesEntwurf()) || entwurf;
      frisch.aufnahmen.push({
        id,
        art: vorbereitet.art,
        type: vorbereitet.type,
        name: datei.name || "aufnahme",
        hinzugefuegt: new Date().toISOString(),
      });
      await speichereEntwurf(frisch);
      fortschritt(1);
      const ergebnis = frisch.ergebnisJobId ? await liesErgebnis(frisch.ergebnisJobId) : null;
      return { mappe: zuMappe(frisch, ergebnis), abgelehnt: [] };
    });
  },
  async blob(mappe, pfad) {
    const treffer = decodeURIComponent(pfad).match(/^aufnahmen\/([^/]+)\/vorschau$/);
    if (!treffer) throw new ApiFehler(404, text("allgemein"));
    const vorschau = await exklusiv(() => holeBlob(`vorschau:${treffer[1]}`));
    if (!vorschau || !String(vorschau.type || "").startsWith("image/")) throw new ApiFehler(404, text("allgemein"));
    return URL.createObjectURL(vorschau);
  },
  datei: (mappe, pfad) => exklusiv(() => ergebnisDatei(mappe, pfad)),
};
