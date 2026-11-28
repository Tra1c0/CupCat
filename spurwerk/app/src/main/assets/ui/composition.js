import { createEffectPreview } from "./effect-preview.js";
import { readMedia } from "./media.js";
import { activeLayer, clipOptions, colorSettings, DEFAULT_CROP, fadeLevel, frameAt, overlaySettings, sourceTime, speedAt } from "./timeline.js";

function drawClip(context, canvas, video, clip, timeMs) {
  if (video.readyState < 2) return;
  const { left, top, right, bottom } = clip.crop ?? DEFAULT_CROP;
  const w = video.videoWidth || video.naturalWidth;
  const h = video.videoHeight || video.naturalHeight;
  if (!w || !h) return;
  const sw = w * (100 - left - right) / 100;
  const sh = h * (100 - top - bottom) / 100;
  const { rotation, mirror } = clipOptions(clip);
  const { brightness, contrast, saturation } = colorSettings(clip);
  const { zoom, x, y } = frameAt(clip, sourceTime(clip, timeMs));
  const sideways = rotation % 180 !== 0;
  const scale = Math.min(canvas.width / (sideways ? sh : sw), canvas.height / (sideways ? sw : sh)) * zoom / 100;
  context.save();
  context.translate(canvas.width * (.5 + x / 100), canvas.height * (.5 + y / 100));
  context.rotate(rotation * Math.PI / 180);
  context.scale(mirror ? -1 : 1, 1);
  context.filter = `saturate(${saturation}%) contrast(${contrast}%) brightness(${brightness / 100 * fadeLevel(clip, timeMs)})`;
  context.drawImage(video, w * left / 100, h * top / 100, sw, sh,
    -sw * scale / 2, -sh * scale / 2, sw * scale, sh * scale);
  context.restore();
}

function removeKey(context, width, height, color, tolerance) {
  const pixels = context.getImageData(0, 0, width, height);
  const data = pixels.data;
  const green = color === "green" ? 255 : 0;
  const blue = color === "blue" ? 255 : 0;
  const thresholdSquared = 3 * (255 * tolerance / 100) ** 2;
  for (let i = 0; i < data.length; i += 4) {
    const delta = data[i] ** 2 + (data[i + 1] - green) ** 2 + (data[i + 2] - blue) ** 2;
    if (delta < thresholdSquared) data[i + 3] = 0;
  }
  context.putImageData(pixels, 0, 0);
}

export function createComposition(canvas, invalidate, reportError) {
  const context = canvas.getContext("2d");
  const applyEffects = createEffectPreview();
  const tracks = new Map();
  const buffer = document.createElement("canvas");
  const pixels = buffer.getContext("2d", { willReadFrequently: true });
  const blendFrame = document.createElement("canvas");
  const blendContext = blendFrame.getContext("2d");

  function init(layer) {
    const image = layer.mediaKind === "image";
    const node = document.createElement(image ? "img" : "video");
    const track = { node, image };
    tracks.set(layer.id, track);
    const redraw = () => { if (tracks.get(layer.id) === track) invalidate(); };
    if (!image) {
      node.muted = true;
      node.playsInline = true;
      node.preload = "auto";
      node.addEventListener("loadeddata", redraw);
      node.addEventListener("seeked", redraw);
    } else {
      node.addEventListener("load", redraw);
    }
    const fail = () => {
      if (tracks.get(layer.id) === track) reportError("Overlay kann auf diesem Gerät nicht geöffnet werden.");
    };
    node.addEventListener("error", fail);
    readMedia(layer.mediaId).then((file) => {
      if (tracks.get(layer.id) !== track) return;
      if (!file) return fail();
      track.url = URL.createObjectURL(file);
      node.src = track.url;
    }).catch(fail);
    return track;
  }

  function drawOverlay(layer, timeMs, running) {
    const { node, image } = tracks.get(layer.id) ?? init(layer);
    const width = image ? node.naturalWidth : node.videoWidth;
    const height = image ? node.naturalHeight : node.videoHeight;
    if (!width || !height || (!image && node.readyState < 2)) return;
    if (!image) {
      const target = Math.min(node.duration, (timeMs - layer.startMs) / 1000);
      if (!running) node.pause();
      if (Math.abs(node.currentTime - target) > (running ? .16 : .03)) node.currentTime = target;
      if (running && node.paused && !node.seeking) void node.play().catch(() => {});
    }

    const { size, x, y, opacity, mask, key, tolerance } = overlaySettings(layer);
    const scale = Math.min(canvas.width / width, canvas.height / height) * size / 100;
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const px = canvas.width * (.5 + x / 100);
    const py = canvas.height * (.5 + y / 100);
    context.save();
    context.globalAlpha = opacity / 100;
    if (mask === "oval") {
      context.beginPath();
      context.ellipse(px, py, w / 2, h / 2, 0, 0, 2 * Math.PI);
      context.clip();
    }
    let source = node;
    if (key !== "none") {
      const ratio = Math.min(1, 360 / Math.max(w, h));
      const bw = Math.max(1, Math.round(w * ratio));
      const bh = Math.max(1, Math.round(h * ratio));
      if (buffer.width !== bw || buffer.height !== bh) {
        buffer.width = bw;
        buffer.height = bh;
      }
      pixels.clearRect(0, 0, bw, bh);
      pixels.drawImage(node, 0, 0, bw, bh);
      removeKey(pixels, bw, bh, key, tolerance);
      source = buffer;
    }
    context.drawImage(source, px - w / 2, py - h / 2, w, h);
    context.restore();
  }

  function stillSource(clip, prefix) {
    const id = prefix + clip.id;
    const { node, image } = tracks.get(id) ?? init({ id, mediaId: clip.mediaId, mediaKind: clip.mediaKind });
    if (image) return { id, node };
    if (node.readyState < 2) return { id, node: null };
    const target = clip.freezeAtMs / 1000;
    if (Math.abs(node.currentTime - target) > .005) {
      node.currentTime = target;
      return { id, node: null };
    }
    return { id, node: node.seeking ? null : node };
  }

  function blendNext(incoming, transition, timeMs, running) {
    const still = incoming.mediaKind === "image" || incoming.mediaKind === "freeze";
    const id = "transition:" + incoming.id;
    const track = still ? stillSource(incoming, "transition:") :
      tracks.get(id) ?? init({ id, mediaId: incoming.mediaId });
    const { node } = track;
    if (!node || node.readyState < 2) return id;
    if (!still) {
      const position = sourceTime(incoming, Math.max(timeMs, incoming.startMs));
      if (!running || !transition) node.pause();
      if (Math.abs(node.currentTime - position / 1000) > (running && transition ? .14 : .03)) {
        node.currentTime = position / 1000;
        if (!running) return id;
      }
      const speed = speedAt(incoming, position);
      if (node.playbackRate !== speed) node.playbackRate = speed;
      node.muted = incoming.muted;
      node.volume = clipOptions(incoming).volume / 100 * fadeLevel(incoming, timeMs) * (transition?.progress ?? 0);
      if (transition && running && node.paused && !track.starting && !track.failed) {
        track.starting = true;
        node.play().catch((error) => {
          if (error.name !== "AbortError") track.failed = true;
        }).finally(() => { track.starting = false; });
      }
    }
    if (!transition) return id;
    if (blendFrame.width !== canvas.width || blendFrame.height !== canvas.height) {
      blendFrame.width = canvas.width;
      blendFrame.height = canvas.height;
    }
    blendContext.fillStyle = "#000";
    blendContext.fillRect(0, 0, canvas.width, canvas.height);
    drawClip(blendContext, blendFrame, node, incoming, timeMs);
    context.save();
    if (transition.mode === "dissolve") {
      context.globalAlpha = transition.progress;
    } else {
      const width = canvas.width * transition.progress;
      context.beginPath();
      context.rect(transition.mode === "wipe-left" ? canvas.width - width : 0, 0, width, canvas.height);
      context.clip();
    }
    context.drawImage(blendFrame, 0, 0);
    context.restore();
    return id;
  }

  function release(id, track) {
    tracks.delete(id);
    track.node.pause?.();
    track.node.removeAttribute("src");
    track.node.load?.();
    if (track.url) URL.revokeObjectURL(track.url);
  }

  return {
    aspect(value) {
      const [w, h] = value.split(":").map(Number);
      canvas.width = Math.round(Math.min(960, 960 * w / h));
      canvas.height = Math.round(Math.min(960, 960 * h / w));
    },
    draw(video, clip, layers, timeMs, running, transition, prepared) {
      context.fillStyle = "#000";
      context.fillRect(0, 0, canvas.width, canvas.height);
      canvas.hidden = !clip;
      const active = new Set();
      if (clip) {
        if (clip.mediaKind === "image" || clip.mediaKind === "freeze") {
          const { id, node } = stillSource(clip, "main:");
          active.add(id);
          if (node) drawClip(context, canvas, node, clip, timeMs);
        } else {
          drawClip(context, canvas, video, clip, timeMs);
        }
      }
      const incoming = transition?.incoming ?? prepared;
      if (incoming) active.add(blendNext(incoming, transition, timeMs, running));
      for (const layer of layers) {
        if (!clip || layer.kind !== "overlay" || !activeLayer(layer, timeMs)) continue;
        active.add(layer.id);
        drawOverlay(layer, timeMs, running);
      }
      if (clip) applyEffects(context, canvas, layers, timeMs);
      for (const [id, track] of tracks) {
        if (!active.has(id)) release(id, track);
      }
    },
    destroy() {
      for (const [id, track] of tracks) release(id, track);
    },
  };
}
