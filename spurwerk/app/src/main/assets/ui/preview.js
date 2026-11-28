import { captionPainter } from "./text-preview.js";
import { createComposition } from "./composition.js";
import { activeLayer, audioGain, audioSettings, clipAt, clipOptions, fadeLevel, projectTime, sourceTime, speedAt, transitionAt } from "./timeline.js";
import { readMedia } from "./media.js";

export function createPreview(root, reportTime, reportError) {
  const video = root.querySelector("video");
  const caption = root.querySelector("#caption");
  const empty = root.querySelector("#preview-empty");
  const audioTracks = new Map();
  let items = [];
  let layers = [];
  let currentClip;
  let playheadMs = 0;
  let playing = false;
  let animation;
  let revision = 0;
  let currentUrl;
  let ready;
  let stillSince;
  let stillStart;
  const canvas = root.querySelector("canvas");
  const composition = canvas ? createComposition(canvas, draw, reportError) : null;

  function isStill(clip) {
    return clip?.mediaKind === "image" || clip?.mediaKind === "freeze";
  }

  function running() {
    return playing && (isStill(currentClip) || !video.paused);
  }

  function draw() {
    const next = currentClip && items[items.indexOf(currentClip) + 1];
    const prepared = next?.blendMs && next.startMs - playheadMs < 1200 ? next : null;
    const transition = currentClip && transitionAt(items, currentClip, playheadMs);
    composition?.draw(video, currentClip, layers, playheadMs, running(), transition, prepared);
  }

  const paintCaptions = captionPainter(caption);
  function updateLayers() {
    paintCaptions(layers.filter((layer) => layer.kind === "text" && activeLayer(layer, playheadMs)), playheadMs);
    for (const layer of layers) {
      if (layer.kind !== "audio") continue;
      let track = audioTracks.get(layer.id);
      if (!activeLayer(layer, playheadMs)) {
        track?.node.pause();
        continue;
      }
      if (!track) {
        track = { node: new Audio(), url: null };
        audioTracks.set(layer.id, track);
        track.node.onerror = () => reportError("Tonspur kann auf diesem Gerät nicht abgespielt werden.");
        readMedia(layer.mediaId).then((file) => {
          if (audioTracks.get(layer.id) !== track) return;
          if (!file) throw new Error("Audiodatei fehlt.");
          track.url = URL.createObjectURL(file);
          track.node.src = track.url;
        }).catch(() => {
          if (audioTracks.get(layer.id) === track) reportError("Tonspur ist nicht verfügbar.");
        });
      }
      const audio = track.node;
      if (audio.readyState < 1) continue;
      const target = (audioSettings(layer).inMs + playheadMs - layer.startMs) / 1000;
      audio.volume = audioGain(layer, playheadMs);
      if (Math.abs(audio.currentTime - target) > .18 || audio.paused) audio.currentTime = target;
      if (running() && audio.paused && !track.starting && !track.failed) {
        track.starting = true;
        audio.play().catch((error) => {
          if (error.name === "AbortError" || audioTracks.get(layer.id) !== track) return;
          track.failed = true;
          reportError("Tonspur konnte nicht gestartet werden.");
        }).finally(() => { track.starting = false; });
      } else if (!running()) {
        audio.pause();
      }
    }
  }

  function updateFade(clip) {
    if (!clip) return;
    const level = fadeLevel(clip, playheadMs);
    const transition = transitionAt(items, clip, playheadMs);
    video.volume = clipOptions(clip).volume / 100 * level * (1 - (transition?.progress ?? 0));
  }

  function publish() {
    updateFade(currentClip);
    updateLayers();
    draw();
    reportTime(playheadMs, playing);
  }

  function stop() {
    playing = false;
    cancelAnimationFrame(animation);
    video.pause();
    for (const { node } of audioTracks.values()) node.pause();
  }

  function unloadVideo() {
    video.removeAttribute("src");
    video.load();
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = undefined;
    ready = undefined;
  }

  async function seek(targetMs) {
    const ticket = ++revision;
    cancelAnimationFrame(animation);
    video.pause();
    playheadMs = Math.max(0, Math.min(targetMs, items.at(-1)?.endMs ?? 0));
    const clip = clipAt(items, playheadMs);
    empty.hidden = Boolean(clip);
    if (!clip) {
      if (currentClip || currentUrl) unloadVideo();
      currentClip = undefined;
      stop();
      publish();
      return;
    }
    const changed = currentClip?.mediaId !== clip.mediaId || (isStill(currentClip) && !isStill(clip));
    currentClip = clip;
    if (isStill(clip)) {
      if (currentUrl || ready) unloadVideo();
      stillSince = performance.now();
      stillStart = playheadMs;
      publish();
      if (playing) animation = requestAnimationFrame(tick);
      return;
    }
    const sourceMs = sourceTime(clip, playheadMs);
    video.muted = clip.muted;
    updateFade(clip);
    const speed = speedAt(clip, sourceMs);
    video.defaultPlaybackRate = speed;
    video.playbackRate = speed;
    if (changed) {
      unloadVideo();
      const loading = readMedia(clip.mediaId).then((file) => {
        if (currentClip?.mediaId !== clip.mediaId || ready !== loading) return false;
        if (!file) throw new Error("Die Quelldatei fehlt auf diesem Gerät.");
        currentUrl = URL.createObjectURL(file);
        video.src = currentUrl;
        return true;
      });
      ready = loading;
    }
    publish();
    try {
      if (!await ready || ticket !== revision) return;
      video.currentTime = sourceMs / 1000;
      if (!playing) return;
      await video.play();
      if (ticket === revision && playing) animation = requestAnimationFrame(tick);
    } catch (error) {
      if (ticket !== revision || error.name === "AbortError") return;
      stop();
      publish();
      reportError(error.message || "Vorschau kann nicht gestartet werden.");
    }
  }

  function advance() {
    if (!currentClip || !playing) return;
    if (currentClip.endMs >= (items.at(-1)?.endMs ?? 0)) {
      playheadMs = currentClip.endMs;
      stop();
      publish();
    } else {
      void seek(currentClip.endMs);
    }
  }

  function tick() {
    if (!playing || !currentClip) return;
    if (isStill(currentClip)) {
      playheadMs = Math.min(currentClip.endMs, stillStart + Math.round(performance.now() - stillSince));
      if (playheadMs >= currentClip.endMs) return advance();
      publish();
      animation = requestAnimationFrame(tick);
      return;
    }
    const sourceMs = Math.round(video.currentTime * 1000);
    if (sourceMs >= currentClip.outMs) {
      advance();
      return;
    }
    playheadMs = Math.max(currentClip.startMs, projectTime(currentClip, sourceMs));
    const speed = speedAt(currentClip, sourceMs);
    if (video.playbackRate !== speed) video.playbackRate = speed;
    publish();
    animation = requestAnimationFrame(tick);
  }

  function releaseTrack(id, { node, url }) {
    node.pause();
    node.removeAttribute("src");
    node.load();
    if (url) URL.revokeObjectURL(url);
    audioTracks.delete(id);
  }

  video.addEventListener("ended", advance);
  video.addEventListener("loadeddata", draw);
  video.addEventListener("seeked", draw);
  video.addEventListener("error", () => {
    stop();
    publish();
    reportError("Dieser Videocodec kann in der Vorschau nicht abgespielt werden.");
  });

  return {
    get timeMs() { return playheadMs; },
    aspect(value) {
      composition?.aspect(value);
      draw();
    },
    update(newItems, newLayers) {
      stop();
      items = newItems;
      layers = newLayers;
      for (const [id, track] of audioTracks) {
        if (!layers.some((layer) => layer.id === id)) releaseTrack(id, track);
      }
      return seek(playheadMs);
    },
    seek,
    toggle() {
      if (playing) {
        stop();
        publish();
      } else if (items.length) {
        playing = true;
        void seek(playheadMs >= items.at(-1).endMs ? 0 : playheadMs);
      }
    },
    pause() {
      stop();
      publish();
    },
    destroy() {
      ++revision;
      stop();
      composition?.destroy();
      currentClip = undefined;
      unloadVideo();
      for (const [id, track] of audioTracks) releaseTrack(id, track);
    },
  };
}
