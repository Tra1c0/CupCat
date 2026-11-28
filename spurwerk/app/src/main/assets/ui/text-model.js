export const TEXT_DEFAULTS = Object.freeze({
  color: "#ffffff", size: 100, position: "bottom", background: false,
  font: "sans", weight: "bold", italic: false, outline: 2, outlineColor: "#000000",
  bubble: "none", bubbleColor: "#20202b", curve: 0,
  enter: "none", exit: "none", loop: "none", motionMs: 300, karaoke: false, highlight: "#ffd644",
  wordStarts: [],
});

export const TEXT_TEMPLATES = [
  ["title", "Titel", { position: "middle", size: 145, enter: "pop", exit: "fade" }],
  ["journal", "Tagebuch", { font: "serif", weight: "regular", italic: true, position: "top", color: "#fff3d2", enter: "fade" }],
  ["label", "Etikett", { font: "mono", color: "#effffd", bubble: "pill", bubbleColor: "#125b56", enter: "slide" }],
  ["dialogue", "Dialog", { bubble: "speech", bubbleColor: "#ffefa1", color: "#1c1420", outline: 0, enter: "rise" }],
  ["arch", "Textbogen", { position: "middle", curve: 40, enter: "fade" }],
  ["karaoke", "Karaoke", { karaoke: true, highlight: "#ffd644", outline: 3 }],
];

export function textSettings(layer) {
  const options = { ...TEXT_DEFAULTS, ...layer.settings };
  if (options.background && options.bubble === "none") {
    return { ...options, bubble: "box", bubbleColor: layer.settings?.bubbleColor ?? "#000000" };
  }
  return options;
}

export const isTextKey = ({ x, y, scale, rotation, opacity }) => [
  [x, -100, 100], [y, -100, 100], [scale, 25, 250], [rotation, -360, 360], [opacity, 0, 100],
].every(([n, min, max]) => Number.isInteger(n) && n >= min && n <= max);

export function isTextStyle(settings, text, durationMs) {
  const options = { ...TEXT_DEFAULTS, ...settings };
  const { font, weight, italic, outline, outlineColor, bubble, bubbleColor, curve,
    enter, exit, loop, motionMs, karaoke, highlight, wordStarts } = options;
  const wordCount = (text.match(/\S+/gu) ?? []).length;
  const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  if (curve && (text.includes("\n") || Array.from(text).length > 60 || karaoke || bubble !== "none" || options.background)) {
    return false;
  }
  return ["sans", "serif", "mono", "display"].includes(font) && ["regular", "bold"].includes(weight) &&
    ["none", "box", "pill", "speech"].includes(bubble) &&
    [enter, exit].every((value) => ["none", "fade", "rise", "slide", "pop"].includes(value)) &&
    ["none", "pulse", "float", "tilt"].includes(loop) && (loop === "none" || durationMs <= 60000) &&
    [italic, karaoke].every((value) => typeof value === "boolean") &&
    [outlineColor, bubbleColor, highlight].every((value) => /^#[\da-f]{6}$/i.test(value)) &&
    integer(outline, 0, 8) && integer(curve, -100, 100) && integer(motionMs, 50, 1500) &&
    Array.isArray(wordStarts) && (!wordStarts.length || (karaoke && wordStarts.length === wordCount &&
      wordStarts.every((value, i) => integer(value, 0, durationMs - 1) && (!i || value > wordStarts[i - 1]))));
}

export function wordTimings(layer) {
  const options = textSettings(layer);
  if (!options.karaoke) return [];
  const count = (layer.text.match(/\S+/gu) ?? []).length;
  if (options.wordStarts.length === count) return options.wordStarts;
  return Array.from({ length: count }, (_, i) => Math.round(i * layer.durationMs / count));
}

export const TEXT_KEY_DEFAULTS = Object.freeze({ x: 0, y: 0, scale: 100, rotation: 0, opacity: 100 });

export function keyTransform(layer, elapsed) {
  const keys = layer.textKeys ?? [];
  if (!keys.length) return TEXT_KEY_DEFAULTS;
  const index = keys.findIndex(({ atMs }) => atMs > elapsed);
  if (index === 0) return keys[0];
  if (index < 0) return keys.at(-1);
  const a = keys[index - 1];
  const b = keys[index];
  const t = (elapsed - a.atMs) / (b.atMs - a.atMs);
  return Object.fromEntries(Object.keys(TEXT_KEY_DEFAULTS).map((key) => [key, a[key] + (b[key] - a[key]) * t]));
}

export function captionTransform(layer, elapsed) {
  const style = textSettings(layer);
  const key = { ...keyTransform(layer, elapsed) };
  const windowMs = Math.min(style.motionMs, layer.durationMs / 2);
  const ramps = [[style.enter, elapsed], [style.exit, layer.durationMs - elapsed]];
  for (const [effect, remaining] of ramps) {
    if (effect === "none" || remaining >= windowMs) continue;
    const t = Math.max(0, remaining / windowMs);
    key.opacity *= t;
    if (effect === "rise") key.y += (1 - t) * 9;
    if (effect === "slide") key.x -= (1 - t) * 12;
    if (effect === "pop") key.scale *= .72 + .28 * t;
  }
  const wave = 1 - Math.abs(2 * ((elapsed % 1200) / 1200) - 1);
  if (style.loop === "pulse") key.scale *= 1 + wave * .12;
  if (style.loop === "float") key.y -= wave * 4;
  if (style.loop === "tilt") key.rotation += wave * 10 - 5;
  return key;
}
