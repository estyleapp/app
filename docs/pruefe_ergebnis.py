#!/usr/bin/env python3
"""Prüft einen Ergebnisordner gegen docs/schnittstelle.md (Abschnitte 5.1 und 6).

Aufruf: python3 pruefe_ergebnis.py <ergebnisordner>
Rückgabe: 0 konform, 1 Abweichungen, 2 falscher Aufruf. Braucht nur die Standardbibliothek.
"""

from __future__ import annotations

import json
import re
import sys
from datetime import datetime
from pathlib import Path

MAX_DATEIEN = 80
MAX_SCHLUESSEL = 240
PRAEFIX = len("results/") + 36 + 1  # results/<uuid>/
PFAD = re.compile(r"[A-Za-z0-9._/-]+")
HEX = re.compile(r"#[0-9a-fA-F]{6}")
UEBERSPRUNGEN = {".ds_store", "__macosx"}  # lädt der Heim-Worker nicht hoch


class Pruefung:
    def __init__(self, dateien: set[str]) -> None:
        self.dateien = dateien
        self.fehler: list[str] = []

    def melde(self, ort: str, text: str) -> None:
        self.fehler.append(f"{ort}: {text}")

    def objekt(self, wert: object, ort: str) -> dict:
        if isinstance(wert, dict):
            return wert
        self.melde(ort, "muss ein Objekt sein")
        return {}

    def bereich(self, eltern: dict, feld: str, ort: str) -> dict | None:
        """Objekt oder null."""
        wert = eltern.get(feld)
        return None if wert is None else self.objekt(wert, f"{ort}.{feld}")

    def liste(self, eltern: dict, feld: str, ort: str, pflicht: bool = False) -> list:
        wert = eltern.get(feld)
        if wert is None and not pflicht:
            return []
        if isinstance(wert, list):
            return wert
        self.melde(f"{ort}.{feld}", "muss eine Liste sein")
        return []

    def eintraege(self, eltern: dict, feld: str, ort: str, pflicht: bool = False):
        for i, wert in enumerate(self.liste(eltern, feld, ort, pflicht)):
            stelle = f"{ort}.{feld}[{i}]"
            if isinstance(wert, dict):
                yield wert, stelle
            else:
                self.melde(stelle, "muss ein Objekt sein")

    def texte(self, eltern: dict, ort: str, *felder: str, pflicht: bool = False) -> None:
        for feld in felder:
            wert = eltern.get(feld)
            if wert is None and not pflicht:
                continue
            if not isinstance(wert, str) or (pflicht and not wert.strip()):
                self.melde(f"{ort}.{feld}", "muss ein nicht leerer Text sein" if pflicht else "muss ein Text sein")

    def textliste(self, eltern: dict, feld: str, ort: str) -> list:
        werte = self.liste(eltern, feld, ort)
        for i, wert in enumerate(werte):
            if not isinstance(wert, str):
                self.melde(f"{ort}.{feld}[{i}]", "muss ein Text sein")
        return werte

    def wahr(self, eltern: dict, ort: str, *felder: str) -> None:
        for feld in felder:
            if eltern.get(feld) is not None and not isinstance(eltern[feld], bool):
                self.melde(f"{ort}.{feld}", "muss true oder false sein")

    def zahl(self, eltern: dict, feld: str, ort: str, von: float = 0, bis: float | None = None) -> None:
        wert = eltern.get(feld)
        if wert is None:
            return
        if isinstance(wert, bool) or not isinstance(wert, (int, float)):
            self.melde(f"{ort}.{feld}", "muss eine Zahl sein")
        elif wert < von or (bis is not None and wert > bis):
            self.melde(f"{ort}.{feld}", f"liegt außerhalb von {von} bis {bis}" if bis is not None else f"ist kleiner als {von}")

    def farbe(self, eltern: dict, feld: str, ort: str, pflicht: bool = False) -> None:
        wert = eltern.get(feld)
        if wert is None and not pflicht:
            return
        if not isinstance(wert, str) or not HEX.fullmatch(wert):
            self.melde(f"{ort}.{feld}", f"muss #RRGGBB sein, ist {wert!r}")

    def bild(self, eltern: dict, feld: str, ort: str, pflicht: bool = False) -> None:
        wert = eltern.get(feld)
        if wert is None and not pflicht:
            return
        self.pfad(wert, f"{ort}.{feld}")

    def pfad(self, wert: object, ort: str) -> None:
        if not isinstance(wert, str) or not wert:
            self.melde(ort, "muss ein Dateipfad sein")
        elif wert not in self.dateien:
            self.melde(ort, f"nennt {wert!r}, die Datei fehlt im Ergebnisordner")


def pruefe_dateien(p: Pruefung) -> None:
    if len(p.dateien) > MAX_DATEIEN:
        p.melde("Dateien", f"{len(p.dateien)} sind zu viele, erlaubt sind {MAX_DATEIEN}")
    for pfad in sorted(p.dateien):
        if not PFAD.fullmatch(pfad) or ".." in pfad:
            p.melde("Dateien", f"{pfad!r} enthält unerlaubte Zeichen (nur A-Z a-z 0-9 . _ / -)")
        if PRAEFIX + len(pfad) > MAX_SCHLUESSEL:
            p.melde("Dateien", f"{pfad!r} ist zu lang")


def pruefe_farben(p: Pruefung, z: dict, feld: str, ort: str) -> None:
    for f, o in p.eintraege(z, feld, ort):
        p.texte(f, o, "name", pflicht=True)
        p.farbe(f, "hex", o, pflicht=True)
        p.texte(f, o, "einsatz", "wirkung", "begruendung", "farbsprache")
        p.wahr(f, o, "vorlaeufig")
        p.bild(f, "anprobe", o)
        for a, oa in p.eintraege(f, "abstufungen", o):
            p.farbe(a, "hex", oa, pflicht=True)
            if a.get("stufe") not in ("heller", "kern", "tiefer"):
                p.melde(f"{oa}.stufe", f"muss heller, kern oder tiefer sein, ist {a.get('stufe')!r}")
        partner = p.bereich(f, "partner", o)
        kombis = list(p.eintraege(f, "kombinationen", o)) + ([(partner, f"{o}.partner")] if partner else [])
        for k, ok in kombis:
            p.texte(k, ok, "name", pflicht=True)
            p.texte(k, ok, "regel")
            p.farbe(k, "hex", ok, pflicht=True)


def pruefe_messung(p: Pruefung, z: dict, ort: str) -> None:
    for zone, o in p.eintraege(z, "zonen", ort):
        p.texte(zone, o, "zone", pflicht=True)
        p.farbe(zone, "hex", o, pflicht=True)
        p.texte(zone, o, "text", "beschriftung")
        p.wahr(zone, o, "sicher")
        for ton, ot in p.eintraege(zone, "spektrum", o):
            p.farbe(ton, "hex", ot, pflicht=True)
            p.zahl(ton, "anteil", ot, 0, 1)
    for a, o in p.eintraege(z, "color_dna", ort):
        p.texte(a, o, "achse", pflicht=True)
        p.texte(a, o, "wert", pflicht=not a.get("offen"))
        p.texte(a, o, "marke", "bedeutung")
        p.wahr(a, o, "offen", "bloecke")
        p.zahl(a, "position", o, 0, 1)
        if a.get("enden") is not None and len(p.textliste(a, "enden", o)) != 2:
            p.melde(f"{o}.enden", "muss genau zwei Texte haben")
        for i, wert in enumerate(p.liste(a, "skala", o)):
            p.farbe({"hex": wert}, "hex", f"{o}.skala[{i}]", pflicht=True)
    m = p.bereich(z, "messstand", ort)
    if m is not None:
        o = f"{ort}.messstand"
        p.texte(m, o, "titel", "handlung")
        p.zahl(m, "sicher", o)
        p.zahl(m, "gesamt", o)
        for x, ox in p.eintraege(m, "merkmale", o):
            p.texte(x, ox, "merkmal", "status", pflicht=True)
            p.wahr(x, ox, "sicher", "neue_aufnahme")


def pruefe_anprobe(p: Pruefung, z: dict, ort: str) -> None:
    a = p.bereich(z, "anprobe", ort)
    if a is None:
        return
    o = f"{ort}.anprobe"
    p.texte(a, o, "text", "hinweis")
    if not isinstance(a.get("ohne"), dict):
        p.melde(f"{o}.ohne", "muss ein Objekt mit titel und bild sein")
    else:
        p.texte(a["ohne"], f"{o}.ohne", "titel", pflicht=True)
        p.bild(a["ohne"], "bild", f"{o}.ohne", pflicht=True)
    for f, of in p.eintraege(a, "farben", o):
        p.texte(f, of, "name", pflicht=True)
        p.texte(f, of, "farbsprache")
        p.farbe(f, "hex", of, pflicht=True)
        p.bild(f, "bild", of, pflicht=True)


def pruefe_empfehlung(p: Pruefung, z: dict, ort: str) -> None:
    for k, o in p.eintraege(z, "kombinieren", ort):
        p.texte(k, o, "name", pflicht=True)
        p.texte(k, o, "wann")
        if k.get("paar") is not None:
            paar = list(p.eintraege(k, "paar", o))
            if len(paar) != 2:
                p.melde(f"{o}.paar", "muss genau zwei Farben haben")
            anteile = p.liste(k, "anteile", o)
            if k.get("anteile") is not None and len(anteile) != 2:
                p.melde(f"{o}.anteile", "muss genau zwei Zahlen haben")
        elif k.get("oben") and k.get("unten"):
            paar = [(p.objekt(k[seite], f"{o}.{seite}"), f"{o}.{seite}") for seite in ("oben", "unten")]
        else:
            p.melde(o, "braucht paar oder oben und unten")
            paar = []
        for f, of in paar:
            p.texte(f, of, "name", pflicht=True)
            p.farbe(f, "hex", of, pflicht=True)
    v = p.bereich(z, "vorsicht", ort)
    if v is not None:
        o = f"{ort}.vorsicht"
        p.texte(v, o, "art", "titel", pflicht=True)
        p.texte(v, o, "text")
        p.textliste(v, "punkte", o)
        for f, of in p.eintraege(v, "farben", o):
            p.texte(f, of, "name", pflicht=True)
            p.texte(f, of, "warum")
            p.farbe(f, "hex", of, pflicht=True)
            alternative = p.bereich(f, "alternative", of)
            if alternative:
                p.texte(alternative, f"{of}.alternative", "name")
                p.farbe(alternative, "hex", f"{of}.alternative")
    s = p.bereich(z, "schmuck", ort)
    if s is not None:
        o = f"{ort}.schmuck"
        p.texte(s, o, "richtung", "erklaerung")
        for m, om in p.eintraege(s, "metalle", o):
            p.texte(m, om, "name", pflicht=True)
            p.farbe(m, "hex", om)
            p.bild(m, "bild", om)


def pruefe_styling(p: Pruefung, z: dict, ort: str) -> None:
    m = p.bereich(z, "makeup", ort)
    if m is not None:
        o = f"{ort}.makeup"
        p.texte(m, o, "hinweis")
        p.bild(m, "ohne_bild", o)
        looks = list(p.eintraege(m, "looks", o, pflicht=True))
        if not looks:
            p.melde(f"{o}.looks", "braucht mindestens einen Look, sonst muss makeup null sein")
        for look, ol in looks:
            p.texte(look, ol, "name", pflicht=True)
            p.texte(look, ol, "beschreibung", "intensitaet")
            p.bild(look, "bild", ol)
            for t, ot in p.eintraege(look, "teile", ol):
                p.texte(t, ot, "bereich", "name", "finish")
                p.farbe(t, "hex", ot)
                p.farbe(t, "auf_dir_hex", ot)
                p.wahr(t, ot, "unsicher")
    h = p.bereich(z, "haare", ort)
    if h is not None:
        o = f"{ort}.haare"
        p.texte(h, o, "hinweis")
        p.farbe(h, "eigene_hex", o)
        p.bild(h, "jetzt_bild", o)
        p.wahr(h, o, "temperatur_offen")
        for feld in ("vorschlaege", "wenn_warm", "wenn_kuehl"):
            for f, of in p.eintraege(h, feld, o):
                p.texte(f, of, "name", pflicht=True)
                p.texte(f, of, "kategorie", "familie", "harmonie", "veraenderung", "ansatz")
                p.farbe(f, "hex", of, pflicht=True)
                p.farbe(f, "licht_hex", of)
                p.farbe(f, "schatten_hex", of)
                p.textliste(f, "begruendung", of)
                p.bild(f, "bild", of)
    v = p.bereich(z, "vertrauen", ort)
    if v is not None:
        o = f"{ort}.vertrauen"
        p.texte(v, o, "titel", "text", pflicht=True)
        for j, oj in p.eintraege(v, "jahreszeiten", o, pflicht=True):
            p.texte(j, oj, "name", pflicht=True)
            for i, wert in enumerate(p.liste(j, "farben", oj, pflicht=True)):
                p.farbe({"hex": wert}, "hex", f"{oj}.farben[{i}]", pflicht=True)
        for x, ox in p.eintraege(v, "punkte", o, pflicht=True):
            p.texte(x, ox, "titel", "text", pflicht=True)


def pruefe_daten(p: Pruefung, d: dict) -> None:
    try:
        if datetime.fromisoformat(str(d.get("erstellt")).replace("Z", "+00:00")).tzinfo is None:
            p.melde("erstellt", "braucht eine Zeitzone")
    except ValueError:
        p.melde("erstellt", f"muss ISO 8601 sein, ist {d.get('erstellt')!r}")
    status = d.get("status")
    if status not in ("entwurf", "retake"):
        p.melde("status", f"muss entwurf oder retake sein, ist {status!r}")
    gruende = p.textliste(d, "gruende", "data")
    if status == "retake":
        if not any(isinstance(g, str) and g.strip() for g in gruende):
            p.melde("gruende", "braucht bei retake mindestens einen Grund")
        if d.get("zusammenfassung") is not None:
            p.melde("zusammenfassung", "soll bei retake null sein, sonst zeigt die App zugleich einen Farbpass")
    dateien = p.bereich(d, "dateien", "data") or {}
    for i, folie in enumerate(p.liste(dateien, "folien", "dateien")):
        p.pfad(folie, f"dateien.folien[{i}]")
    for feld in ("video", "analysekarte", "farbwerte"):
        p.bild(dateien, feld, "dateien")
    if status == "retake" and d.get("zusammenfassung") is None:
        return
    ort = "zusammenfassung"
    if not isinstance(d.get(ort), dict):
        p.melde(ort, "muss bei entwurf ein Objekt sein")
        return
    z = d[ort]
    p.texte(z, ort, "farbwelt", pflicht=True)
    p.texte(z, ort, "wirkung", "erklaerung")
    p.zahl(z, "basis_bilder", ort)
    p.bild(z, "portrait", ort)
    pruefe_farben(p, z, "kraftfarben", ort)
    pruefe_farben(p, z, "alltagsfarben", ort)
    pruefe_messung(p, z, ort)
    pruefe_anprobe(p, z, ort)
    pruefe_empfehlung(p, z, ort)
    pruefe_styling(p, z, ort)


def pruefe(ordner: Path) -> list[str]:
    pfade = [q.relative_to(ordner) for q in ordner.rglob("*") if q.is_file()]
    dateien = {
        q.as_posix()
        for q in pfade
        if not any(teil.startswith(".") or teil.lower() in UEBERSPRUNGEN for teil in q.parts)
    }
    p = Pruefung(dateien)
    pruefe_dateien(p)
    namen = [name for name in ("data.json", "pass.json") if name in dateien]
    if len(namen) != 1:
        p.melde("Dateien", "genau eine Ergebnisdatei nötig: data.json oder pass.json")
        return p.fehler
    try:
        daten = json.loads((ordner / namen[0]).read_text(encoding="utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError) as fehler:
        p.melde(namen[0], f"ist kein gültiges JSON ({fehler})")
        return p.fehler
    pruefe_daten(p, p.objekt(daten, namen[0]))
    return p.fehler


def main(argv: list[str]) -> int:
    if len(argv) != 2 or not Path(argv[1]).is_dir():
        print("Aufruf: pruefe_ergebnis.py <ergebnisordner>", file=sys.stderr)
        return 2
    fehler = pruefe(Path(argv[1]))
    for zeile in fehler:
        print(f"✗ {zeile}")
    print(f"{len(fehler)} Abweichung(en)." if fehler else "Konform.")
    return 1 if fehler else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
