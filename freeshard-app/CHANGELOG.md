# Files (FreeShard-App) – Änderungen

Release-Pakete aus diesem Repository: Tag `files-vX.Y.Z` auf einem Commit von `main` baut
`.github/workflows/files-release.yml` (Image `ghcr.io/freeshardbase/files`, App-Paket `files-app-X.Y.Z.zip` am
GitHub-Release). Bis einschließlich 1.3.0 kamen die Releases aus Shardwright/factory-sandbox (`ideas/files-release/`,
Upstream-Commit + Patch-Satz); die Patches sind seitdem normale Commits auf `main`.

## Unveröffentlicht

Auf main, noch in keinem Tag (kommt mit dem nächsten Release).

## 1.3.1

Getaggt 2026-12-28: `files-v1.3.1` → `c21dcd29` (factory #531), erstes Release aus diesem Repository. **Benötigt
shard_core `>=0.47.0`** (unverändert seit 1.2.0). Im Tag-Commit stehen die folgenden Einträge noch unter
„Unveröffentlicht“; dieser Abschnitt trägt die Versionszuordnung nach.

- Release-Ort (factory #531): Paket und Image entstehen ab jetzt in FreeshardBase/files aus dem Tag-Commit selbst
  (`freeshard-app/release/build.sh`, ohne Patch-Schritt); Image `ghcr.io/freeshardbase/files` statt
  `ghcr.io/shardwright/files`. NOTICE nennt Repository und Commit statt Upstream-Commit und Patch-Liste.

- Shard-Ordner und AppData (files#449, #516): Der Eigentümer (Files-Rolle `admin` aus dem OIDC-Rollen-Claim) sieht in
  der Seitenleiste „Shard“ (lesen und schreiben) und „AppData“ (nur lesen, ohne Files' eigene Daten); der Speicherbalken
  zeigt beide als eigene Segmente. Nicht teilbar, nicht über Links, Dateianfragen oder `/dav`. Generisch über
  `FILES_EXTRA_ROOTS`, ohne die Einstellung (standalone) unverändert. Auf echten Shards erst wirksam, wenn shard_core den
  Rollen-Claim sendet (freeshard#251); bis dahin sieht niemand die Bereiche (Patch `449-extra-roots`, de Du/Sie + en).

## 1.3.0

Getaggt 2026-12-26: `files-v1.3.0` → `7602a801` (#517, Checkliste `ideas/files-release/v1.3-checkliste.md`). Minor-Release
nach files-v1.2.0 mit den UAT-Korrekturen files#445–448 aus #466 und dem Security-Fix files#443 (#510). files#449
(Zugriff auf Shard-/AppData-Ordner, #516) ist nicht enthalten und folgt in einem späteren Release. **Benötigt shard_core
`>=0.47.0`** (unverändert seit 1.2.0).

Hinweis zu files#445 (#512, keine Files-Änderung, daher kein Release-Patch): Nach dem Update zeigt der Start-Bildschirm
des Shards (Ladebildschirm beim Aufwecken) das neue Files-Logo erst nach einem Neustart des Shards. Ursache: shard_core
cacht das App-Icon des Splash nach App-Namen (`app_error.py` `data_url`, `@lru_cache`); kein Fehler in Files.

- Sicherheit (low): Falsche Passwörter an öffentlichen Links `/s/*` und Dateianfragen `/r/*` zählen je Adresse eine
  IPv6-Adresse als ihr /64, wie Anmeldung und Uploads; wer ein /64 hat, umgeht die Grenze von 20 Fehlversuchen in
  15 min nicht mehr durch Adresswechsel. IPv4 unverändert (files#443, #510, Patches `443-ipv6-link-password-key`,
  `443b-ipv6-request-password-key`).
- Bedienung: Die Seite ist nicht mehr eine halbe Zeile höher als das Fenster; neben der angehefteten Kürzel-Liste
  erscheint keine zweite Scrollleiste mehr, ihr letzter Eintrag ist ganz sichtbar (files#446, #513, Patch
  `446-page-fits-viewport`).
- Favoriten (files#447, #514): neben dem Ort ein Knopf „Ordner öffnen“, der den Ordner des Favoriten mit dem Element
  ausgewählt öffnet; statt „Entfernen“ der gefüllte Stern „Aus Favoriten entfernen“, der nur den Favoriten entfernt, nie
  die Datei. Der Name öffnet den Favoriten wie bisher „Öffnen“ (Patch `447-favourites-open-folder-star`, de Du/Sie + en).
- „Meine Freigaben“ zeigt jeden Eintrag beider Abschnitte (Öffentliche Links, Für Mitglieder freigegeben) als eigene
  Karte wie die Link-Karten im Teilen-Dialog statt als Zeilen mit Trennlinie (files#448, #515, Patch `448-my-shares-cards`).

## 1.2.0

Getaggt 2026-12-24: `files-v1.2.0` → `4f047e92` (#507, Konzept #505, Checkliste `ideas/files-release/v1.2-checkliste.md`). Minor-Release
nach files-v1.1.0, alle UAT-Korrekturen files#431–442 aus #466. **Benötigt shard_core `>=0.47.0`**; auf älteren Shards
startet Files nach dem Update nicht („Shard too old“).

- Tastenkürzel: Alt halten zeigt an den Knöpfen die Taste, die sie auslöst; die Kürzel-Liste lässt sich rechts anheften
  (files#433, #477).
- „Meine Freigaben“ sagt, wo Freigaben und öffentliche Links angelegt werden (Menü ⋮ → „Freigeben“); im Teilen-Dialog
  ist jeder öffentliche Link eine eigene Karte (files#436, #473, Patch `436-share-hint-link-cards`, de Du/Sie + en).
- Oberfläche zeigt nur Ausgeliefertes (#469, files#432/#434/#439): ohne Cloud-Anbieter keine Einträge „Cloud accounts“
  und „Move to the shard“, kein Cloud-Abschnitt in der Speicheranzeige, Direkt-URLs dieser Seiten landen in „My storage“.
  Der Archiv-Import ist direkt in der Seitenleiste erreichbar. Mit konfiguriertem Anbieter ist alles wieder da.
- Kein Abmelden-Knopf im Header (Shard-SSO meldet sofort wieder an); Abmelden bleibt in den Einstellungen.
- Leerer Ordner ohne eigenen Upload-Knopf; der Satz verweist auf „Upload“ in der Werkzeugleiste und auf Ziehen.
- WebDAV-Netzlaufwerk funktioniert auf dem Shard: `/dav` ist in `paths` öffentlich (files#441, #474, Entscheidung Max
  2026-12-17; ohne Schrägstrich für GNOME Dateien, Max 2026-12-20), Schutz allein über App-Passwörter. Grenzen:
  `ideas/files-release/security-mvp.md` „WebDAV `/dav`“.
- Mindest-Core `>=0.47.0` statt `>=0.42.0`: erst shard_core 0.47.0 reicht die Basic-Challenge von `/dav/` an
  WebDAV-Clients durch (0.46.0 ersetzt jedes 401 der App durch die Fehlerseite) (#474, PO 2026-12-19).
- Einstellungen: ausklappbare Netzlaufwerk-Anleitungen für Windows, macOS und Linux (GNOME Dateien, KDE Dolphin) mit
  der Adresse des Shards (Patch `441-desktop-webdav-guide`, de Du/Sie + en).
- Zwei-Fenster-Modus: Drop-Rahmen umrahmt nur den Ordnerinhalt, nicht Breadcrumb/Werkzeugleiste; jede Breadcrumb hebt ihr
  letztes Segment hervor, unabhängig vom Fokus (files#440, #471).
- „Meine Freigaben“ hat einen Knopf „Neue Freigabe“: Datei oder Ordner aus „Mein Speicher“ wählen, dann öffnet der
  bekannte Teilen-Dialog (files#436 Teil 1b, #498, Patch `436b-share-new-button`, de Du/Sie + en).
- Intelligente Ordner sind auffindbar (files#442, #472): nach „Als intelligenten Ordner speichern“ nennt eine Meldung den
  Ort in der Seitenleiste („Sammlungen“), sie haben ein eigenes Icon statt der Lupe, und ihre Ansicht zeigt „Intelligenter
  Ordner“ und die Suchkriterien (Patch `442-smart-folder-findable`, de Du/Sie + en).
- Speicheranzeige als gestapelter Balken (files#439, #478): Dateien, Papierkorb sowie Versionen und laufende Uploads
  farblich getrennt, der Rest ist frei; darunter eine Legende in Worten. Der Balken erscheint auch ohne Speicherlimit:
  „frei“ ist, was das Mitglied noch speichern kann (Limit-Rest bzw. Platz auf dem Shard über der Reserve), keine weitere
  Zahl über die Festplatte (Patch `478-storage-stacked-bar`, de Du/Sie + en).
- Ein Upload-Knopf in der Werkzeugleiste (files#434 Teil 2, #502): „Hochladen“ öffnet ein Menü „Dateien …“ / „Ordner …“
  statt zwei Knöpfen „Hochladen“ und „Ordner hochladen“; das Telefon-Menü bleibt (Patch `434b-one-upload-menu`, de Du/Sie + en).
- Eigenes Logo: Store-/Paket-Icon, Favicon/PWA-Icon und das Zeichen in der Kopfzeile zeigen dasselbe Motiv (Seite mit
  gefalteter Ecke in FreeShard-Farben, files#431, #476). Installierte Apps zeigen das neue Icon erst nach dem Update des Service Workers.

## 1.1.0

Getaggt 2026-12-21: `files-v1.1.0` → `603ddd15` (#493, Checkliste `ideas/files-release/v1.1-checkliste.md`). Minor-Release nach files-v1.0.0.

- Dateianfragen funktionieren für Empfänger ohne Konto: `/r/` ist in `paths` öffentlich (files#437, #467, Entscheidung
  Max 2026-12-17). Grenzen und Restrisiken: `ideas/files-release/security-mvp.md` „Dateianfragen `/r/`“.
- Der Dialog einer Dateianfrage warnt, dass jeder mit dem Link ohne Anmeldung beliebige Dateien auf den Shard hochladen
  kann (Patch `467-request-upload-warning`, de Du/Sie + en).
- Store-Hinweis nennt Dateianfragen.
- Bildvorschau: Vor/Zurück als Pfeil-Icons, X oben rechts, Herunterladen mit Icon, Klick außerhalb schließt (files#435, #470).
- Entf-Taste verschiebt die Auswahl in den Papierkorb, der Papierkorb zeigt Vorschaubilder (files#438, #468).

## 1.0.0

Getaggt 2026-12-09: `files-v1.0.0` → `d6205fe7` (Stand und Belege: `ideas/files-release/v1.0-checkliste.md`).

MVP-Scope:
- Dateien auf dem eigenen Shard: hochladen, herunterladen, Ordner, umbenennen/verschieben/kopieren, Papierkorb mit
  Wiederherstellen, Vorschauen und Thumbnails.
- Anmeldung nur über Shard-SSO (OIDC), kein eigenes Passwort.
- Öffentliche Links (`/s/`), optional mit Passwort; Versuchslimit pro Link und pro Adresse.
- Daten unter `/data` = `user_data/app_data/files` des Shards, damit im Shard-Backup (#423).
- Image per `@sha256:`-Digest gepinnt, Lizenz FSL-1.1-ALv2 und NOTICE im Image und im ZIP (#424).
- Nicht enthalten: Bulwark-Einbettung, Anhänge, URL-Import, Konnektoren (Nicht-Ziele #422).

Änderungen gegenüber files-v0.1.0 (`git diff files-v0.1.0 -- ideas/files-release/release`):
- App-Code unverändert: gleicher Upstream-Commit `1328540`, gleiche Patch-Series (10 Patches).
- Zugriffsregel: `/assets/` öffentlich neben `/s/`, sonst lud die Teilen-Seite für anonyme Empfänger ihr
  Bundle nicht (401) (#433, Entscheidung #425). Wurzel `""` statt `/` privat (Store-Format, #432).
- Paketformat für den Store: `app_meta.json` v1.2 mit `lifecycle`, `minimum_freeshard_version`, `update_check.py` (#432).
- Store-Texte (EN), eigenes Icon, `is_featured: false` (#436, Entwurf, Freigabe im Store-PR-Review).
- Upgrade von 0.1.0 getestet: Daten, Papierkorb, `/s/`-Links und SSO bleiben (#430, #438).

## 0.1.0

Erstes Release (2026-12-04), Tag `files-v0.1.0`. Upstream `1328540` + 10 Patches (`release/PATCHES.md`). Paket
privat bis auf `/s/`.
