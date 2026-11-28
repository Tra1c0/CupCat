# Spurwerk

Android-Videoeditor: WebView-Oberfläche (`app/src/main/assets/ui`) mit nativer Hülle (`MainActivity`).

Stand: aus `Spurwerk-0.7.0-debug.apk` rekonstruiert. Assets und Manifest sind identisch mit dem Original,
die Klassen und Methoden der Hülle ebenfalls.

## Bauen

Voraussetzungen: JDK 17+, Android SDK mit Plattform 35 (`local.properties` mit `sdk.dir=...` oder `ANDROID_HOME`).

```sh
./gradlew assembleDebug
```

Die APK liegt danach unter `app/build/outputs/apk/debug/app-debug.apk`.
