# Schnittstelle EStyle-App ↔ Backend

Fassung 1.1 · 31. Dezember 2026 · beschreibt die App im Stand `f88182a`

Dieses Dokument legt fest, was die App sendet und was sie vom Backend erwartet. **MUSS** ist verbindlich, sonst funktioniert die App nicht richtig. **SOLL** ist die Regel, Ausnahmen brauchen einen Grund. **KANN** ist freiwillig.

Behobene Abweichungen und offene Fragen stehen in [Abschnitt 10](#10-abweichungen-und-offene-punkte). Die Abnahme läuft über die [Checkliste in Abschnitt 11](#11-abnahme).

## 1. Überblick

Das Backend besteht aus vier Teilen:

| Teil | Aufgabe | Zugriff der App |
| --- | --- | --- |
| **Worker** (Cloudflare) | gibt kurzlebige Adressen zum Hoch- und Herunterladen aus | direkt, ohne Schlüssel |
| **Speicher** (R2, privat) | hält Aufnahmen und Ergebnisse | nur über diese Adressen |
| **Warteschlange** (Supabase, Tabelle `color_jobs`) | hält Auftrag und Status | mit öffentlichem `anon`-Schlüssel |
| **Auswertung** (Heim-Worker) | rechnet den Farbpass | nie direkt |

Ablauf eines Farbpasses:

1. App → Worker: `POST /create-upload-urls`. Antwort: Auftragsnummer und Upload-Adressen.
2. App → Speicher: ein `PUT` je Aufnahme, nacheinander.
3. App → Warteschlange: Auftrag mit Status `pending` anlegen.
4. App → Warteschlange: Status alle 2,5 Sekunden abfragen, solange die App offen ist.
5. Auswertung: Auftrag übernehmen (`processing`), rechnen, Ergebnis ablegen, Status `done` oder `error` setzen.
6. App → Worker: `POST /create-download-urls` für alle Ergebnisdateien.
7. App → Speicher: ein `GET` je Datei. Danach liegt der Farbpass dauerhaft auf dem Gerät.

Die App braucht drei Einstellungen, die beim Bauen der Seite gesetzt werden: `ESTYLE_WORKER_URL`, `ESTYLE_SUPABASE_URL` und `ESTYLE_SUPABASE_ANON_KEY`. Der `service_role`-Schlüssel und die R2-Schlüssel dürfen **nie** in die App gelangen.

## 2. Allgemeine Regeln

- Alle Anfragen und Antworten sind JSON in UTF-8, außer den Dateien selbst.
- Die App sendet keine Cookies. Sie ruft von `https://eskyna.de` aus auf. Worker und Speicher MÜSSEN diese Herkunft per CORS erlauben, auch bei Fehlerantworten des Workers.
- `job_id` ist eine UUID, die der Worker vergibt. Wer sie kennt, kann den Auftrag lesen. Sie gehört deshalb nicht in öffentlich lesbare Protokolle.
- Zusätzliche Felder in Antworten ignoriert die App. Felder umzubenennen, zu entfernen oder ihren Typ zu ändern, ist ein Bruch der Schnittstelle.

## 3. Hochladen

### 3.1 Upload-Adressen holen

`POST {WORKER_URL}/create-upload-urls`

```json
{
  "files": [
    { "name": "01.jpg", "content_type": "image/jpeg", "size": 3482911 },
    { "name": "02.zip", "content_type": "application/zip", "size": 18233410 }
  ]
}
```

1 bis 12 Dateien. `size` ist die Größe in Bytes. `name` ist nur ein Hinweis, den endgültigen Namen bestimmt der Worker.

| `content_type` | Endung | Höchstgröße |
| --- | --- | --- |
| `image/jpeg` | `jpg` | 25 MB |
| `image/png` | `png` | 25 MB |
| `image/webp` | `webp` | 25 MB |
| `video/mp4` | `mp4` | 80 MB |
| `video/webm` | `webm` | 80 MB |
| `video/quicktime` | `mov` | 80 MB |
| `application/zip` (EStyle Lichtfoto) | `zip` | 40 MB |

1 MB = 1024 × 1024 Bytes. Videos dürfen höchstens 60 Sekunden lang sein. Das prüft nur die App, und nur wenn der Browser die Dauer lesen kann. Die Auswertung MUSS deshalb auch mit längeren Videos umgehen können.

Antwort `200`:

```json
{
  "job_id": "7b0c1f0e-8f0a-4c54-9a55-0d6f1f8f2f11",
  "uploads": [
    {
      "name": "01.jpg",
      "key": "inputs/7b0c1f0e-8f0a-4c54-9a55-0d6f1f8f2f11/01.jpg",
      "url": "https://…",
      "content_type": "image/jpeg",
      "size": 3482911
    }
  ]
}
```

- `uploads` MUSS gleich viele Einträge in **derselben Reihenfolge** wie `files` haben. Die App ordnet nach Position zu.
- `key` MUSS dem Muster `inputs/<job_id>/<NN>.<endung>` folgen, `NN` zweistellig ab `01`.
- Jede Adresse MUSS 10 Minuten gelten.

### 3.2 Dateien hochladen

`PUT {url}` mit dem Dateiinhalt und dem Header `Content-Type`, genau wie in `content_type` angegeben. Er ist Teil der Signatur.

- Jeder Status von 200 bis 299 gilt als Erfolg, alles andere bricht den Vorgang ab.
- Fotos kommen unverändert an, mit allen Metadaten (auch Ort und Zeit, falls enthalten).
- Der Speicher MUSS `PUT` und `GET` mit beliebigen Headern von `https://eskyna.de` erlauben. Die App zeigt den Upload-Fortschritt an, der Browser schickt daher immer eine CORS-Voranfrage.

### 3.3 Auftrag anlegen

`POST {SUPABASE_URL}/rest/v1/color_jobs`

Header: `apikey: <anon>`, `Authorization: Bearer <anon>`, `Prefer: return=minimal`

```json
{
  "id": "7b0c1f0e-8f0a-4c54-9a55-0d6f1f8f2f11",
  "status": "pending",
  "input_files": ["inputs/7b0c1f0e-8f0a-4c54-9a55-0d6f1f8f2f11/01.jpg"],
  "customer_email": null,
  "customer_name": "Anna"
}
```

| Feld | Regel |
| --- | --- |
| `id` | die `job_id` aus 3.1 |
| `status` | immer `pending` |
| `input_files` | 1 bis 12 Schlüssel aus 3.1, alle unter `inputs/<id>/` |
| `customer_email` | `null` oder gültige Adresse, höchstens 200 Zeichen |
| `customer_name` | `null` oder Vorname, höchstens 40 Zeichen |

Das Backend MUSS alles andere ablehnen. Mit dem `anon`-Schlüssel darf man nur anlegen, nicht auflisten, ändern oder löschen.

Die App legt den Auftrag erst an, wenn **alle** Dateien hochgeladen sind. Schlägt etwas fehl, beginnt sie beim nächsten Versuch von vorn, mit neuer `job_id`.

## 4. Status abfragen

`POST {SUPABASE_URL}/rest/v1/rpc/color_job` mit `{ "job_id": "…" }` und denselben Schlüssel-Headern

Antwort `200` mit dem Auftrag als Objekt, oder `null`, wenn es ihn nicht gibt:

```json
{
  "id": "7b0c1f0e-8f0a-4c54-9a55-0d6f1f8f2f11",
  "status": "done",
  "result_manifest": { "data": "…", "files": [] },
  "error_message": null
}
```

| `status` | Bedeutung | Das zeigt die App |
| --- | --- | --- |
| `pending` | wartet | „Deine Fotos werden ausgewertet“, fragt weiter ab |
| `processing` | wird gerechnet | wie `pending` |
| `done` | Ergebnis liegt bereit | lädt das Ergebnis herunter |
| `error` | gescheitert | `error_message` und einen Knopf für einen neuen Versuch |

- Andere Statuswerte sind nicht erlaubt.
- `null` als Antwort heißt für die App: Die Mappe gibt es nicht mehr. Sie **vergisst dann den Zugang und beginnt von vorn**. Das Backend DARF eine Zeile deshalb nicht löschen, solange die App sie abfragen könnte. Die App fragt den letzten Auftrag bei jedem Öffnen ab, auch wenn der Farbpass schon auf dem Gerät liegt.
- `error_message` erscheint wortwörtlich. Sie MUSS ein deutscher Satz in Du-Form sein, ohne technische Einzelheiten.
- Bei `done` MUSS `result_manifest` gefüllt sein und jede Datei darin bereits im Speicher liegen.
- Jeder Auftrag MUSS irgendwann `done` oder `error` erreichen. Die App hat kein eigenes Zeitlimit und wartet sonst endlos.

## 5. Ergebnis abholen

### 5.1 Dateiliste (`result_manifest`)

```json
{
  "data": "results/<job_id>/data.json",
  "files": [
    {
      "path": "data.json",
      "key": "results/<job_id>/data.json",
      "content_type": "application/json",
      "bytes": 18234
    },
    {
      "path": "karussell/01_titel.png",
      "key": "results/<job_id>/karussell/01_titel.png",
      "content_type": "image/png",
      "bytes": 412331
    }
  ]
}
```

- `data` MUSS der `key` der Ergebnisdatei sein, und diese MUSS auch in `files` stehen.
- `path` ist der Pfad innerhalb des Ergebnisordners. `key` MUSS `results/<job_id>/` + `path` sein.
- `files` MUSS **1 bis 80 Einträge** ohne Doppelte haben. Die App fragt alle in einem Aufruf an. Ist eine Datei zu viel, scheitert der ganze Farbpass.
- `path` DARF nur `A–Z a–z 0–9 . _ / -` enthalten, also **keine Umlaute und Leerzeichen**, und kein `..`. `key` hat höchstens 240 Zeichen.
- Es DARF nur eine Ergebnisdatei geben: `data.json` oder `pass.json`, nicht beide.
- Die Liste SOLL nur Dateien enthalten, die die App braucht. Alles darin wird auf das Handy geladen.

### 5.2 Download-Adressen holen

`POST {WORKER_URL}/create-download-urls`

```json
{ "job_id": "…", "keys": ["results/<job_id>/data.json"] }
```

Antwort `200`:

```json
{ "urls": { "results/<job_id>/data.json": "https://…" } }
```

Für **jeden** angefragten Schlüssel MUSS eine Adresse zurückkommen, die 10 Minuten gilt.

### 5.3 Dateien herunterladen

`GET {url}` je Datei, nacheinander. Der `Content-Type` MUSS stimmen, denn Bilder und Film zeigt der Browser danach an. Fehlt eine einzige Datei, gilt der ganze Farbpass als nicht geladen.

## 6. Ergebnisdatei `data.json`

### 6.1 Grundgerüst

```json
{
  "erstellt": "2026-12-31T10:15:00+01:00",
  "aufnahmen": 3,
  "status": "entwurf",
  "gruende": [],
  "zusammenfassung": { "farbwelt": "Warm und klar" },
  "dateien": {
    "folien": ["karussell/01_titel.png"],
    "video": "karussell.mp4",
    "analysekarte": null,
    "farbwerte": null
  }
}
```

| Feld | Regel |
| --- | --- |
| `erstellt` | MUSS: ISO 8601 mit Zeitzone, bei jedem Ergebnis neu. Die App erkennt daran ein neues Ergebnis. |
| `status` | MUSS: `entwurf` (Farbpass fertig) oder `retake` (andere Aufnahmen nötig) |
| `gruende` | bei `retake` mindestens ein Eintrag, sonst `[]`. Erscheint wortwörtlich als Liste bei der Kundin. |
| `zusammenfassung` | bei `entwurf` MUSS sie da sein, bei `retake` SOLL sie `null` sein |
| `dateien.folien` | Bilder in Anzeigereihenfolge, KANN leer sein |
| `dateien.video` | MP4 oder `null` |
| `aufnahmen`, `dateien.analysekarte`, `dateien.farbwerte` | KANN: zeigt die App derzeit nicht an |

Ein `retake` ist **kein Fehler**. Der Auftrag bekommt dafür den Status `done`.

### 6.2 Regeln für alle Felder

- **Farben** MÜSSEN `#RRGGBB` sein. Andere Schreibweisen blendet die App aus.
- **Bildpfade** sind relativ zum Ergebnisordner und MÜSSEN in der Dateiliste stehen.
- **Listen** MÜSSEN Listen sein, auch mit nur einem Eintrag. Fehlt der Inhalt: `[]`.
- **Bereiche ohne Inhalt** MÜSSEN `null` sein, nicht ein leeres Objekt. Die App blendet sie dann aus.
- **Texte** erscheinen wortwörtlich: Deutsch, Du-Form, kein HTML.

### 6.3 `zusammenfassung`

| Feld | Typ | Inhalt |
| --- | --- | --- |
| `farbwelt` | Text, MUSS | Überschrift des Farbpasses. **Ist sie leer, zeigt die App gar kein Ergebnis.** |
| `wirkung` | Text | Satz unter der Überschrift |
| `erklaerung` | Text | Herleitung („Was das für dich heißt“) |
| `basis_bilder` | Zahl | Anzahl der gemessenen Aufnahmen |
| `portrait` | Bildpfad oder `null` | Titelbild |
| `kraftfarben` | Liste [Farbe](#farbe) | Farben nah am Gesicht |
| `alltagsfarben` | Liste [Farbe](#farbe) | Grundfarben |
| `zonen` | Liste [Zone](#zone) | gemessene Haut, Augen, Lippen, Haare |
| `color_dna` | Liste [Achse](#achse) | Temperatur, Helligkeit, Klarheit, Kontrast |
| `kombinieren` | Liste [Kombination](#kombination) | Farbpaare |
| `messstand` | [Messstand](#messstand) oder `null` | Quality Gate |
| `anprobe` | [Anprobe](#anprobe) oder `null` | Farben am eigenen Foto |
| `vorsicht` | [Vorsicht](#vorsicht) oder `null` | ungünstige Farben |
| `schmuck` | [Schmuck](#schmuck) oder `null` | Metalle |
| `makeup` | [Make-up](#make-up) oder `null` | Looks |
| `haare` | [Haare](#haare) oder `null` | Haarfarben |
| `vertrauen` | [Vertrauen](#vertrauen) oder `null` | Vergleich mit den Jahreszeiten |

### 6.4 Bausteine

Fett gedruckte Felder sind Pflicht, alle anderen dürfen fehlen oder leer sein.

#### Farbe

| Feld | Inhalt |
| --- | --- |
| **`name`**, **`hex`** | Name und Farbwert |
| `einsatz`, `wirkung`, `begruendung`, `farbsprache` | Texte für das Detailblatt |
| `vorlaeufig` | `true` zeigt die Marke „vorläufig“ |
| `abstufungen` | Liste aus `{ stufe, hex }`, `stufe` ist `heller`, `kern` oder `tiefer` |
| `kombinationen` | Liste aus `{ name, hex, regel }` |
| `partner` | `{ name, hex, regel }` oder `null` |
| `anprobe` | Bildpfad oder `null`: Foto in dieser Farbe |

Die App zeigt zusätzlich, wie aus allen verglichenen Farben die eigenen werden („124 Farben verglichen“). Die Liste dafür steht in der App (`BIBLIOTHEK` in `static/js/logik.js`, Stand `estyle_vision` 0.2.0). Enthält das Ergebnis eine Farbe, die dort fehlt, entfällt diese Darstellung. **Ändert sich die Farbbibliothek der Auswertung, MUSS die Liste in der App mitgeändert werden.**

#### Zone

| Feld | Inhalt |
| --- | --- |
| **`zone`**, **`hex`** | Name (z. B. „Haut“) und Farbwert |
| `text`, `beschriftung` | Beschreibung |
| `sicher` | `true`, wenn sicher gemessen |
| `spektrum` | Liste aus `{ hex, anteil }`, `anteil` von 0 bis 1, zusammen etwa 1 |

#### Achse

| Feld | Inhalt |
| --- | --- |
| **`achse`** | Name, z. B. „Temperatur“ |
| **`wert`** | Ergebnis in Worten |
| `offen` | `true` zeigt „Noch offen“ statt `wert` |
| `marke`, `bedeutung` | kurze Texte |
| `position` | 0 bis 1 auf der Skala oder `null` |
| `enden` | genau zwei Texte: links und rechts |
| `skala` | Liste von Farbwerten |
| `bloecke` | `true`: Farbblöcke statt Verlauf |

Fehlt `bedeutung` oder `skala` bei Temperatur, Helligkeit, Klarheit oder Kontrast, ergänzt die App eigene Texte und eine Skala aus drei Blöcken. Der Punkt zeigt dann die Klasse aus `wert`, keinen Messwert.

Der Status im [Messstand](#messstand) hat Vorrang: Ist das gleichnamige Merkmal nicht `sicher`, zeigt die App „Noch offen“. Enthält der Status „Einschätzung“, zeigt sie `wert` mit dieser Marke.

#### Kombination

**`name`**, `wann` und **eine** der beiden Formen, sonst wird der Eintrag ausgeblendet:

- `paar`: genau zwei `{ name, hex }`, dazu `anteile` mit zwei Prozentzahlen (z. B. `[70, 30]`) oder `null`
- `oben` und `unten`: je `{ name, hex }`

#### Messstand

`titel`, `sicher` (Anzahl), `gesamt` (Anzahl), `handlung` und `merkmale`: Liste aus `{ merkmal, status, sicher, neue_aufnahme }`. `sicher` und `neue_aufnahme` sind je Merkmal `true` oder `false`.

#### Anprobe

```json
{
  "text": "",
  "hinweis": "Als Stoff über den Schultern.",
  "ohne": { "titel": "Dein Foto", "bild": "app/anprobe_ohne.jpg" },
  "farben": [
    { "name": "Koralle", "hex": "#E2725B", "bild": "app/anprobe_1.jpg", "farbsprache": "" }
  ]
}
```

**`ohne` MUSS ein Objekt mit `titel` und `bild` sein.** Bei `null` bricht die Anzeige des Farbpasses ab. `name` SOLL dem Namen der Kraftfarbe entsprechen, dann führt das Bild zum Detailblatt.

#### Vorsicht

**`art`** (Text), **`titel`**, `text`, `punkte` (Liste von Texten) und `farben`: Liste aus `{ name, hex, warum, alternative: { name, hex } }`. Ohne `titel` bleibt der Bereich verborgen.

#### Schmuck

`richtung`, `erklaerung` und `metalle`: Liste aus `{ name, hex, bild }`. Ohne `bild` zeigt die App einen Farbpunkt.

#### Make-up

| Feld | Inhalt |
| --- | --- |
| `hinweis` | Text |
| `ohne_bild` | Bildpfad oder `null`. Bilder erscheinen nur, wenn `ohne_bild` **und** das Bild des Looks da sind. |
| **`looks`** | **mindestens ein** Look, sonst MUSS `makeup` `null` sein |

Look: **`name`**, `beschreibung`, `intensitaet`, `bild` und `teile`: Liste aus `{ bereich, name, hex, auf_dir_hex, finish, unsicher }`.

#### Haare

| Feld | Inhalt |
| --- | --- |
| `hinweis` | Text |
| `eigene_hex` | gemessene Haarfarbe oder `null` |
| `jetzt_bild` | Bildpfad oder `null` |
| `vorschlaege` | Liste von Haarfarben |
| `temperatur_offen` | `true` zeigt zusätzlich `wenn_warm` und `wenn_kuehl` |
| `wenn_warm`, `wenn_kuehl` | Listen von Haarfarben |

Haarfarbe: **`name`**, **`hex`**, `kategorie`, `familie`, `licht_hex`, `schatten_hex`, `harmonie`, `veraenderung`, `ansatz`, `bild` und `begruendung`. **`begruendung` MUSS eine Liste von Texten sein**, ein einzelner Text bricht die Anzeige ab.

#### Vertrauen

Wenn nicht `null`, sind alle Felder Pflicht: **`titel`**, **`text`**, **`jahreszeiten`** (Liste aus `{ name, farben }`, `farben` ist eine Liste von Farbwerten) und **`punkte`** (Liste aus `{ titel, text }`).

## 7. Pflichten der Auswertung

1. Den ältesten offenen Auftrag übernehmen und auf `processing` setzen.
2. Nur Dateien aus `input_files` laden, und nur unter `inputs/<job_id>/`.
3. Fotos, Videos und Lichtfotos in beliebiger Mischung annehmen. Ein einzelnes unbrauchbares Bild DARF den Auftrag nicht scheitern lassen, wenn andere brauchbar sind.
4. Alle Ergebnisdateien hochladen, **erst danach** `result_manifest` und `done` in einem Schritt setzen.
5. Reichen die Aufnahmen nicht: `done` mit `retake`. Bei technischem Fehler: `error` mit `error_message`.
6. Nach Erfolg `inputs/<job_id>/` löschen.
7. Wenn eine E-Mail-Adresse angegeben ist, SOLL nach Erfolg eine Nachricht hinausgehen. Die Adresse dient nur diesem Zweck.

Es DARF nur **eine** Auswertung gleichzeitig laufen. Der heutige Heim-Worker übernimmt auch Aufträge im Status `processing` (für den Neustart nach einem Absturz). Zwei gleichzeitig würden denselben Auftrag doppelt rechnen.

## 8. EStyle Lichtfoto (`application/zip`)

Ein ZIP ohne Kompression mit `metadaten.json` und den Bildern `bild_1.png`, `bild_2.png` und so weiter, in Aufnahmereihenfolge.

| Variante | Rollen der Bilder in Reihenfolge |
| --- | --- |
| normal (4 Bilder) | `umgebung`, `display_licht`, `display_licht`, `umgebung` |
| mit Farblicht (10 Bilder) | `umgebung`, `display_licht`, `display_licht`, `umgebung`, `display_rot`, `umgebung`, `display_gruen`, `umgebung`, `display_blau`, `umgebung` |

Wichtige Felder in `metadaten.json`:

| Feld | Inhalt |
| --- | --- |
| `format` | immer `estyle-aufnahme/1` |
| `erstellt` | Zeitpunkt, ISO 8601 in UTC |
| `app` | `{ name, version }` |
| `kamera.sperre.weissabgleich` | `fest`, `gesperrt`, `fehlgeschlagen` oder `nicht_unterstuetzt` |
| `kamera.sperre.weissabgleich_kelvin` | Zahl oder `null` |
| `kamera.sperre.belichtung` | `gesperrt`, `fehlgeschlagen` oder `nicht_unterstuetzt` |
| `umgebung.studienmodus` | `true` bei Farblicht |
| `eignung_vor_ort` | `{ geeignet, hinweise }`: Einschätzung der App, nicht verbindlich |
| `bilder[]` | `datei`, `rolle`, `zeit_ms`, `breite`, `hoehe`, `mittel_rgb_gesicht`, `mittel_rgb_rand`, `displayfarbe`, `einstellungen` |

- Die App nimmt Lichtfotos bewusst großzügig an. **Viele taugen nicht für den Lichtabgleich.** Das Backend MUSS selbst prüfen und in diesem Fall die Bilder mit der Rolle `umgebung` als normale Fotos verwenden.
- Die Bilder haben höchstens 1280 Pixel an der langen Seite. Innerhalb eines Pakets sind alle gleich groß. Ältere Pakete können bis zu 1920 Pixel haben.
- Auf dem iPhone ist `weissabgleich` in der Regel `nicht_unterstuetzt`. Das ist der Normalfall, kein Fehler.
- Die Farblicht-Bilder DÜRFEN den Farbpass nicht verändern. Das sagt die App der Kundin zu.
- `mittel_rgb_gesicht` und `mittel_rgb_rand` können `null` sein.

## 9. Fehler, Grenzen und Fristen

Fehlerantworten des Workers haben immer die Form `{ "meldung": "…" }`. Der Text erscheint wortwörtlich in der App.

| Status | Wann |
| --- | --- |
| `400` | Anfrage unvollständig, falsches Format, Datei zu groß, zu viele Dateien |
| `403` | Aufruf nicht von einer erlaubten Herkunft |
| `404` | unbekannter Pfad |
| `405` | andere Methode als `POST` |
| `413` | Anfrage länger als 32 000 Zeichen |
| `429` | mehr als 10 Anfragen je Minute und IP-Adresse |
| `500`, `503` | Störung oder fehlende Einrichtung |

So reagiert die App:

- **Beim Hochladen:** Jeder Fehler bricht ab. Die Kundin kann es erneut versuchen.
- **Beim Status abfragen:** Fehler werden ignoriert, die App fragt weiter.
- **Beim Abholen:** Bei Netzfehlern und Status ab 500 versucht sie es von selbst weiter. Bei 400 bis 499 zeigt sie einen Fehler.

| Frist | Dauer |
| --- | --- |
| Adressen zum Hoch- und Herunterladen | 10 Minuten |
| Aufnahmen im Speicher | bis zum Erfolg, sonst höchstens 2 Tage |
| Ergebnisse im Speicher | 14 Tage |

Diese Löschfristen sind der Kundin in der Einwilligung zugesagt. Wer sie ändert, muss auch den Einwilligungstext ändern.

## 10. Abweichungen und offene Punkte

Stand der Prüfung des Heim-Workers (`home-worker/`) und der Analyse `estyle_vision` 0.2.0 gegen dieses Dokument.

**Behoben am 31.12.2026 im Heim-Worker.** Eine andere Installation des Heim-Workers braucht dieselben Änderungen in `analysiere.py` und `worker.py`.

| Nr. | Befund | Jetzt |
| --- | --- | --- |
| A1 | `anprobe.ohne` kam als Bildpfad statt als `{ titel, bild }`. | richtiges Format; ohne Vergleichsfoto ist `anprobe` `null` |
| A2 | Bei `retake` landeten alle internen Hinweise in `gruende`. | verständliche Gründe; die internen Hinweise stehen nur im Protokoll |
| A3 | Bei `retake` war `zusammenfassung` teils gefüllt. | immer `null` |
| A4 | Zahl und Namen der Ergebnisdateien wurden nicht geprüft, interne Dateien zählten mit. | nur in der Ergebnisdatei genannte Dateien werden hochgeladen; Verstöße gegen die Grenzen enden als `error` |
| A5 | Fehlte das Modell zur Gesichtserkennung, kam `retake` statt `error`. | `error` |

**Gemeinsam zu entscheiden**

| Nr. | Frage |
| --- | --- |
| O1 | Die Fassung der Einwilligung bleibt auf dem Gerät. Braucht das Backend einen Nachweis, welcher Fassung zugestimmt wurde? Bitte mit der für Datenschutz zuständigen Person klären. |
| O2 | „Komplett neu starten“ löscht nur auf dem Gerät. Soll es einen Weg geben, auch Aufnahmen und Ergebnis online sofort zu löschen? |
| O3 | Name und E-Mail-Adresse bleiben ohne Frist in `color_jobs`. Welche Löschfrist soll gelten? Die Zeile selbst muss abfragbar bleiben (Abschnitt 4). |
| O4 | `color_job` gibt die ganze Zeile zurück, auch Name und E-Mail-Adresse. Die App braucht nur `id`, `status`, `result_manifest` und `error_message`. Empfehlung: auf diese vier Felder beschränken. |
| O5 | Die Dateigröße wird nur nach Angabe der App geprüft, der Speicher erzwingt sie nicht. Reicht das? |
| O6 | Bei langsamer Verbindung können 10 Minuten für viele große Videos knapp werden. Soll die Frist länger sein? |

## 11. Abnahme

**Ergebnis automatisch prüfen.** Das Skript [`pruefe_ergebnis.py`](pruefe_ergebnis.py) prüft einen fertigen Ergebnisordner gegen die Abschnitte 5.1 und 6. Es braucht nur Python 3.9 oder neuer:

```bash
python3 docs/pruefe_ergebnis.py <ergebnisordner>
```

Rückgabewert `0` heißt konform, `1` heißt Abweichungen (sie werden aufgelistet). Das Backend SOLL es nach jeder Analyse vor dem Hochladen ausführen, nachdem interne Dateien entfernt sind. Der Heim-Worker macht das und schreibt Abweichungen ins Protokoll.

**Von Hand prüfen:**

- [ ] Ein Foto, ein Video und ein Lichtfoto in einem Auftrag ergeben einen Farbpass.
- [ ] Ein Lichtfoto vom iPhone (`nicht_unterstuetzt`) allein ergibt einen Farbpass oder ein `retake`, keinen `error`.
- [ ] Ein Lichtfoto mit Farblicht (10 Bilder) wird angenommen.
- [ ] Unbrauchbare Aufnahmen ergeben `done` mit `retake` und verständlichen Gründen.
- [ ] Ein Absturz der Analyse ergibt `error` mit verständlicher Meldung.
- [ ] 12 Aufnahmen werden angenommen, 13 mit `400` abgelehnt.
- [ ] Ein Auftrag mit fremden Pfaden in `input_files` wird abgelehnt.
- [ ] Mit dem `anon`-Schlüssel lassen sich Aufträge weder auflisten noch ändern.
- [ ] Nach Erfolg ist `inputs/<job_id>/` leer.
- [ ] Der fertige Farbpass öffnet sich in der App auch offline.

## Änderungen

| Fassung | Datum | Inhalt |
| --- | --- | --- |
| 1.1 | 31.12.2026 | Abweichungen A1 bis A5 im Heim-Worker behoben, Regeln unverändert |
| 1.0 | 31.12.2026 | erste Fassung |
