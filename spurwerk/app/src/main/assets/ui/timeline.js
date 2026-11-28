import { isTextKey, isTextStyle } from "./text-model.js";
export { textSettings } from "./text-model.js";
import { editedEffect } from "./effect-model.js";

export const MIN_CLIP_MS = 100;
export const SPEEDS = [.5, .75, 1, 1.25, 1.5, 2];

export function clipOptions(clip) {
  return { speed: 1, rotation: 0, mirror: false, volume: 100, saturation: 100, fadeInMs: 0, fadeOutMs: 0, ...clip.options };
}

export const DEFAULT_FRAME = Object.freeze({ zoom: 100, x: 0, y: 0 });
export const DEFAULT_CROP = Object.freeze({ left: 0, top: 0, right: 0, bottom: 0 });

function inRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function validFrame(frame) {
  return inRange(frame.zoom, 25, 300) && inRange(frame.x, -100, 100) && inRange(frame.y, -100, 100);
}

export function frameAt(clip, sourceMs) {
  const keys = clip.keyframes ?? [];
  const index = keys.findIndex((key) => key.sourceMs > sourceMs);
  if (!keys.length) return clip.frame ?? DEFAULT_FRAME;
  if (index < 0) return keys.at(-1);
  if (index === 0) return keys[0];
  const from = keys[index - 1];
  const to = keys[index];
  const ratio = (sourceMs - from.sourceMs) / (to.sourceMs - from.sourceMs);
  return Object.fromEntries(["zoom", "x", "y"].map((field) => [field, from[field] + (to[field] - from[field]) * ratio]));
}

export function overlaySettings(layer) {
  return { size: 45, x: 22, y: -22, opacity: 100, mask: "none", key: "none", tolerance: 32, ...layer.settings };
}

export function audioSettings(layer) {
  return { inMs: 0, gain: 100, fadeInMs: 0, fadeOutMs: 0, ...layer.settings };
}

export function audioGain(layer, timeMs) {
  const { gain, fadeInMs, fadeOutMs } = audioSettings(layer);
  const fromStart = timeMs - layer.startMs;
  const half = layer.durationMs / 2;
  return gain / 100 * Math.max(0, Math.min(1, fadeInMs ? fromStart / Math.min(fadeInMs, half) : 1,
    fadeOutMs ? (layer.durationMs - fromStart) / Math.min(fadeOutMs, half) : 1));
}

export function colorSettings(clip) {
  return { brightness: 100, contrast: 100, saturation: clipOptions(clip).saturation, ...clip.color };
}

function checkOverlays(layers) {
  const overlays = layers.filter(({ kind }) => kind === "overlay");
  if (overlays.length > 32 || overlays.some(({ startMs }) =>
    overlays.filter((layer) => activeLayer(layer, startMs)).length > 8)) {
    throw new Error("Ein Projekt unterstützt bis zu 32 Overlays und bis zu acht gleichzeitig.");
  }
  return layers;
}

export function tempoSegments(clip) {
  const points = clip.tempo ?? [];
  let speed = points.findLast(({ sourceMs }) => sourceMs <= clip.inMs)?.speed ?? clipOptions(clip).speed;
  let left = clip.inMs;
  let offset = 0;
  const segments = [];
  for (const point of [...points.filter(({ sourceMs }) => sourceMs > left && sourceMs < clip.outMs),
    { sourceMs: clip.outMs, speed }]) {
    const end = offset + (point.sourceMs - left) / speed;
    segments.push({ left, right: point.sourceMs, speed, offset, end });
    offset = end;
    left = point.sourceMs;
    speed = point.speed;
  }
  return segments;
}

export function sourceTime(clip, projectMs) {
  const offset = projectMs - clip.startMs;
  const segments = tempoSegments(clip);
  const part = segments.find(({ end }) => offset < end) ?? segments.at(-1);
  return Math.max(clip.inMs, Math.min(clip.outMs, part.left + Math.round((offset - part.offset) * part.speed)));
}

export function projectTime(clip, sourceMs) {
  const parts = tempoSegments(clip);
  const part = parts.find(({ right }) => sourceMs < right) ?? parts.at(-1);
  return clip.startMs + Math.round(part.offset + (sourceMs - part.left) / part.speed);
}

export function speedAt(clip, sourceMs) {
  return clip.tempo?.findLast((key) => key.sourceMs <= sourceMs)?.speed ?? clipOptions(clip).speed;
}

export function duration(clip) {
  return Math.round(tempoSegments(clip).at(-1).end);
}

export function fades(clip) {
  const { fadeInMs, fadeOutMs } = clipOptions(clip);
  const limit = Math.floor(duration(clip) / 2);
  return { fadeInMs: Math.min(limit, fadeInMs), fadeOutMs: Math.min(limit, fadeOutMs) };
}

export function fadeLevel(clip, timeMs) {
  const { fadeInMs, fadeOutMs } = fades(clip);
  const fromStart = Math.max(0, timeMs - clip.startMs);
  const toEnd = Math.max(0, clip.endMs - timeMs);
  return Math.min(1, fadeInMs ? fromStart / fadeInMs : 1, fadeOutMs ? toEnd / fadeOutMs : 1);
}

export function parseSubtitles(text) {
  const timed = [];
  const blocks = text.trim().split(/\r?\n[ \t]*\r?\n/);
  const timing = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})\s+-->\s+(\d{2}):(\d{2}):(\d{2})[,.](\d{3})(?:[ \t].*)?$/;
  const milliseconds = ([h, m, s, ms]) => ((Number(h) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const match = timing.exec((lines.shift() ?? "").trim());
    const cue = lines.join("\n").trim();
    if (!match || !cue || cue.length > 200) throw new Error("SRT enthält einen ungültigen oder zu langen Untertitel.");
    const startMs = milliseconds(match.slice(1, 5));
    const endMs = milliseconds(match.slice(5, 9));
    if (endMs <= startMs) throw new Error("SRT enthält einen Untertitel ohne gültige Dauer.");
    timed.push({ kind: "text", text: cue, startMs, durationMs: endMs - startMs });
  }
  return timed;
}

export function layout(clips) {
  let previous;
  return clips.map((clip) => {
    const transition = clip.transition;
    const available = previous && transition?.fromId === previous.id
      ? Math.min(transition.durationMs, Math.floor(duration(previous) / 2), Math.floor(duration(clip) / 2))
      : 0;
    const blendMs = available >= 50 ? available : 0;
    const startMs = (previous?.endMs ?? 0) - blendMs;
    const item = { ...clip, startMs, endMs: startMs + duration(clip), blendMs };
    previous = item;
    return item;
  });
}

export function clipAt(items, timeMs) {
  return items.find(({ endMs }) => timeMs < endMs) ?? items.at(-1);
}

export function transitionAt(items, outgoing, timeMs) {
  const incoming = items[items.findIndex(({ id }) => id === outgoing.id) + 1];
  if (!incoming?.blendMs || timeMs < incoming.startMs || timeMs >= outgoing.endMs) return null;
  return { incoming, mode: incoming.transition.mode, progress: (timeMs - incoming.startMs) / incoming.blendMs };
}

export function edit(project, action) {
  const clips = project.clips;
  if (action.type === "append") return { ...project, clips: [...clips, ...action.clips] };
  if (action.type === "add-layers") return { ...project, layers: [...project.layers, ...action.layers] };
  if (action.type === "set-effect") return { ...project, layers: editedEffect(project.layers, action) };
  if (action.type === "move-effect") {
    const effects = project.layers.filter(({ kind }) => kind === "effect");
    const index = effects.findIndex(({ id }) => id === action.id);
    const neighbor = effects[index + action.direction];
    if (index < 0 || !neighbor) return project;
    const selected = effects[index];
    return { ...project, layers: project.layers.map((layer) => layer === selected ? neighbor : layer === neighbor ? selected : layer) };
  }
  if (action.type === "add-layer") return { ...project, layers: checkOverlays([...project.layers, action.layer]) };
  if (action.type === "text-key" || action.type === "remove-text-key") {
    const layer = project.layers.find((item) => item.id === action.id && item.kind === "text");
    if (!layer) return project;
    const { atMs, key } = action;
    const keys = (layer.textKeys ?? []).filter((item) => item.atMs !== atMs);
    if (action.type === "text-key") {
      if (keys.length >= 16 || !inRange(atMs, 0, layer.durationMs) || !isTextKey(key)) {
        throw new Error("Ungültiger Text-Keyframe. Pro Textclip sind bis zu 16 möglich.");
      }
      keys.push({ ...key, atMs });
      keys.sort((a, b) => a.atMs - b.atMs);
    }
    return { ...project, layers: project.layers.map((item) => item === layer ? { ...layer, textKeys: keys } : item) };
  }
  if (action.type === "set-audio" || action.type === "set-text") {
    const kind = action.type === "set-audio" ? "audio" : "text";
    const layer = project.layers.find((item) => item.id === action.id && item.kind === kind);
    if (!layer) return project;
    const { startMs, durationMs, settings } = action;
    if (!inRange(startMs, 0, 30 * 60 * 1000) || !inRange(durationMs, 100, 30 * 60 * 1000)) {
      throw new Error("Ungültige Zeit für diese Spur.");
    }
    if (kind === "audio") {
      const { inMs, gain, fadeInMs, fadeOutMs } = settings;
      const available = layer.sourceMs ?? layer.durationMs;
      if (!inRange(inMs, 0, available - durationMs) || !inRange(gain, 0, 100) ||
          ![fadeInMs, fadeOutMs].every((ms) => inRange(ms, 0, 5000))) {
        throw new Error("Tonbereich oder Lautstärke liegt außerhalb der Quelldatei.");
      }
    } else if (!action.text || action.text.length > 200 ||
               !/^#[\da-f]{6}$/i.test(settings.color) || !inRange(settings.size, 50, 200) ||
               !["top", "middle", "bottom"].includes(settings.position) || typeof settings.background !== "boolean" ||
               !isTextStyle(settings, action.text, durationMs)) {
      throw new Error("Ungültiger Text oder Textstil.");
    }
    return { ...project, layers: project.layers.map((item) => item.id === layer.id
      ? { ...item, startMs, durationMs, settings,
        ...(kind === "text" ? { text: action.text } : { sourceMs: layer.sourceMs ?? layer.durationMs }) } : item) };
  }
  if (action.type === "set-overlay") {
    const layer = project.layers.find(({ id, kind }) => id === action.id && kind === "overlay");
    if (!layer) return project;
    const { size, x, y, opacity, mask, key, tolerance } = action.settings;
    if (!inRange(size, 10, 100) || !inRange(x, -100, 100) || !inRange(y, -100, 100) ||
        !inRange(opacity, 0, 100) || !["none", "oval"].includes(mask) ||
        !["none", "green", "blue"].includes(key) || !inRange(tolerance, 5, 80) ||
        !inRange(action.startMs, 0, Number.MAX_SAFE_INTEGER) ||
        !inRange(action.durationMs, 100, layer.sourceMs)) {
      throw new Error("Ungültige Overlay-Einstellungen.");
    }
    const updated = { ...layer, startMs: action.startMs, durationMs: action.durationMs,
      settings: { size, x, y, opacity, mask, key, tolerance } };
    const layers = project.layers.map((item) => item.id === layer.id ? updated : item);
    return { ...project, layers: checkOverlays(layers) };
  }
  if (action.type === "remove-layer") {
    return { ...project, layers: project.layers.filter(({ id }) => id !== action.id) };
  }
  const index = clips.findIndex(({ id }) => id === action.id);
  if (index < 0) return project;
  const clip = clips[index];
  const next = clips.slice();

  switch (action.type) {
    case "trim":
      if (!Number.isInteger(action.inMs) || !Number.isInteger(action.outMs) ||
          action.inMs < 0 || action.outMs > clip.sourceMs ||
          action.outMs - action.inMs < MIN_CLIP_MS) {
        throw new Error("Prüfe Start und Ende. Der Clip muss mindestens 0,1 s lang sein.");
      }
      if (clip.inMs === action.inMs && clip.outMs === action.outMs) return project;
      next[index] = { ...clip, inMs: action.inMs, outMs: action.outMs };
      break;
    case "split": {
      const item = layout(clips)[index];
      const splitMs = sourceTime(item, action.playheadMs);
      if (splitMs - clip.inMs < MIN_CLIP_MS || clip.outMs - splitMs < MIN_CLIP_MS) {
        throw new Error("Setze die Abspielposition ins Innere des gewählten Clips.");
      }
      next.splice(index, 1, { ...clip, outMs: splitMs }, { ...clip, id: action.newId, inMs: splitMs,
        transition: undefined });
      const following = next[index + 2];
      if (following?.transition?.fromId === clip.id) {
        next[index + 2] = { ...following, transition: { ...following.transition, fromId: action.newId } };
      }
      break;
    }
    case "freeze": {
      if (clip.mediaKind === "image" || clip.mediaKind === "freeze") throw new Error("Wähle einen Videoclip für das Standbild.");
      const item = layout(clips)[index];
      if (!inRange(action.playheadMs, item.startMs, item.endMs - 1)) throw new Error("Setze die Abspielposition in den Clip.");
      const freezeAtMs = Math.min(clip.outMs - 1, sourceTime(item, action.playheadMs));
      const freeze = { ...clip, id: action.newId, name: clip.name + " · Standbild",
        mediaKind: "freeze", freezeAtMs, inMs: 0, outMs: 3000, sourceMs: 30 * 60 * 1000,
        options: { ...clip.options, speed: 1 }, frame: frameAt(clip, freezeAtMs),
        keyframes: [], tempo: [], transition: undefined };
      if (freezeAtMs - clip.inMs >= MIN_CLIP_MS && clip.outMs - freezeAtMs >= MIN_CLIP_MS) {
        const rightId = action.newId + "-rest";
        next.splice(index, 1, { ...clip, outMs: freezeAtMs }, freeze,
          { ...clip, id: rightId, inMs: freezeAtMs, transition: undefined });
        const following = next[index + 3];
        if (following?.transition?.fromId === clip.id) {
          next[index + 3] = { ...following, transition: { ...following.transition, fromId: rightId } };
        }
      } else {
        next.splice(freezeAtMs - clip.inMs < MIN_CLIP_MS ? index : index + 1, 0, freeze);
      }
      break;
    }
    case "duplicate":
      next.splice(index + 1, 0, { ...clip, id: action.newId, transition: undefined });
      break;
    case "remove":
      next.splice(index, 1);
      break;
    case "move": {
      const target = index + action.direction;
      if (target < 0 || target >= clips.length) return project;
      [next[index], next[target]] = [next[target], next[index]];
      break;
    }
    case "set-options": {
      const { speed, rotation, mirror, volume, saturation, fadeInMs, fadeOutMs } = action.options;
      if (!SPEEDS.includes(speed) || ![0, 90, 180, 270].includes(rotation) ||
          typeof mirror !== "boolean" || !Number.isInteger(volume) || volume < 0 || volume > 100 ||
          !Number.isInteger(saturation) || saturation < 0 || saturation > 200 ||
          ![fadeInMs, fadeOutMs].every((ms) => Number.isInteger(ms) && ms >= 0 && ms <= 2000)) {
        throw new Error("Ungültige Clip-Einstellungen.");
      }
      next[index] = { ...clip, options: { speed, rotation, mirror, volume, saturation, fadeInMs, fadeOutMs } };
      break;
    }
    case "crop": {
      const { left, top, right, bottom } = action.crop;
      if (![left, top, right, bottom].every((value) => inRange(value, 0, 90)) ||
          left + right > 90 || top + bottom > 90) throw new Error("Mindestens 10 % pro Bildachse müssen sichtbar bleiben.");
      next[index] = { ...clip, crop: { left, top, right, bottom } };
      break;
    }
    case "frame":
      if (!validFrame(action.frame)) throw new Error("Ungültige Bildposition oder Zoomstufe.");
      next[index] = { ...clip, frame: action.frame, keyframes: [] };
      break;
    case "keyframe": {
      if (!validFrame(action.frame) || !inRange(action.sourceMs, clip.inMs, clip.outMs)) {
        throw new Error("Ungültiger Keyframe.");
      }
      const keys = (clip.keyframes ?? []).filter(({ sourceMs }) => sourceMs !== action.sourceMs);
      if (keys.length >= 16) throw new Error("Höchstens 16 Keyframes pro Clip.");
      keys.push({ sourceMs: action.sourceMs, ...action.frame });
      next[index] = { ...clip, keyframes: keys.sort((a, b) => a.sourceMs - b.sourceMs) };
      break;
    }
    case "remove-keyframe":
      next[index] = { ...clip, keyframes: (clip.keyframes ?? []).filter(({ sourceMs }) => sourceMs !== action.sourceMs) };
      break;
    case "color": {
      const { brightness, contrast, saturation } = action.color;
      if (!inRange(brightness, 50, 150) || !inRange(contrast, 50, 150) || !inRange(saturation, 0, 200)) {
        throw new Error("Ungültige Farbkorrektur.");
      }
      next[index] = { ...clip, color: { brightness, contrast, saturation } };
      break;
    }
    case "transition": {
      const { mode, durationMs } = action;
      if (mode === "none") {
        next[index] = { ...clip, transition: undefined };
        break;
      }
      if (!index || !["dissolve", "wipe-left", "wipe-right"].includes(mode) ||
          !inRange(durationMs, 100, 2000)) throw new Error("Wähle zwei benachbarte Clips und eine gültige Dauer.");
      next[index] = { ...clip, transition: { fromId: clips[index - 1].id, mode, durationMs } };
      break;
    }
    case "tempo": {
      if (!SPEEDS.includes(action.speed) || !inRange(action.sourceMs, clip.inMs, clip.outMs - 100)) {
        throw new Error("Der Tempopunkt braucht mindestens 0,1 s Quellmaterial danach.");
      }
      const points = (clip.tempo ?? []).filter(({ sourceMs }) => sourceMs !== action.sourceMs);
      if (points.length >= 12 || points.some(({ sourceMs }) => Math.abs(sourceMs - action.sourceMs) < 100)) {
        throw new Error("Bis zu 12 Tempopunkte pro Clip mit mindestens 0,1 s Abstand.");
      }
      points.push({ speed: action.speed, sourceMs: action.sourceMs });
      next[index] = { ...clip, tempo: points.sort((a, b) => a.sourceMs - b.sourceMs) };
      break;
    }
    case "remove-tempo":
      next[index] = { ...clip, tempo: (clip.tempo ?? []).filter(({ sourceMs }) => sourceMs !== action.sourceMs) };
      break;
    case "mute":
      next[index] = { ...clip, muted: !clip.muted };
      break;
    default:
      throw new Error("Unbekannter Schnittbefehl.");
  }
  return { ...project, clips: next };
}

export function activeLayer(layer, timeMs) {
  return timeMs >= layer.startMs && timeMs < layer.startMs + layer.durationMs;
}

// Der Renderer liest diese Projektdaten und löst mediaId separat als lokale Quelle auf.
export function exportPlan(project) {
  const clips = layout(project.clips);
  const durationMs = clips.at(-1)?.endMs ?? 0;
  const layers = project.layers
    .filter(({ startMs }) => startMs < durationMs)
    .map((layer) => ({
      ...layer,
      ...(layer.kind === "audio" ? { fadeReferenceMs: layer.durationMs } : {}),
      ...(layer.kind === "effect" ? { rampMs: layer.durationMs } : {}),
      ...(layer.kind === "text" ? { textReferenceMs: layer.durationMs } : {}),
      durationMs: Math.min(layer.durationMs, durationMs - layer.startMs),
    }));
  return {
    schemaVersion: 1,
    name: project.name,
    durationMs,
    settings: { aspect: "16:9", ...project.exportOptions },
    clips,
    layers,
  };
}
