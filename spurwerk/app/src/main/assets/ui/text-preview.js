import { captionTransform, textSettings, wordTimings } from "./text-model.js";

const fonts = { sans: "sans-serif", serif: "serif", mono: "monospace", display: "sans-serif-condensed, sans-serif" };

function build(layer) {
  const style = textSettings(layer);
  const wrapper = document.createElement("div");
  wrapper.className = "caption-item";
  wrapper.dataset.position = style.position;
  const line = document.createElement("span");
  line.className = "caption-line";
  line.dataset.bubble = style.bubble;
  line.style.color = style.color;
  line.style.fontFamily = fonts[style.font];
  line.style.fontSize = style.size + "%";
  line.style.fontWeight = style.weight === "bold" ? 700 : 400;
  line.style.fontStyle = style.italic ? "italic" : "normal";
  line.style.setProperty("--outline-color", style.outlineColor);
  line.style.setProperty("--outline-width", style.outline * .033 + "em");
  line.style.setProperty("--bubble-color", style.bubbleColor);
  const words = [];
  if (style.curve) {
    line.dataset.curved = "true";
    const characters = Array.from(layer.text.normalize("NFC"));
    for (const [i, glyph] of characters.entries()) {
      const piece = document.createElement("span");
      const spacing = Math.min(.68, 15 / characters.length);
      const x = i - (characters.length - 1) / 2;
      const f = x * 2 / Math.max(1, characters.length - 1);
      piece.textContent = glyph === " " ? "\u00a0" : glyph;
      piece.style.left = x * spacing + "em";
      piece.style.top = style.curve / 100 * (f * f - 1) * 1.5 + "em";
      piece.style.transform = `translateX(-50%) rotate(${f * style.curve * .31}deg)`;
      line.append(piece);
    }
  } else if (style.karaoke) {
    for (const token of layer.text.match(/\s+|\S+/gu) ?? []) {
      if (/^\s/u.test(token)) {
        line.append(document.createTextNode(token));
      } else {
        const part = document.createElement("span");
        part.textContent = token;
        words.push(part);
        line.append(part);
      }
    }
  } else {
    line.textContent = layer.text;
  }
  wrapper.append(line);
  return { wrapper, layer, style, words, starts: wordTimings(layer) };
}

export function captionPainter(root) {
  let nodes = [];
  return (captions, timeMs) => {
    if (!root.replaceChildren) {
      root.textContent = captions.map(({ text }) => text).join("\n");
      return;
    }
    if (nodes.length !== captions.length || nodes.some((item, index) => item.layer !== captions[index])) {
      nodes = captions.map(build);
      root.replaceChildren(...nodes.map(({ wrapper }) => wrapper));
    }
    for (const { layer, wrapper, style, words, starts } of nodes) {
      const elapsed = timeMs - layer.startMs;
      const key = captionTransform(layer, elapsed);
      const anchor = { top: 8, middle: 50, bottom: 92 }[style.position];
      wrapper.style.left = 50 + key.x + "%";
      wrapper.style.top = anchor + key.y + "%";
      wrapper.style.opacity = key.opacity / 100;
      wrapper.style.transform = `translate(-50%,var(--text-anchor)) rotate(${key.rotation}deg) scale(${key.scale / 100})`;
      const active = starts.findLastIndex((start) => start <= elapsed);
      for (const [i, word] of words.entries()) word.style.color = i === active ? style.highlight : "";
    }
  };
}
