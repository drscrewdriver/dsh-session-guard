# Änderungsprotokoll

Alle nennenswerten Änderungen an `dsh-session-guard` werden hier festgehalten. Versionen folgen semver.

- [English changelog](./CHANGELOG.md)
- [日本語 changelog](./CHANGELOG.ja.md)
- [한국어 changelog](./CHANGELOG.ko.md)
- [Changelog en français](./CHANGELOG.fr.md)
- [Changelog auf Deutsch](./CHANGELOG.de.md)
- [Changelog in italiano](./CHANGELOG.it.md)
- [Changelog auf Russisch](./CHANGELOG.ru.md)
- [Changelog en español](./CHANGELOG.es.md)
- [Changelog em português](./CHANGELOG.pt.md)

> **Stand der Übersetzung:** bis **4.3.0** (2026-11-19) gepflegt; Änderungen ab **4.3.1** stehen ausschließlich im [englischen Änderungsprotokoll](./CHANGELOG.md).

## 4.3.0 (2026-11-19)

- **Integrierte 2027-Tabelle: 34 Zeilen = 29 Ruhetage + 5 Nacharbeitstage** (Staatsratsmitteilung content_7085102, maschinell über holiday-cn gelesen; Snapshot-Fingerabdruck `sha256:8f999d47…9780331af`). Bisher deckte der integrierte Stand nur 2026 ab, 2027 hing also vollständig am Netz: eine Offline-Maschine — oder eine mit `DSH_SESSION_GUARD_HOLIDAY_FETCH=0` festgelegte — beurteilte die 10-tägige Frühlingsfest-Pause und alle 5 Nacharbeit-Wochenenden falsch. Die integrierte Tabelle fängt das jetzt ab: **korrekte Ruhetag-Semantik ganz ohne Netz**.
- Die 5 Nacharbeitstage: 2027-01-31 (So), 2027-02-14 (So), 2027-05-08 (Sa), 2027-09-26 (So), 2027-10-09 (Sa) — alle am Wochenende, sie treten normal in die Peak-Prüfung ein; Frühlingsfest 2/5–2/13 und Nationalfeiertag 10/1–10/7 bleiben ganztägig außerhalb der Peak-Zeit.
- Das Netzverhalten ist unverändert: stimmt der entfernte Fingerabdruck mit dem integrierten überein, rückt nur der Prüfzeitpunkt vor (kein Schreiben); bei Abweichung überschreibt die entfernte Tabelle den integrierten Stand innerhalb des 24-h-Budgets und landet im Cache — der integrierte Stand ist eine Untergrenze, keine Sperre.
- Tests: neue Strukturprüfungen für `BUILTIN_2027` (34/29/5, Nacharbeitstage müssen auf ein Wochenende fallen, zusammenhängende Läufe von Frühlingsfest und Nationalfeiertag, Jahreskonsistenz, Fingerabdruck, der den Snapshot festnagelt — eine Änderung der vorgelagerten Tabelle macht den Test rot); `BUILTIN_TABLES` als zweijährig, sortiert und entdoppelt geprüft; die Store-Fixtures wandern auf 2028 (2026 und 2027 sind jetzt beide integriert, 2028 ist das einzige Jahr, das noch „integriert fehlt → abgerufen" abdeckt), dazu die Zusicherung, dass der Offline-Modus den Frühlingsfest-Nacharbeitstag 2027 weiterhin erkennt. Enthält außerdem die noch unveröffentlichte 4.2.13-Arbeit: das pt-BR-Locale und die Peer-Aufzählung `0.2.2-rc.2`…`rc.5`. Vollständiger Lauf: 291 Tests / 291 bestanden / 0 fehlgeschlagen (Lint sauber).

## 4.2.1 — 2026-10-17 (Host-Aufzählung: +0.2.1-rc.1)

### Fixed
- `engines.dsh` und die vier `@deepseek-ai/dsh-client-*`-Peers ergänzen `|| 0.2.1-rc.1` (exakte 16-Host-Aufzählung); das Kompatibilitäts-Gate des Hosts akzeptiert damit DSH `0.2.1-rc.1`.
- `engines.dsh` in `dsh.plugin.json` auf dieselbe 16-Host-Aufzählung ausgerichtet (vorher der Bereich `>=0.2.0-rc.1 <0.2.1-0`); das Gate liest nur `package.json`, aber beide Listen dürfen nicht auseinanderlaufen.
- Kompatibilitätsaussage im README (zh/de/es/fr/it/ru) mit der Aufzählung synchronisiert. Kein Verhaltenswechsel in dieser Version.

## 4.2.0 — 2026-10-17

### Neu
- Kenntnis gesetzlicher Feiertage (src/holidays.js + src/holiday-store.js). Integrierter 2026-Endstand: 39 Zeilen = 33 Ruhetage + 6 Nacharbeitstage (holiday-cn, Staatsratsmitteilungen). Striktes Parsen (führender-null Datums, isOffDay boolsch, Jahresüberschreitung abgewiesen); sha256-Fingerabdruck nur über Entscheidungsfelder — Formulierungs-/Reihenfolge-Edits erzeugen keinen Pseudo-Change. Cache-Datei $DSH_HOME/.dsh/session-guard/holidays/<year>.json verifiziert ihren Fingerabdruck beim Laden: Abweichung verwirft den Cache (builtin-Fallback) und loest einen Reload aus. Auto-Refresh: Startpruefung + stuendliche ensureFresh; betroffene Jahre = Peking-Jahr, Nov/Dez ergaenzen das Folgejahr (Dezember-Meldung landet ohne Release); jsDelivr primaer, raw.githubusercontent als Ausweich, 10 s Timeout; atomarer tmp+rename-Schreibvorgang nur bei Fingerabdruck-Aenderung; 24-h-Budget; durchgaengig fail-open. DSH_SESSION_GUARD_HOLIDAY_FETCH=0 nagelt Offline/Builtin fest.
- Deklarative Schalter holidayMode und holidayAutoFetch (beide Standard an). /session-guard/status liefert holidayMode + holidays[] pro Jahr (Quelle / Fingerabdruck / abrufZeit / Anzahl).

### Geaendert
- weekendMode auf Ruhetag-Semantik gehoben: gesetzliche Feiertage ganztags auerhalb der Peak-Zeit; Nacharbeit-WE treten normal in die Peak-Prüfung; nextOffPeakInstant-Vorschau 7 -> 14 Tage, tabellenbewusst. holidayMap reitet via readCfg auf cfg — alle shouldPause-Konsumenten (Scheduler-Tick / request-guard / step-gate / Release-Timer) ohne Signaturbruch.

### Behoben
- Family-Claim-Rang 1 -> 2, buendig zur eingefrorenen Gewichtsleiter (_tools/family-rank.mjs, einzige Quelle).

## 4.1.16 — 2026-10-14 (Manifestgleichheit; nachgetragener 4.1.15-Eintrag)

### Behoben

- `dsh.plugin.json` trägt jetzt dieselbe Version wie `package.json`. Das veröffentlichte
  4.1.15-Tarball nannte noch 4.1.14 (nachgeprüft durch Download aus dem Registry).
- Keine Verhaltensänderung.
- Test repariert: der strukturelle Fixpunkt in `tests/settings-bridge.test.mjs` verlangte noch
  den entfernten Zahnrad-Einstieg, die Suite war seit 4.1.15 rot. Jetzt wird seine Abwesenheit zugesagt.

## 4.1.15 — 2026-10-08 (nachgetragen: der Eintrag fehlte bei Veröffentlichung)

### Entfernt

- Die Shell-Platzierung `shell.overlay` entfällt: der fest rechts unten sitzende Zahnrad-Knopf und
  seine schwebende Ebene sind weg (`src/client/shell-overlay.tsx` gelöscht). Der Einstieg in die
  Einstellungen läuft nur noch über die Host-Einstellungsseite.

## 4.1.14 — 2026-10-08

### Entfernt

## 4.1.13 — 2026-10-08

### Behoben — Bridge-Deskriptor-Skelett auf ≤0.1.5 (durch 5-Zellen-Gate aufgedeckt)

- **Das describe-`value` des Hosts ist auf ≤0.1.5 ein Feldskelett** (empirisch: `{enabled:{},…}`, echte Werte in `base`+`user`-Schichten). Alte Generationen konsumierten `descriptor.value` roh — `officialProviders` kam als `{}` an (truthy, kein Array, für `?? []` unsichtbar), `values.join` in `ListRow` warf, und der ganze `dsh-family.tab`-Slot starb mit. `descriptorPlainValue()` erkennt das Skelett und rekonstruiert `{...base, ...user}`.
- **Kartenfeld-Sanitisierung (Deep Defense)**: Ein Renderfehler tötet den ganzen Familientab — `ListRow`-Eingaben via `toList()` entschärft, `拦截方式`-Select fällt auf `hold` zurück.
- Verifiziert am 5-Zellen-Farm-Gate: ge-seedeter Wert `321123` per Bridge (0.1.0/0.1.5) bzw. nativ (0.1.7) zurückgelesen.

## 4.0.0 — 2026-09-29

### Geändert
- **Anpassung an die DSH-0.2.0-Linie**: `engines.dsh` und die vier `@deepseek-ai/dsh-client-*`-Peers wechseln zu `>=0.2.0-rc.1 <0.2.1-0` (ersetzt die 0.1.7-Bereiche); npm-dist-tag `dsh-0.2.0`; Manifest-Version auf `4.0.0` ausgerichtet. Die pluginseitige API-Oberfläche (Manifest / Settings / HMR / Slots / Session v4) ist gegenüber 0.1.7 unverändert — keine Änderungen am Laufzeitcode.
- Untergrenze des `@deepseek-ai/cordis`-Peers auf `^4.0.4` ausgerichtet (die Host-UI-Pakete von 0.2.0-rc.1 deklarieren `~4.0.4`; das bisherige `^4.0.1` akzeptierte sie, gab die Untergrenze aber zu niedrig an).

### Behoben
- `src/client/family-section.tsx` wurde in die Versionskontrolle aufgenommen (es existierte seit 3.2.x nur im Arbeitsbaum, ein sauberer Checkout konnte nicht bauen).
- eslint flat config: die Core-Regel `no-unused-vars` wurde entfernt — sie meldete TS-Typsignatur-Parameter zu Unrecht; die typescript-eslint-Variante bleibt, und die Lint-Baseline ist wieder grün.
- Die statischen v4-Source-kind-Gates (`tests/source-kind.test.mjs`) sind nun versioniert und laufen in `npm test` (248 Tests).

## 3.2.4 — 2026-09-27

### Behoben
- **Anpassung an das Session-Format v4 (Host >= 0.1.7-rc.1)**: die drei Session-Schreibpfade nutzen nicht mehr die entfernte Signatur `source: { kind: 'plugin', plugin: 'session-guard' }`, die der v4-Host mit `SessionFormatError` ablehnt (gesamte Runde schlägt fehl). Alle drei verwenden jetzt die producer-eigene kind:
  - Injektion der Hinweise für verzögerte Fortsetzung (`src/wiring.js`);
  - Injektion der Hinweise für automatische Wiederholung (`src/retry.js`);
  - Pause-Resume-followup (`src/pause-gate.js`, ```kind: `plugin:${pluginId}````).
  - **Native tool-result-v4-Anpassung (N1)**: `findToolOutcome` in `src/pause-gate.js` liest zuerst die v4-native `role:'tool'`-Nachricht erster Klasse (`toolCallId`/`isError` auf Nachrichtenebene); der v3-Pfad über `tool-result`-Blöcke bleibt als historischer Rückfall erhalten. Ohne dies wurde ein beim Pausieren fehlgeschlagenes Werkzeug bei der Fortsetzung als abgeschlossen gemeldet („nicht erneut ausführen") — eine stille Fehlentscheidung. `src/tool-call-id.js` liest zuerst die native ID auf oberster Ebene; veraltete Kopfnotizen aus der Zeit 0.1.1/0.1.2 auf die Drei-Formen-Generationstabelle korrigiert.
  `form` und alle übrigen Felder sind unverändert; die eigene v3-nach-v4-Migration des Hosts hebt bestehende Altzeilen an, daher werden keine historischen Daten umgeschrieben. Beleg: `@deepseek-ai/dsh-session-format-v3-to-v4@0.1.7-rc.2` prüft nur, dass `source.kind` nicht leer und nicht `'plugin'` ist.

## 0.4.0 — 2026-09-18 (falsch versioniert; durch 3.0.0 ersetzt)

### Behoben

- **Versionsidentität.** Diese Linie wurde als `0.4.0` veröffentlicht, während `dsh.plugin.json` und dieses
  Protokoll bereits `3.0.0` angaben — ein Artefakt mit zwei Versionsnummern. `package.json` lautet nun
  `3.0.0`, sodass Paketversion, Manifestversion und Protokoll übereinstimmen. `0.4.0` bleibt
  hier als historischer Eintrag, da npm-Versionen unveränderlich sind; der `dist-tag dsh-0.1.5` sollte
  nach Veröffentlichung auf `3.0.0` umgestellt werden.
- **Dokumentation.** README/INSTALL (zh/en/ja/ko) beschreiben die Schwesterlinie nicht mehr als auf `main` lebend.
  Der Release-Zweig der 0.1.2-Linie ist **`legacy/0.1.2`** (npm-dist-tag `dsh-0.1.2`, Version `0.3.1`);
  `main` ist bei `0.2.0-beta.1` eingefroren. Das doppelt vorhandene Zweig-Fragment im Installationsbefehl der
  INSTALL.zh/ja/ko ist behoben, Installationsbefehle mit explizitem dist-tag sind dokumentiert, und „2.x / 3.x" ist
  jetzt als **Linien-Spitzname** statt als Versionsnummer gekennzeichnet.

### Hinweise

- **Keine Quellcode-Änderungen** gegenüber `3.0.0`; `0.4.0` ist eine reine Paketierungs-Veröffentlichung desselben Baums.

## 3.0.0 — 2026-09-14

### Geändert

- **DSH-v0.1.5-rc.2-dedizierte Linie (`compat/0.1.5`).** Die Bereiche von `engines.dsh` und den `dsh-client-*`-Peers
  verengen sich auf `>=0.1.5-rc.2 <0.2.0-0` (strenges semver-Prerelease-Matching bedeutet, dass der alte
  Bereich `>=0.1.0-rc.7` `0.1.5-rc.2` nie traf); `dsh.plugin.json` erhält `engines.dsh`.
  Die 2.x-/0.2.x-Linie auf `main` bedient weiterhin DSH 0.1.0-rc.7 … 0.1.2-rc.1.
- **`session.events` → `snapshotEvents()`.** DSH 0.1.5 hat den Array-Accessor `session.events`
  entfernt (compatibility-guide §20.3). `pause-gate.js` liest Session-Events jetzt über einen
  Dual-Pfad-Helfer: zuerst `snapshotEvents()`, das Legacy-Array `events` als defensiver
  Rückfall, `null` (fail-open), wenn keines von beiden existiert. Betrifft nur `findToolOutcome` und
  `lastUserPrompt`; das Event-Typ-Matching ist unverändert.

### Unverändert

- Null Änderungen an allen übrigen Integrationsnähten: die selbst gehaltene webServer-Präfixroute
  (`/session-guard/rpc`), `settings.register`, der `settings.plugin.item`-Slot, Client-Injektionen und
  `llm.listConfigurableProviders()` sind alle gegen das veröffentlichte 0.1.5-rc.2-Bundle als intakt verifiziert
  (`tools/check-api-drift.ps1`, 12/12 erforderliche Assertionen).

### Ausstehend

- Live-Smoke auf einem echten DSH-0.1.5-rc.2-Host (gleicher Stand wie die perm-gate-0.1.5-Linie).

## 0.2.0-beta.2 — 2026-09-13

### Behoben (DSH-0.1.5-Kompatibilität — Zweig `compat/0.1.5`)

- **Dual-Pfad für das Einreihen zur Fortsetzung.** DSH 0.1.5 macht die Inbox zu einer schreibgeschützten
  Projektion der Agent-Loop, sodass `agent.followup` möglicherweise nicht mehr existiert. Der Fortsetzungsfluss
  probiert zuerst `agent.followup`, fällt auf `agent.send` zurück und degradiert zu einer Warnung (wirft nie),
  wenn beides nicht verfügbar ist — ein fehlgeschlagenes Einreihen kann die Fortsetzung nicht mehr brechen.
- **Fortsetzungsnachrichten tragen `source.form: 'instructions'`** gemäß dem 0.1.5-`ContextFormed`-
  Nachrichtenquellen-Vertrag (`kind: 'plugin'` ist eine eingebaute Art; ältere DSH-Versionen ignorieren
  das zusätzliche Feld).
- **`webServer.register` ist in try/catch gepackt**: eine fehlgeschlagene Routenregistrierung protokolliert
  nun einen Fehler, statt aus `apply` zu werfen und das Plugin-Laden des Hosts zu brechen.
- Gegen die 0.1.5-rc.2-Quelle verifiziert: der `WebRoute`-Vertrag (exact/prefix + SSE) ist
  unverändert, Client-`fetch('/session-guard/...')`-Pfade brauchen kein `/api`-Präfix.

## 0.2.0-beta.1 — 2026-09-10

### Hinzugefügt

- **Step-Gate (`agent/pre-step`).** In Spitzenzeiten wird der Rundendurchlauf nun **vor** der
  Modellanfrage des nächsten Steps gehalten statt an einer Rundengrenze unterbrochen: die Session läuft
  bis zum nächsten `agent/pre-step`, wo das Gate sie hält (Einstellung `stepLevelPause`, standardmäßig
  an). Die Runde läuft außerhalb der Spitzenzeit **an Ort und Stelle** weiter — keine Followup-Nachricht nötig. Haltebedingungen:
  Spitzenzeit (Pekinger Zeit) + kein Wochenende + `step > 1` + offizieller Ziel-Provider (`providerGuard`) +
  nicht anfragegehalten + in diesem Spitzenfenster nicht umgangen. Neues Modul `src/step-gate.js` (reines
  `decideStepHold` + Hold-/Release-/Abort-/Timeout-Engine).
- **`stepResume`-Port + RPC + `/resume`.** `sessionGuard.stepResume(sessionId, {bypass})`,
  `POST /session-guard/rpc {action:'stepResume'}` und `/resume` geben das Gate alle frei; ein manuelles
  Fortsetzen hört zusätzlich auf, diese Session für den Rest des Spitzenfensters zu kontrollieren.
- **Timeout-Eskalation.** `stepGateTimeoutMs` (Standard 300000) gibt das Gate frei und eskaliert zu einer
  **Force**-Pause auf Rundenebene, sodass eine lange Spitzenzeit weder deadlocket noch alle fünf Minuten einen Step „tropfen" lässt.
- **Button „⏸ Session pausieren"** (Client, slot `conversation.input.right`, id `session-guard-pause`,
  order 20 — links vom input-traffic-Freeze-Button). Er pollt `/session-guard/state` einmal pro Sekunde,
  bleibt deaktiviert, solange nichts gehalten wird, und ruft `stepResume` auf, sobald ja. Das Status-Badge zog auf
  order 40 und meldet nun die Anzahl der Step-gehaltenen Sessions.
- **Neue Einstellungen**: `stepLevelPause`, `stepGateTimeoutMs`.
- **Neue Zustände**: `GET /session-guard/state` liefert nun `paused: { step, turn }` und
  `stepGate: { held, since, bypass }`; `/status` liefert `stepHeld`; `/diag` liefert `stepGate`.
  Das `state().paused` des Service-Ports bleibt der Kompatibilität halber boolesch (neues Feld `pausedStep`).

### Behoben

- **Deadlock zwischen gehaltenem Step und Pause auf Rundenebene.** `pauseTask` / `resumeTask` /
  `cancelTask` geben nun zuerst das Step-Gate frei: ein Step-Halt sitzt an `agent/pre-step`, wo nie ein
  `assistant/message` oder `tool/result` ankommen kann, sodass eine `safe`-Pause ewig wartete und
  `paused` nie persistierte.

### Geändert

- **Spitzenbeginn unterbricht laufende Runden nicht mehr**, wenn `stepLevelPause` an ist (`onEnterPeak` rüstet
  das Step-Gate aus, statt `stopNextTurn` zu rufen); bei „aus" bleibt das bisherige Verhalten auf Rundenebene.
- Das Label des input-traffic-Freeze-Buttons lautet nun **„Freeze & append"** (`冻结追加` / `凍結して追加` /
  `동결 후 추가`), das Fortsetzungs-Label **„Resume & append"** (`恢复追加` / `再開して追加` /
  `재개 후 추가`) — es friert die Runde und behält die eingereihten Nachrichten, vom Pause-Button zu unterscheiden.
- **Der Pause-Button ist jetzt ein Umschalter**: „Session pausieren" / „Session fortsetzen" (kein deaktivierter Grauzustand mehr).
  „Session pausieren" ruft die neue `stepPause`-Aktion auf, die die Session an der **nächsten
  Step-Grenze** hält (Step 1 eingeschlossen, unabhängig von Spitzenzeit oder Provider); „Session fortsetzen" ruft
  `stepResume` auf. Neue Port-Methode `sessionGuard.stepPause(sessionId)`.
- **SSE-Push**: die neue Route `GET /session-guard/events?session=<id>` pusht Step-Gate-Zustandsänderungen im
  Moment des Geschehens, sodass automatische Spitzenzeiten-Halte den Button ohne Poll-Wartezeit auf
  „Session fortsetzen" umschalten; der 10-s-Poll von `/session-guard/state` bleibt als Rückfall. `/state` meldet nun
  `paused.manual` und `stepGate.manual`.
- **Stil an den Composer-Button von input-traffic angeglichen** (24 px Höhe, 6 px Radius, 12 px Schrift, dieselben
  border/hover/pressed-Tokens), für den Pause-Button wie für das Status-Badge; Stile werden einmalig über
  `<style data-plugin-css="session-guard-client">` injiziert.

## Unveröffentlicht

### Hinzugefügt

- **Zweidimensionale Wache für offizielle Quellen (Spitze × Ziel-Provider).** Spitzenzeiten blockieren nun nur
  Anfragen, deren Zielroute eine offizielle DeepSeek-Quelle ist; lokale/Drittanbieter-Provider laufen weiter.
  Urteilsfolge: explizite `officialProviders`-ID-Liste → live `baseURL`-Endpunkt →
  Katalog-eingebauter Endpunkt (pi-ais `deepseek`) → eingebaute ID (`deepseek-official`); jedes Urteil meldet
  `matchedBy`. Neue Module: `src/provider.js` (pur), `src/provider-directory.js`,
  `src/deferrals.js`, `src/request-guard.js`, `src/targets.js`, `src/wiring.js`.
- **Anfragegenaues Sicherheitsnetz (`agent/request`).** Deckt nach Spitzenbeginn gestartete Sessions und
  unterwegs auf eine offizielle Quelle umgeschaltete Sessions ab — der 30-s-Tick behandelte nur Sessions, die bei der
  Umstellung bereits `running` waren. Der Standard-`hold`-Modus suspendiert die Anfrage ohne Fehler
  und gibt sie exakt zum Spitzenende frei (`msUntilOffPeak`); der `error`-Modus wirft einen erkennbaren
  `PEAK_DEFERRED`-Fehler und vermerkt eine Verzögerung für die Fortsetzung außerhalb der Spitzenzeit.
- **Neue Einstellungen**: `providerGuard`, `officialProviders`, `officialBaseURLs`, `deferredResume`,
  `deferredResumeText`, `deferredMode`, `deferredMaxHoldMs` (Standard 6 h), `guardSubagents`.
- **Neue Routen**: `GET /session-guard/provider?provider=<id>` (Urteilsdiagnostik);
  `/session-guard/status` meldet nun `providerGuard` / `held` / `deferred`;
  `/session-guard/state` meldet das letzte Ziel der Session.
- **Drift-Wache** `tools/check-api-drift.ps1`, die das Vorhandensein der benötigten APIs auf
  `dsh-v0.1.1-rc.2` / `dsh-v0.1.2-rc.1` / `dsh-v0.1.3-alpha.2` / `dsh-v0.1.5-alpha.1` behauptet.

### Geändert

- **DSH-Dualversions-Unterstützung (0.1.0-rc.7 … 0.1.2-rc.1).** Ein Artefakt deckt nun sowohl
  `dsh-v0.1.1-rc.2` als auch `dsh-v0.1.2-rc.1` ab. Die Dual-Lektüre der `tool/result`-Call-ID
  (`content[].toolCallId` zuerst, `source.callId` als Rückfall — beide Formen tauchen in Replay-Logs
  beider Versionen auf) ist in das abhängigkeitsfreie `src/tool-call-id.js` mit Unit-Tests ausgelagert.
  `dsh.client.inject` benennt nicht mehr `@deepseek-ai/dsh-client-runtime` (in 0.1.2 entfernt) oder
  `@deepseek-ai/dsh-client-ui-slots` (keine dynamische Client-Zeile); Peer-Bereiche erweitert auf
  `>=0.1.0-rc.7 <0.2.0-0`, das entfernte Paket gestrichen. `engines.dsh` und eine
  Versionskompatibilitätstabelle im README (ZH/EN) ergänzt.
- **Einstellungsoberfläche bleibt auf der Schnittmengen-API**: nur `settings.register` + `settings.get`;
  `installSection` (0.1.2+) und das entfernte `installSettingsSection` werden nie benutzt. Optionale
  APIs (`model/selection`, `llm.listConfigurableProviders`, `settings.get`) werden per Feature-Sonde abgefragt und
  degradieren, statt zu werfen.
- **`src/retry.js` schaltet nur beim exakten `PEAK_DEFERRED`-Signal kurz.** 429 / `RATE_LIMIT` /
  `TRANSPORT` / Timeout-Fehler bleiben transient, sodass DSHs globales Retry (`dsh-llm-retry` auf
  `agent/request-error`) und die eigene Retry-Semantik dieses Plugins unverändert bleiben. `dsh-llm-retry`
  selbst wird nie berührt.
- Das Badge unterscheidet „Peak · nur offiziell" von „Peak · alle pausiert".

## 0.1.4 — 2026-09-09

### Geändert

- **Öffentliche Beta-Veröffentlichung** der Dualversions-Linie (`0.1.4-beta.1`): Versionsmetadaten, README-
  Kompatibilitätstabelle und Paketmetadaten für den Beta-Kanal ausgerichtet.

## 0.1.3 — 2026-09-09

### Behoben

- **package.json-Kodierung wiederhergestellt**: die Beschreibung war korrumpiert (GB2312-Bytes als UTF-8 gelesen); mit korrektem chinesischem Text neu geschrieben.
- **Fehlende Metadaten**: die Felder `repository` und `homepage` ergänzt.
- **peerDependencies korrigiert**: die exakte `dsh-llm`-Festlegung entfernt; `cordis`, `dsh-client-runtime`, `dsh-client-locale`, `dsh-client-ui-settings`, `dsh-client-ui-slots` als optionale Peers passend zu `dsh.client.inject` ergänzt.
- `dsh.plugin.json`-Manifest ergänzt.

## 0.1.2 — 2026-08-28

### Behoben

- **Spitzenzeit-Zeitzone korrigiert**: 峰谷判定固定北京时间 (`BILLING_TIMEZONE`), Wochenerkennung mit konfigurierter Zeitzone.

## 0.1.1 — 2026-08-24

### Hinzugefügt

- **Automatische Backend-Wiederholung (D9)**: transiente `turn/end`-Fehler (error/429/max-tokens) lösen eine `followup(retryText)`-Fortsetzung mit adaptivem Backoff aus; permanente Fehler (Auth/Guthaben/Modell/Kontextlimit) stoppen; Benutzereingriff oder erfolgreiche Runde setzt den Zähler aufeinanderfolgender Fehler zurück.
- **Ausweichen bei Freeze/Gate**: die Wiederholung überspringt, wenn `isFrozen(sessionId)` wahr ist (queueLocked / paused / taskControl paused), umgeht das Session-Gate nie.

### Geändert

- Der redundante Port `sessionGuard` legt nun `state(sessionId)` offen und liefert `{ queueLocked, lockReason, paused, taskControlAvailable, taskControl }`.
- Die HTTP-Route `GET /session-guard/diag` liefert Laufzeitdiagnostik inklusive Retry-Zustand.

### Behoben

- Die Wochenerkennung nutzt nun `Intl.DateTimeFormat` mit der konfigurierten Zeitzone statt des nackten `getUTCDay()`, was einen 8-Stunden-Grenzfehler für die Pekinger Zeitzone behebt.

## 0.1.0 — 2026-08-18

### Hinzugefügt

- Erste Veröffentlichung: automatische Spitzenzeiten-Pause (global), Wochenendmodus, Session-weise Freeze/Resume über den redundanten Port `sessionGuard` + RPC-Brücke, eigenes Session-Gate (`agent.cancel keepInbox + goals.pause + session/event sichere Grenze + followup-Fortsetzung`), Einstellungsbereich (Einstellungen → Plugins → session-guard).
