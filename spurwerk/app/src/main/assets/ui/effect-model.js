export const EFFECTS = [
  ["mono", "Schwarzweiß", "Farbe"],
  ["sepia", "Sepia", "Farbe"],
  ["amber", "Bernstein", "Farbe"],
  ["ice", "Eisblau", "Farbe"],
  ["noir", "Noir", "Farbe"],
  ["negative", "Negativ", "Farbe"],
  ["poster", "Posterfarben", "Farbe"],
  ["solar", "Solarisation", "Farbe"],
  ["duotone", "Blau–Kupfer", "Farbe"],
  ["cycle", "Farbrotation", "Farbe"],
  ["faded", "Ausgeblichen", "Farbe"],
  ["lights", "Spitzlichter", "Farbe"],
  ["shadows", "Schatten anheben", "Farbe"],
  ["grain", "Filmkorn", "Analog"],
  ["scan", "Scanlines", "Analog"],
  ["vhs", "VHS", "Analog"],
  ["glitch", "RGB-Glitch", "Analog"],
  ["vignette", "Vignette", "Optik"],
  ["pixel", "Mosaikpixel", "Optik"],
  ["blur", "Weichzeichner", "Optik"],
  ["sharp", "Schärfen", "Optik"],
  ["glow", "Lichtschein", "Optik"],
  ["motion", "Bewegungsschweif", "Bewegung"],
  ["directional", "Gerichtete Unschärfe", "Optik"],
  ["zoom", "Zoompuls", "Bewegung"],
  ["shake", "Kamerawackeln", "Bewegung"],
  ["mirror", "Spiegelachse", "Bewegung"],
];

const validIds = new Set(EFFECTS.map(([id]) => id));

export function effectStrength(layer, timeMs) {
  if (timeMs < layer.startMs || timeMs >= layer.startMs + layer.durationMs) return 0;
  const ratio = (timeMs - layer.startMs) / (layer.rampMs ?? layer.durationMs);
  return (layer.from + (layer.to - layer.from) * ratio) / 100;
}

export function editedEffect(layers, action) {
  const { id, effect, startMs, durationMs, from, to } = action;
  if (!validIds.has(effect) || !Number.isSafeInteger(startMs) || startMs < 0 ||
      !Number.isSafeInteger(durationMs) || durationMs < 100 ||
      !Number.isSafeInteger(startMs + durationMs) ||
      ![from, to].every((value) => Number.isInteger(value) && value >= 0 && value <= 100)) {
    throw new Error("Prüfe Effekt, Startzeit, Dauer und Stärke.");
  }
  const next = layers.slice();
  const layer = { id, kind: "effect", effect, startMs, durationMs, from, to };
  const position = layers.findIndex((item) => item.id === id && item.kind === "effect");
  if (position >= 0) next[position] = layer;
  else next.push(layer);
  const effects = next.filter((item) => item.kind === "effect");
  if (effects.length > 32 || effects.some(({ startMs: t }) => effects.filter((item) =>
    t >= item.startMs && t < item.startMs + item.durationMs).length > 6)) {
    throw new Error("Maximal 32 Effekte pro Projekt und sechs am selben Zeitpunkt.");
  }
  return next;
}
