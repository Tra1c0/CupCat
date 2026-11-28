import { effectStrength } from "./effect-model.js";

function canvasContext(readOften = false) {
  const canvas = document.createElement("canvas");
  return { canvas, context: canvas.getContext("2d", { willReadFrequently: readOften }) };
}

const filterStyles = {
  mono: "grayscale(1)",
  sepia: "sepia(1)",
  amber: "sepia(.65) saturate(1.4) hue-rotate(-14deg)",
  ice: "sepia(.6) saturate(1.3) hue-rotate(155deg)",
  noir: "grayscale(1) contrast(1.65)",
  negative: "invert(1)",
  faded: "contrast(.65) saturate(.75) brightness(1.08)",
};

const pixelEffects = new Set(["solar", "poster", "duotone", "grain", "vhs", "glitch", "sharp", "lights", "shadows"]);

function processPixels(context, work, source, effect, seconds) {
  const ratio = Math.min(1, 480 / Math.max(source.width, source.height));
  const w = Math.max(2, Math.round(source.width * ratio));
  const h = Math.max(2, Math.round(source.height * ratio));
  if (work.canvas.width !== w || work.canvas.height !== h) {
    work.canvas.width = w;
    work.canvas.height = h;
  }
  const pixels = work.context;
  pixels.drawImage(source, 0, 0, w, h);
  const image = pixels.getImageData(0, 0, w, h);
  const data = image.data;
  const channels = ["sharp", "vhs", "glitch"].includes(effect) ? data.slice() : data;
  const shift = effect === "grain" ? 0 : Math.max(1, Math.round(w * (effect === "vhs" ? .009 : .02)));
  const noiseGain = effect === "glitch" ? .13 : .42;
  let seed = 11293 + Math.floor(seconds * 24);
  for (let y = 0; y < h; y++) {
    const offset = effect === "glitch" ? Math.round(w * .028 * Math.sin(Math.floor(y / 10) * 1.7 + Math.floor(seconds * 13))) : 0;
    const base = y * w * 4;
    const dark = effect === "vhs" && y % 3 === 0 ? .77 : 1;
    for (let x = 0; x < w; x++) {
      const index = (y * w + x) * 4;
      if (effect === "duotone") {
        const luma = (data[index] * .299 + data[index + 1] * .587 + data[index + 2] * .114) / 255;
        data[index] = 15 + luma * 228;
        data[index + 1] = 22 + luma * 153;
        data[index + 2] = 65 + luma * 52;
      } else if (effect === "grain" || effect === "vhs" || effect === "glitch") {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const noise = (seed >>> 25) - 64;
        for (let c = 0; c < 3; c++) {
          const sampleX = Math.min(w - 1, Math.max(0, x + offset + (c - 1) * shift));
          const sample = channels[base + sampleX * 4 + c];
          data[index + c] = sample * dark + noise * noiseGain;
        }
      } else {
        for (let c = 0; c < 3; c++) {
          const idx = index + c;
          const val = data[idx];
          if (effect === "solar") data[idx] = val >= 128 ? 255 - val : val;
          if (effect === "poster") data[idx] = Math.floor(val / 48) * 48 + 12;
          if (effect === "lights") data[idx] = val + 48 * (val / 255) ** 3;
          if (effect === "shadows") data[idx] = val + 46 * (1 - val / 255) ** 2;
          if (effect === "sharp" && x > 0 && x < w - 1 && y > 0 && y < h - 1) {
            const average = (channels[idx - 4] + channels[idx + 4] + channels[idx - w * 4] + channels[idx + w * 4]) / 4;
            data[idx] = val + (val - average) * 1.6;
          }
        }
      }
    }
  }
  pixels.putImageData(image, 0, 0);
  context.drawImage(work.canvas, 0, 0, source.width, source.height);
}

export function createEffectPreview() {
  const result = canvasContext();
  const work = canvasContext(true);
  const histories = new Map();

  function process(source, effect, seconds, id) {
    const { context, canvas } = result;
    const { width: w, height: h } = source;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    context.clearRect(0, 0, w, h);
    context.save();
    if (Object.hasOwn(filterStyles, effect) || effect === "cycle" || effect === "blur") {
      context.filter = filterStyles[effect] ?? (effect === "cycle"
        ? `hue-rotate(${seconds * 140}deg) saturate(1.45)` : `blur(${Math.max(1, h * .012)}px)`);
      context.drawImage(source, 0, 0);
    } else if (pixelEffects.has(effect)) {
      processPixels(context, work, source, effect, seconds);
    } else if (effect === "pixel") {
      work.canvas.width = Math.max(2, Math.round(w / 14));
      work.canvas.height = Math.max(2, Math.round(h / 14));
      work.context.drawImage(source, 0, 0, work.canvas.width, work.canvas.height);
      context.imageSmoothingEnabled = false;
      context.drawImage(work.canvas, 0, 0, w, h);
    } else if (effect === "mirror") {
      context.drawImage(source, 0, 0);
      context.translate(w, 0);
      context.scale(-1, 1);
      context.drawImage(source, 0, 0, Math.ceil(w / 2), h, 0, 0, Math.ceil(w / 2), h);
    } else if (effect === "zoom" || effect === "shake") {
      const scale = effect === "zoom" ? 1.075 + .075 * Math.sin(seconds * 9) : 1.12;
      const x = (w - w * scale) / 2 + (effect === "shake" ? w * .035 * Math.sin(seconds * 29) : 0);
      const y = (h - h * scale) / 2 + (effect === "shake" ? h * .033 * Math.sin(seconds * 22) : 0);
      context.drawImage(source, x, y, w * scale, h * scale);
    } else {
      context.drawImage(source, 0, 0);
      if (effect === "vignette") {
        const tint = context.createRadialGradient(w / 2, h / 2, Math.min(w, h) * .15,
          w / 2, h / 2, Math.hypot(w, h) / 2);
        tint.addColorStop(0, "transparent");
        tint.addColorStop(1, "#000d");
        context.fillStyle = tint;
        context.fillRect(0, 0, w, h);
      } else if (effect === "scan") {
        context.fillStyle = "#0007";
        for (let y = 0; y < h; y += 4) context.fillRect(0, y, w, 1);
      } else if (effect === "glow") {
        context.globalCompositeOperation = "screen";
        context.filter = `blur(${Math.max(2, h * .02)}px)`;
        context.drawImage(source, 0, 0);
      } else if (effect === "motion") {
        const earlier = histories.get(id) ?? [];
        const previous = earlier.at(-1);
        if (previous && (seconds < previous.time || seconds - previous.time > .22)) earlier.length = 0;
        const last = earlier.at(-1);
        if (!last || seconds - last.time >= .028) {
          const frame = earlier.length >= 4 ? earlier.shift() : canvasContext();
          frame.canvas.width = Math.round(w / 2);
          frame.canvas.height = Math.round(h / 2);
          frame.context.drawImage(source, 0, 0, frame.canvas.width, frame.canvas.height);
          frame.time = seconds;
          earlier.push(frame);
        }
        histories.set(id, earlier);
        const samples = earlier.filter((frame) => frame.time < seconds - .01);
        if (samples.length) {
          context.drawImage(samples[0].canvas, 0, 0, w, h);
          let weight = 1;
          for (const [index, frame] of samples.slice(1).entries()) {
            weight += index + 2;
            context.globalAlpha = (index + 2) / weight;
            context.drawImage(frame.canvas, 0, 0, w, h);
          }
          context.globalAlpha = 4 / (weight + 4);
          context.drawImage(source, 0, 0);
        }
      } else if (effect === "directional") {
        const step = w * .004;
        for (let i = 1; i <= 8; i++) {
          context.globalAlpha = 1 / (i + 2);
          context.drawImage(source, (i % 2 ? -1 : 1) * Math.ceil(i / 2) * step, 0);
        }
      }
    }
    context.restore();
  }

  return (context, canvas, layers, timeMs) => {
    const activeMotion = new Set();
    for (const layer of layers) {
      if (layer.kind !== "effect") continue;
      const strength = effectStrength(layer, timeMs);
      if (strength <= 0) continue;
      if (layer.effect === "motion") activeMotion.add(layer.id);
      process(canvas, layer.effect, timeMs / 1000, layer.id);
      context.save();
      context.globalAlpha = strength;
      context.drawImage(result.canvas, 0, 0);
      context.restore();
    }
    for (const id of histories.keys()) {
      if (!activeMotion.has(id)) histories.delete(id);
    }
  };
}
