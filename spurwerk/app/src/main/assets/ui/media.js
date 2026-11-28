let database;

function openMedia() {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open("spurwerk-media", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("sources");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      database = undefined;
      throw error;
    });
  }
  return database;
}

async function writeMedia(items, remove = false) {
  if (!items.length) return;
  const db = await openMedia();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("sources", "readwrite");
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Medienspeicherung unterbrochen."));
    const store = transaction.objectStore("sources");
    for (const { id, file } of items) {
      if (remove) store.delete(id);
      else store.put(file, id);
    }
  });
}

export const saveMedia = (items) => writeMedia(items);
export const discardMedia = (items) => writeMedia(items, true);

export async function readMedia(id) {
  const db = await openMedia();
  return new Promise((resolve, reject) => {
    const request = db.transaction("sources").objectStore("sources").get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function probe(file, kind) {
  if (kind === "image") {
    if (!/\.(?:png|jpe?g)$/i.test(file.name) && !["image/png", "image/jpeg"].includes(file.type)) throw new Error("Nutze ein PNG- oder JPEG-Bild.");
    const bitmap = await createImageBitmap(file);
    bitmap.close();
    return { file, id: crypto.randomUUID(), sourceMs: 30 * 60 * 1000 };
  }
  return new Promise((resolve, reject) => {
    const media = document.createElement(kind);
    const url = URL.createObjectURL(file);
    function finish(error) {
      clearTimeout(timeout);
      const sourceMs = Math.round(media.duration * 1000);
      media.onloadedmetadata = null;
      media.onerror = null;
      media.removeAttribute("src");
      media.load();
      URL.revokeObjectURL(url);
      if (error || !Number.isFinite(sourceMs) || sourceMs < 100) {
        reject(new Error("Datei nicht lesbar oder kürzer als 0,1 s: " + file.name));
      } else {
        resolve({ file, id: crypto.randomUUID(), sourceMs });
      }
    }
    const timeout = setTimeout(() => finish(true), 12000);
    media.preload = "metadata";
    media.onloadedmetadata = () => finish(false);
    media.onerror = () => finish(true);
    media.src = url;
  });
}

export function makeClip({ id, file, sourceMs, mediaKind }) {
  const isImage = mediaKind === "image";
  return { id: crypto.randomUUID(), mediaId: id, name: file.name, sourceMs, inMs: 0,
    outMs: isImage ? 3000 : sourceMs, muted: isImage, mediaKind };
}
