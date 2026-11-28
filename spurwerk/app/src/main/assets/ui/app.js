import { keyTransform, TEXT_KEY_DEFAULTS, TEXT_TEMPLATES } from "./text-model.js";
import { EFFECTS } from "./effect-model.js";
import { discardMedia, makeClip, probe, readMedia, saveMedia } from "./media.js";
import { createPreview } from "./preview.js";
import { createHistory, loadProjects, makeProject, saveProject } from "./state.js";
import { audioSettings, clipOptions, colorSettings, DEFAULT_CROP, duration, edit, exportPlan, frameAt, layout, overlaySettings, parseSubtitles, projectTime, sourceTime, textSettings } from "./timeline.js";

const app = document.querySelector("#app");
const status = document.querySelector("#message");
const day = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" });
const select = (id) => document.getElementById(id);
let disposeScreen;
let messageTimeout;

function message(text) {
  clearTimeout(messageTimeout);
  status.textContent = text;
  status.hidden = !text;
  if (text) messageTimeout = setTimeout(() => { status.hidden = true; }, 5500);
}

function show(name) {
  app.replaceChildren(select(name).content.cloneNode(true));
}

function showProjects(projects) {
  show("projects");
  select("empty-projects").hidden = projects.length > 0;
  for (const project of projects) {
    const row = document.createElement("li");
    const link = document.createElement("a");
    const title = document.createElement("strong");
    const date = document.createElement("time");
    link.href = "#edit/" + project.id;
    title.textContent = project.name;
    date.dateTime = project.updatedAt || project.createdAt;
    date.textContent = day.format(new Date(date.dateTime));
    link.append(title, date);
    row.append(link);
    select("project-list").append(row);
  }
}

function visualKind(file) {
  return file.type.startsWith("image/") || /\.(?:png|jpe?g)$/i.test(file.name) ? "image" : "video";
}

async function importFiles(files, kind, updateProject) {
  const items = [];
  for (const file of files) {
    const mediaKind = kind === "visual" ? visualKind(file) : kind;
    items.push({ ...await probe(file, mediaKind), mediaKind });
  }
  await saveMedia(items);
  try {
    return updateProject(items);
  } catch (error) {
    await discardMedia(items).catch(() => {});
    throw error;
  }
}

function showMedia() {
  show("media");
  const form = select("create-project");
  const button = form.querySelector("button");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    const name = form.elements.name.value;
    const files = Array.from(form.elements.media.files);
    button.disabled = true;
    if (files.length) message("Videos werden vorbereitet …");
    try {
      const project = await importFiles(files, "visual", (items) => {
        if (!form.isConnected) throw new Error("Import wurde abgebrochen.");
        return saveProject(makeProject(name, items.map(makeClip)));
      });
      message("");
      location.replace("#edit/" + project.id);
    } catch (error) {
      if (form.isConnected) message(error.message);
    } finally {
      button.disabled = false;
    }
  });
}

function formatTime(ms) {
  const tenths = Math.floor(ms / 100);
  return Math.floor(tenths / 600) + ":" +
    String(Math.floor(tenths / 10) % 60).padStart(2, "0") + "." + (tenths % 10);
}

function supportsLocalRenderer() {
  if (!["127.0.0.1", "localhost"].includes(location.hostname)) return Promise.resolve(false);
  return fetch("/api/status")
    .then((response) => response.ok ? response.json() : {})
    .then(({ renderer }) => renderer === true)
    .catch(() => false);
}

async function downloadMP4(plan) {
  const ids = new Set([...plan.clips, ...plan.layers].flatMap(({ mediaId }) => mediaId ? [mediaId] : []));
  const media = [];
  const blobs = [];
  let bytes = 0;
  for (const id of ids) {
    const file = await readMedia(id);
    if (!file) throw new Error("Eine benötigte Quelldatei fehlt.");
    bytes += file.size;
    if (bytes >= 512 * 1024 * 1024) throw new Error("Der Export unterstützt bis zu 512 MiB Quelldaten.");
    media.push({ id, size: file.size });
    blobs.push(file);
  }
  const json = new TextEncoder().encode(JSON.stringify({ plan, media }));
  const prefix = new DataView(new ArrayBuffer(4));
  prefix.setUint32(0, json.length);
  const response = await fetch("/api/export", {
    method: "POST",
    headers: { "Content-Type": "application/vnd.spurwerk.export" },
    body: new Blob([prefix, json, ...blobs]),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(failure.error ?? "Der MP4-Export ist fehlgeschlagen.");
  }
  const url = URL.createObjectURL(await response.blob());
  const download = document.createElement("a");
  download.href = url;
  download.download = plan.name.replace(/[\/]/g, "_") + ".mp4";
  document.body.append(download);
  download.click();
  download.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function showEditor(project) {
  show("editor");
  select("editor-title").textContent = project.name;
  const history = createHistory(project, saveProject);
  const root = app.querySelector(".editor-layout");
  const track = select("timeline");
  const scrub = select("scrub");
  const play = select("play");
  const position = select("position");
  const trim = select("trim");
  const dialog = select("export-dialog");
  const exportForm = select("export-settings");
  const exportStatus = select("export-status");
  const renderButton = select("render-mp4");
  const renderSupport = supportsLocalRenderer();
  const looks = select("clip-options");
  const frame = root.querySelector(".preview-frame");
  const cropForm = select("crop-options");
  const frameForm = select("frame-options");
  const tempoForm = select("tempo-options");
  const transitionForm = select("transition-options");
  const colorForm = select("color-options");
  const audioEdit = select("edit-audio");
  const textEdit = select("edit-text");
  const textKeys = select("text-keys");
  const textForm = select("add-text");
  const textStyleFields = ["font", "weight", "outline", "outlineColor", "bubble", "bubbleColor", "curve", "enter", "exit", "loop", "highlight"];
  for (const [id, label] of TEXT_TEMPLATES) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    textForm.elements.template.append(option);
  }
  const effectEdit = select("edit-effect");
  const effectNames = new Map(EFFECTS.map(([id, label]) => [id, label]));
  const effectGroups = new Map();
  for (const [id, label, group] of EFFECTS) {
    if (!effectGroups.has(group)) {
      const node = document.createElement("optgroup");
      node.label = group;
      effectGroups.set(group, node);
      effectEdit.elements.effect.append(node);
    }
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    effectGroups.get(group).append(option);
  }
  const overlayForm = select("overlay-options");
  let exporting = false;

  function applyAspect() {
    const aspect = history.project.exportOptions.aspect ?? "16:9";
    frame.style.setProperty("--canvas-ratio", aspect.replace(":", " / "));
    preview.aspect(aspect);
  }
  const appendMedia = select("append-media");
  let selectedId = history.project.clips[0]?.id;
  const selectedLayers = { overlay: null, audio: null, text: null, effect: null };
  let items = [];
  let endMs = 0;
  let textPreviewEnd = null;
  const preview = createPreview(root, (ms, playing) => {
    scrub.value = ms;
    position.textContent = formatTime(ms) + " / " + formatTime(endMs);
    play.textContent = playing ? "Pause" : "Abspielen";
    if (playing && textPreviewEnd !== null && ms >= textPreviewEnd) {
      textPreviewEnd = null;
      queueMicrotask(() => preview.pause());
    }
  }, message);

  disposeScreen = () => preview.destroy();
  function commit(action) {
    try {
      history.commit(edit(history.project, action));
      refresh();
      return true;
    } catch (error) {
      message(error.message);
      return false;
    }
  }

  function setFields(form, values, names) {
    for (const name of names) form.elements[name].value = values[name];
  }

  function numberFields(form, names) {
    return Object.fromEntries(names.map((name) => [name, form.elements[name].valueAsNumber]));
  }

  function renderKeyframes(clip) {
    setFields(cropForm, clip.crop ?? DEFAULT_CROP, Object.keys(DEFAULT_CROP));
    const keys = select("keyframes");
    keys.replaceChildren();
    const fields = ["zoom", "x", "y"];
    const position = sourceTime(clip, preview.timeMs);
    const frame = frameAt(clip, position);
    setFields(frameForm, Object.fromEntries(fields.map((name) => [name, Math.round(frame[name])])), fields);
    for (const key of clip.keyframes ?? []) {
      if (key.sourceMs < clip.inMs || key.sourceMs > clip.outMs) continue;
      const row = document.createElement("li");
      const jump = document.createElement("button");
      jump.type = "button";
      const projectMs = projectTime(clip, key.sourceMs);
      jump.textContent = formatTime(projectMs);
      jump.addEventListener("click", () => {
        preview.pause();
        void preview.seek(projectMs);
        setFields(frameForm, key, fields);
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Keyframe entfernen";
      remove.addEventListener("click", () => commit({ type: "remove-keyframe", id: clip.id, sourceMs: key.sourceMs }));
      row.append(jump, remove);
      keys.append(row);
    }
  }

  function renderTempo(clip) {
    const list = select("tempo-points");
    list.replaceChildren();
    for (const point of clip.tempo ?? []) {
      const row = document.createElement("li");
      const jump = document.createElement("button");
      jump.type = "button";
      const within = point.sourceMs >= clip.inMs && point.sourceMs < clip.outMs;
      jump.textContent = (within ? formatTime(projectTime(clip, point.sourceMs)) : "Quelle " + formatTime(point.sourceMs)) +
        " · " + point.speed.toLocaleString("de-DE") + "×";
      jump.disabled = !within;
      jump.addEventListener("click", () => {
        preview.pause();
        void preview.seek(projectTime(clip, point.sourceMs));
        tempoForm.elements.rate.value = point.speed;
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Tempopunkt entfernen";
      remove.addEventListener("click", () => commit({ type: "remove-tempo", id: clip.id, sourceMs: point.sourceMs }));
      row.append(jump, remove);
      list.append(row);
    }
  }

  function renderClipTools() {
    const index = items.findIndex(({ id }) => id === selectedId);
    const clip = items[index];
    select("no-selection").hidden = Boolean(clip);
    select("clip-tools").hidden = !clip;
    select("looks-empty").hidden = Boolean(clip);
    looks.hidden = !clip;
    select("framing-options").hidden = !clip;
    if (!clip) return;
    renderKeyframes(clip);
    renderTempo(clip);
    setFields(colorForm, colorSettings(clip), ["brightness", "contrast", "saturation"]);
    transitionForm.hidden = index === 0;
    transitionForm.elements.mode.value = clip.blendMs ? clip.transition.mode : "none";
    transitionForm.elements.seconds.value = (clip.transition?.durationMs ?? 400) / 1000;
    const options = clipOptions(clip);
    for (const field of ["speed", "rotation", "volume"]) looks.elements[field].value = options[field];
    looks.elements.fadeIn.value = options.fadeInMs / 1000;
    looks.elements.fadeOut.value = options.fadeOutMs / 1000;
    looks.elements.mirror.value = options.mirror ? "yes" : "no";
    track.querySelectorAll("button").forEach((button, cursor) => {
      button.setAttribute("aria-pressed", String(cursor === index));
    });
    trim.elements.in.value = clip.inMs / 1000;
    trim.elements.out.value = clip.outMs / 1000;
    trim.elements.in.max = clip.sourceMs / 1000;
    trim.elements.out.max = clip.sourceMs / 1000;
    root.querySelector('[data-edit="left"]').disabled = index === 0;
    root.querySelector('[data-edit="right"]').disabled = index === items.length - 1;
    const isStill = clip.mediaKind === "image" || clip.mediaKind === "freeze";
    root.querySelector('[data-edit="freeze"]').disabled = isStill;
    root.querySelector('[data-edit="mute"]').disabled = isStill;
    root.querySelector('[data-edit="mute"]').textContent = clip.muted ? "Ton an" : "Ton aus";
  }

  function renderTextKeys(layer) {
    const list = select("text-key-list");
    list.replaceChildren();
    const fields = Object.keys(TEXT_KEY_DEFAULTS);
    const time = Math.max(0, Math.min(layer.durationMs, preview.timeMs - layer.startMs));
    textKeys.elements.at.max = layer.durationMs / 1000;
    textKeys.elements.at.value = time / 1000;
    setFields(textKeys, Object.fromEntries(Object.entries(keyTransform(layer, time))
      .map(([key, value]) => [key, Math.round(value)])), fields);
    for (const item of layer.textKeys ?? []) {
      const row = document.createElement("li");
      const jump = document.createElement("button");
      jump.type = "button";
      jump.textContent = formatTime(layer.startMs + item.atMs);
      jump.disabled = item.atMs > layer.durationMs;
      jump.addEventListener("click", () => {
        preview.pause();
        void preview.seek(layer.startMs + item.atMs);
        textKeys.elements.at.value = item.atMs / 1000;
        setFields(textKeys, item, fields);
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Keyframe entfernen";
      remove.addEventListener("click", () => commit({ type: "remove-text-key", id: layer.id, atMs: item.atMs }));
      row.append(jump, remove);
      list.append(row);
    }
  }

  function renderLayers() {
    select("layer-lanes").hidden = !endMs || !history.project.layers.length;
    const selectedOverlay = history.project.layers.find(({ id, kind }) => kind === "overlay" && id === selectedLayers.overlay);
    overlayForm.hidden = !selectedOverlay;
    if (selectedOverlay) {
      select("overlay-name").textContent = selectedOverlay.name;
      overlayForm.elements.start.value = selectedOverlay.startMs / 1000;
      overlayForm.elements.duration.value = selectedOverlay.durationMs / 1000;
      overlayForm.elements.duration.max = selectedOverlay.sourceMs / 1000;
      setFields(overlayForm, overlaySettings(selectedOverlay), ["size", "x", "y", "opacity", "mask", "key", "tolerance"]);
    }
    const sound = history.project.layers.find(({ id }) => id === selectedLayers.audio);
    const textLayer = history.project.layers.find(({ id }) => id === selectedLayers.text);
    audioEdit.hidden = !sound;
    textEdit.hidden = !textLayer;
    textKeys.hidden = !textLayer;
    if (sound) {
      const settings = audioSettings(sound);
      select("audio-name").textContent = sound.name;
      setFields(audioEdit, { start: sound.startMs / 1000, duration: sound.durationMs / 1000,
        in: settings.inMs / 1000, gain: settings.gain, fadeIn: settings.fadeInMs / 1000,
        fadeOut: settings.fadeOutMs / 1000 }, ["start", "duration", "in", "gain", "fadeIn", "fadeOut"]);
    }
    if (textLayer) {
      const settings = textSettings(textLayer);
      setFields(textEdit, { start: textLayer.startMs / 1000, duration: textLayer.durationMs / 1000,
        text: textLayer.text, ...settings }, ["start", "duration", "text", "size", "color", "position", ...textStyleFields]);
      textEdit.elements.motion.value = settings.motionMs / 1000;
      textEdit.elements.italic.checked = settings.italic;
      textEdit.elements.karaoke.checked = settings.karaoke;
      textEdit.elements.wordStarts.value = settings.wordStarts.map((time) => time / 1000).join(" ");
      renderTextKeys(textLayer);
    }
    const effect = history.project.layers.find(({ id }) => id === selectedLayers.effect);
    select("update-effect").disabled = !effect;
    if (effect) {
      setFields(effectEdit, { effect: effect.effect, start: effect.startMs / 1000, duration: effect.durationMs / 1000,
        from: effect.from, to: effect.to }, ["effect", "start", "duration", "from", "to"]);
    }
    for (const kind of ["text", "audio", "overlay", "effect"]) {
      const list = select(kind + "-layers");
      const lane = select(kind + "-lane");
      list.replaceChildren();
      lane.replaceChildren();
      const visibleLayers = history.project.layers.filter((entry) => entry.kind === kind);
      for (const [index, layer] of visibleLayers.entries()) {
        const row = document.createElement("li");
        const label = layer.text ?? layer.name ?? effectNames.get(layer.effect);
        if (layer.startMs < endMs) {
          const cue = document.createElement("span");
          cue.textContent = label;
          cue.style.left = (layer.startMs / endMs) * 100 + "%";
          cue.style.width = Math.min(layer.durationMs, endMs - layer.startMs) / endMs * 100 + "%";
          cue.setAttribute("aria-hidden", "true");
          lane.append(cue);
        }
        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "Entfernen";
        remove.addEventListener("click", () => commit({ type: "remove-layer", id: layer.id }));
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = formatTime(layer.startMs) + " · " + label;
        button.setAttribute("aria-pressed", String(selectedLayers[kind] === layer.id));
        button.addEventListener("click", () => {
          selectedLayers[kind] = layer.id;
          preview.pause();
          void preview.seek(layer.startMs);
          renderLayers();
        });
        row.append(button);
        if (kind === "effect") {
          const actions = document.createElement("div");
          actions.className = "effect-order";
          for (const [direction, label] of [[-1, "Früher anwenden"], [1, "Später anwenden"]]) {
            const order = document.createElement("button");
            order.type = "button";
            order.textContent = direction < 0 ? "↑" : "↓";
            order.setAttribute("aria-label", label);
            order.disabled = !visibleLayers[index + direction];
            order.addEventListener("click", () => commit({ type: "move-effect", id: layer.id, direction }));
            actions.append(order);
          }
          actions.append(remove);
          row.append(actions);
        } else {
          row.append(remove);
        }
        list.append(row);
      }
    }
  }

  function refresh() {
    items = layout(history.project.clips);
    endMs = items.at(-1)?.endMs ?? 0;
    if (!items.some(({ id }) => id === selectedId)) selectedId = items[0]?.id;
    scrub.max = endMs;
    scrub.disabled = !endMs;
    play.disabled = !endMs;
    select("undo").disabled = !history.canUndo;
    select("redo").disabled = !history.canRedo;
    track.replaceChildren();
    if (!endMs) track.textContent = "Die Videospur ist leer.";
    for (const clip of items) {
      const button = document.createElement("button");
      const name = document.createElement("strong");
      const time = document.createElement("span");
      button.type = "button";
      button.className = "timeline-clip";
      button.style.setProperty("--clip-width", Math.min(290, 72 + duration(clip) / 85) + "px");
      name.textContent = clip.name;
      time.textContent = (clip.blendMs ? "◈ " : "") + formatTime(clip.startMs) + " · " + formatTime(duration(clip));
      button.append(name, time);
      button.addEventListener("click", () => {
        selectedId = clip.id;
        preview.pause();
        const timeMs = preview.timeMs;
        if (timeMs < clip.startMs || timeMs >= clip.endMs) void preview.seek(clip.startMs);
        renderClipTools();
      });
      track.append(button);
    }
    renderClipTools();
    renderLayers();
    applyAspect();
    void preview.update(items, history.project.layers);
  }

  appendMedia.addEventListener("change", async () => {
    const files = Array.from(appendMedia.files);
    if (!files.length) return;
    appendMedia.disabled = true;
    message("Videos werden vorbereitet …");
    try {
      await importFiles(files, "visual", (sources) => {
        if (!root.isConnected) throw new Error("Import wurde abgebrochen.");
        history.commit(edit(history.project, { type: "append", clips: sources.map(makeClip) }));
      });
      message("");
      refresh();
    } catch (error) {
      if (root.isConnected) message(error.message);
    } finally {
      appendMedia.value = "";
      appendMedia.disabled = false;
    }
  });

  play.addEventListener("click", () => {
    textPreviewEnd = null;
    preview.toggle();
  });
  scrub.addEventListener("input", () => {
    textPreviewEnd = null;
    const timeMs = Number(scrub.value);
    preview.pause();
    void preview.seek(timeMs);
  });
  for (const command of ["undo", "redo"]) {
    select(command).addEventListener("click", () => {
      try {
        history[command]();
        refresh();
      } catch (error) {
        message(error.message);
      }
    });
  }

  trim.addEventListener("submit", (event) => {
    event.preventDefault();
    commit({
      type: "trim", id: selectedId,
      inMs: Math.round(trim.elements.in.valueAsNumber * 1000),
      outMs: Math.round(trim.elements.out.valueAsNumber * 1000),
    });
  });
  looks.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = looks.elements;
    const clip = items.find(({ id }) => id === selectedId);
    if (!clip) return;
    commit({ type: "set-options", id: selectedId, options: {
      speed: Number(fields.speed.value), rotation: Number(fields.rotation.value),
      mirror: fields.mirror.value === "yes", volume: fields.volume.valueAsNumber,
      saturation: clipOptions(clip).saturation,
      fadeInMs: Math.round(fields.fadeIn.valueAsNumber * 1000),
      fadeOutMs: Math.round(fields.fadeOut.valueAsNumber * 1000),
    } });
  });
  for (const button of root.querySelectorAll("[data-edit]")) {
    button.addEventListener("click", () => {
      const type = button.dataset.edit;
      if (type === "mark-in" || type === "mark-out") {
        const clip = items.find(({ id }) => id === selectedId);
        const sourceMs = sourceTime(clip, preview.timeMs);
        if (preview.timeMs < clip.startMs || preview.timeMs > clip.endMs) {
          message("Setze die Abspielposition in den gewählten Clip.");
          return;
        }
        commit({
          type: "trim", id: selectedId,
          inMs: type === "mark-in" ? sourceMs : clip.inMs,
          outMs: type === "mark-out" ? sourceMs : clip.outMs,
        });
        return;
      }
      if (type === "left" || type === "right") {
        commit({ type: "move", id: selectedId, direction: type === "left" ? -1 : 1 });
        return;
      }
      commit({ type, id: selectedId, playheadMs: preview.timeMs, newId: crypto.randomUUID() });
    });
  }

  colorForm.addEventListener("submit", (event) => {
    event.preventDefault();
    commit({ type: "color", id: selectedId, color: numberFields(colorForm, ["brightness", "contrast", "saturation"]) });
  });
  tempoForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const clip = items.find(({ id }) => id === selectedId);
    if (!clip || preview.timeMs < clip.startMs || preview.timeMs >= clip.endMs) {
      return message("Setze die Abspielposition in den gewählten Clip.");
    }
    commit({ type: "tempo", id: selectedId, sourceMs: sourceTime(clip, preview.timeMs),
      speed: Number(tempoForm.elements.rate.value) });
  });
  transitionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    commit({ type: "transition", id: selectedId, mode: transitionForm.elements.mode.value,
      durationMs: Math.round(transitionForm.elements.seconds.valueAsNumber * 1000) });
  });

  cropForm.addEventListener("submit", (event) => {
    event.preventDefault();
    commit({ type: "crop", id: selectedId, crop: numberFields(cropForm, Object.keys(DEFAULT_CROP)) });
  });
  frameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const clip = items.find(({ id }) => id === selectedId);
    if (!clip) return;
    const type = event.submitter?.value ?? "keyframe";
    if (type === "keyframe" && (preview.timeMs < clip.startMs || preview.timeMs > clip.endMs)) {
      return message("Setze die Abspielposition in den gewählten Clip.");
    }
    commit({ type, id: selectedId, frame: numberFields(frameForm, ["zoom", "x", "y"]),
      sourceMs: sourceTime(clip, preview.timeMs) });
  });

  const addOverlay = select("add-overlay");
  const overlayButton = addOverlay.querySelector("button");
  addOverlay.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (overlayButton.disabled) return;
    const [file] = addOverlay.elements.file.files;
    const startMs = preview.timeMs;
    if (!file) return;
    if (endMs - startMs < 100) return message("Das Overlay braucht mindestens 0,1 s Platz in der Timeline.");
    const mediaKind = visualKind(file);
    overlayButton.disabled = true;
    try {
      await importFiles([file], mediaKind, ([source]) => {
        if (!root.isConnected || endMs - startMs < 100) throw new Error("Der Import wurde abgebrochen.");
        const layer = {
          kind: "overlay", mediaKind, id: crypto.randomUUID(), mediaId: source.id, name: file.name,
          startMs, sourceMs: source.sourceMs,
          durationMs: Math.min(source.sourceMs, endMs - startMs, mediaKind === "image" ? 3000 : Infinity),
        };
        history.commit(edit(history.project, { type: "add-layer", layer }));
        selectedLayers.overlay = layer.id;
      });
      addOverlay.reset();
      refresh();
    } catch (error) {
      if (root.isConnected) message(error.message);
    } finally {
      overlayButton.disabled = false;
    }
  });
  overlayForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = overlayForm.elements;
    commit({ type: "set-overlay", id: selectedLayers.overlay,
      startMs: Math.round(fields.start.valueAsNumber * 1000),
      durationMs: Math.round(fields.duration.valueAsNumber * 1000),
      settings: { ...numberFields(overlayForm, ["size", "x", "y", "opacity", "tolerance"]),
        mask: fields.mask.value, key: fields.key.value },
    });
  });

  const panels = root.querySelectorAll("[data-panel]");
  for (const button of panels) {
    button.addEventListener("click", () => {
      for (const item of panels) {
        item.setAttribute("aria-pressed", String(item === button));
        select(item.dataset.panel).hidden = item !== button;
      }
    });
  }

  textForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (preview.timeMs >= endMs) return message("Setze die Abspielposition vor das Projektende.");
    const text = textForm.elements.text.value.trim();
    if (!text) return message("Gib zuerst einen Text ein.");
    const durationMs = Math.round(textForm.elements.duration.valueAsNumber * 1000);
    const preset = TEXT_TEMPLATES.find(([id]) => id === textForm.elements.template.value)?.[2] ?? {};
    if (preset.curve && Array.from(text).length > 60) return message("Textbögen unterstützen bis zu 60 Zeichen.");
    const id = crypto.randomUUID();
    const previous = selectedLayers.text;
    selectedLayers.text = id;
    if (commit({ type: "add-layer", layer: {
      id, kind: "text", text, startMs: preview.timeMs, durationMs, settings: preset,
    } })) textForm.reset();
    else selectedLayers.text = previous;
  });

  const subtitleInput = select("subtitle-file");
  subtitleInput.addEventListener("change", async () => {
    const [file] = subtitleInput.files;
    if (!file) return;
    try {
      if (file.size > 256 * 1024) throw new Error("SRT-Dateien dürfen höchstens 256 KiB groß sein.");
      const data = await file.text();
      if (!root.isConnected) return;
      const layers = parseSubtitles(data).filter(({ startMs }) => startMs < endMs);
      if (!layers.length) throw new Error("Kein Untertitel liegt innerhalb des Videos.");
      if (layers.length + history.project.layers.length > 200) throw new Error("Höchstens 200 Text- und Tonsegmente.");
      const karaoke = select("subtitle-karaoke").checked;
      commit({ type: "add-layers", layers: layers.map((layer) => ({
        ...layer, id: crypto.randomUUID(), settings: { karaoke },
      })) });
    } catch (error) {
      if (root.isConnected) message(error.message);
    } finally {
      subtitleInput.value = "";
    }
  });

  const audioForm = select("add-audio");
  const audioButton = audioForm.querySelector("button");
  audioForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (audioButton.disabled) return;
    const startMs = preview.timeMs;
    if (startMs >= endMs) return message("Setze die Abspielposition vor das Projektende.");
    const file = audioForm.elements.audio.files[0];
    if (!file) return;
    audioButton.disabled = true;
    try {
      await importFiles([file], "audio", ([source]) => {
        if (!root.isConnected || startMs >= endMs) throw new Error("Audio konnte hier nicht hinzugefügt werden.");
        history.commit(edit(history.project, { type: "add-layer", layer: {
          id: crypto.randomUUID(), kind: "audio", mediaId: source.id, name: file.name,
          startMs, durationMs: source.sourceMs, sourceMs: source.sourceMs,
        } }));
      });
      audioForm.reset();
      refresh();
    } catch (error) {
      if (root.isConnected) message(error.message);
    } finally {
      audioButton.disabled = false;
    }
  });

  for (const [kind, form] of [["audio", audioEdit], ["text", textEdit]]) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const fields = form.elements;
      const ms = (name) => Math.round(fields[name].valueAsNumber * 1000);
      const settings = kind === "audio"
        ? { gain: fields.gain.valueAsNumber, inMs: ms("in"), fadeInMs: ms("fadeIn"), fadeOutMs: ms("fadeOut") }
        : { ...Object.fromEntries(textStyleFields.map((name) => [name, fields[name].value])),
          color: fields.color.value, size: fields.size.valueAsNumber,
          position: fields.position.value, background: false, italic: fields.italic.checked,
          outline: fields.outline.valueAsNumber, curve: fields.curve.valueAsNumber,
          motionMs: ms("motion"), karaoke: fields.karaoke.checked,
          wordStarts: fields.wordStarts.value.trim().split(/\s+/).filter(Boolean)
            .map((value) => Math.round(Number(value.replace(",", ".")) * 1000)) };
      commit({ type: "set-" + kind, id: selectedLayers[kind], startMs: ms("start"), durationMs: ms("duration"),
        settings, text: kind === "text" ? fields.text.value.trim() : undefined });
    });
  }

  select("preview-text-clip").addEventListener("click", async () => {
    const layer = history.project.layers.find(({ id }) => id === selectedLayers.text);
    if (!layer || layer.startMs >= endMs) return message("Der Textclip liegt außerhalb des Videos.");
    preview.pause();
    await preview.seek(layer.startMs);
    if (!root.isConnected) return;
    textPreviewEnd = Math.min(endMs, layer.startMs + layer.durationMs);
    preview.toggle();
  });
  select("add-word-start").addEventListener("click", () => {
    const { wordStarts, start, duration, text, karaoke } = textEdit.elements;
    const time = Math.round(preview.timeMs - start.valueAsNumber * 1000);
    const values = wordStarts.value.trim().split(/\s+/).filter(Boolean);
    const previous = values.length ? Number(values.at(-1).replace(",", ".")) * 1000 : -1;
    const words = text.value.match(/\S+/gu) ?? [];
    if (time < 0 || time >= duration.valueAsNumber * 1000 || time <= previous || values.length >= words.length) {
      return message("Setze die Abspielposition auf den Beginn des nächsten Worts im Textclip.");
    }
    karaoke.checked = true;
    wordStarts.value = [...values, String(time / 1000)].join(" ");
  });
  select("text-key-at-playhead").addEventListener("click", () => {
    const layer = history.project.layers.find(({ id }) => id === selectedLayers.text);
    if (layer) textKeys.elements.at.value = Math.max(0, Math.min(layer.durationMs, preview.timeMs - layer.startMs)) / 1000;
  });
  textKeys.addEventListener("submit", (event) => {
    event.preventDefault();
    commit({ type: "text-key", id: selectedLayers.text, atMs: Math.round(textKeys.elements.at.valueAsNumber * 1000),
      key: numberFields(textKeys, Object.keys(TEXT_KEY_DEFAULTS)) });
  });

  select("effect-at-playhead").addEventListener("click", () => {
    effectEdit.elements.start.value = preview.timeMs / 1000;
  });
  effectEdit.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = effectEdit.elements;
    const startMs = Math.round(fields.start.valueAsNumber * 1000);
    const durationMs = Math.round(fields.duration.valueAsNumber * 1000);
    if (startMs >= endMs) return message("Der Effekt muss vor Projektende beginnen.");
    const previousId = selectedLayers.effect;
    const id = event.submitter?.value === "update" ? previousId : crypto.randomUUID();
    if (!id) return;
    selectedLayers.effect = id;
    if (commit({ type: "set-effect", id, effect: fields.effect.value, startMs, durationMs,
      from: fields.from.valueAsNumber, to: fields.to.valueAsNumber })) {
      void preview.seek(startMs);
    } else {
      selectedLayers.effect = previousId;
    }
  });

  select("open-export").addEventListener("click", () => {
    preview.pause();
    const plan = exportPlan(history.project);
    select("export-summary").textContent = plan.clips.length + " Clip(s) · " + formatTime(plan.durationMs);
    exportForm.elements.resolution.value = plan.settings.resolution;
    exportForm.elements.fps.value = plan.settings.fps;
    exportForm.elements.aspect.value = plan.settings.aspect;
    dialog.showModal();
    void renderSupport.then((supported) => {
      renderButton.hidden = !supported;
      renderButton.disabled = exporting || !plan.clips.length;
      if (!exporting) exportStatus.textContent = supported ? "" :
        "MP4-Export ist in der lokalen PC-Version verfügbar. Diese Oberfläche speichert die Ausgabeoptionen.";
    });
  });
  select("close-export").addEventListener("click", () => dialog.close());
  exportForm.addEventListener("submit", (event) => {
    event.preventDefault();
    try {
      history.settings(Object.fromEntries(new FormData(exportForm)));
      dialog.close();
      applyAspect();
      message("Exporteinstellungen gespeichert.");
    } catch (error) {
      message(error.message);
    }
  });
  renderButton.addEventListener("click", async () => {
    if (exporting || !exportForm.reportValidity()) return;
    exporting = true;
    renderButton.disabled = true;
    exportStatus.textContent = "MP4 wird lokal gerendert …";
    try {
      history.settings(Object.fromEntries(new FormData(exportForm)));
      applyAspect();
      await downloadMP4(exportPlan(history.project));
      exportStatus.textContent = "Die MP4-Datei wurde zum Download bereitgestellt.";
    } catch (error) {
      exportStatus.textContent = error.message;
    } finally {
      exporting = false;
      renderButton.disabled = !history.project.clips.length;
    }
  });
  refresh();
}

function render() {
  disposeScreen?.();
  disposeScreen = undefined;
  message("");
  const [screen, id] = location.hash.slice(1).split("/");
  try {
    const projects = loadProjects();
    if (screen === "media") {
      showMedia();
    } else if (screen === "edit" || screen === "export") {
      const project = projects.find((entry) => entry.id === id);
      if (project) {
        showEditor(project);
        if (screen === "export") select("open-export").click();
      } else {
        showProjects(projects);
        message("Dieser Entwurf ist auf diesem Gerät nicht verfügbar.");
      }
    } else {
      showProjects(projects);
    }
  } catch (error) {
    showProjects([]);
    message(error.message);
  }
}

window.addEventListener("hashchange", render);
render();
