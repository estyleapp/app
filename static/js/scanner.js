// Farb-Scanner: misst die Bildmitte der Kamera auf dem Gerät. Kamerabilder werden weder
// gespeichert noch gesendet; weiter geht nur die gemittelte Farbe der Messfläche.

import { messeFeld } from "./logik.js";

const FELD = 24; // Kantenlänge der Messfläche in Pixeln
const ANTEIL = 0.09; // Messfläche als Anteil der kürzeren Bildseite
const TAKT_MS = 220;

export class FarbScanner {
  constructor({ video, beiMessung, beiFehler }) {
    this.video = video;
    this.beiMessung = beiMessung;
    this.beiFehler = beiFehler;
    this.strom = null;
    this.takt = null;
    this.pausiert = false;
    this.beendet = false;
    this.leinwand = document.createElement("canvas");
    this.leinwand.width = FELD;
    this.leinwand.height = FELD;
    this.malen = this.leinwand.getContext("2d", { willReadFrequently: true });
  }

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.beiFehler(window.isSecureContext ? "NotFoundError" : "SecurityError");
      return false;
    }
    let strom;
    try {
      strom = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (f) {
      if (!this.beendet) this.beiFehler(f.name);
      return false;
    }
    // Wurde der Scanner geschlossen, während die Freigabe noch offen war, endet die Kamera sofort.
    if (this.beendet) {
      for (const spur of strom.getTracks()) spur.stop();
      return false;
    }
    this.strom = strom;
    this.video.srcObject = strom;
    await this.video.play().catch(() => {});
    this.takt = setInterval(() => this.miss(), TAKT_MS);
    return true;
  }

  miss() {
    const { videoWidth: breite, videoHeight: höhe } = this.video;
    if (this.beendet || this.pausiert || !breite || !höhe) return;
    const seite = Math.max(8, Math.round(Math.min(breite, höhe) * ANTEIL));
    this.malen.drawImage(this.video, (breite - seite) / 2, (höhe - seite) / 2, seite, seite, 0, 0, FELD, FELD);
    const pixel = this.malen.getImageData(0, 0, FELD, FELD);
    this.beiMessung(messeFeld({ daten: pixel.data, breite: FELD, hoehe: FELD }));
  }

  halte(pausiert) {
    this.pausiert = pausiert;
  }

  stop() {
    this.beendet = true;
    clearInterval(this.takt);
    this.takt = null;
    if (this.strom) for (const spur of this.strom.getTracks()) spur.stop();
    this.strom = null;
    this.video.srcObject = null;
    this.malen.clearRect(0, 0, FELD, FELD);
  }
}
