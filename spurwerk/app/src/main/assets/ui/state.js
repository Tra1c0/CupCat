const storageKey = "spurwerk.projects.v1";

export function loadProjects() {
  const data = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (!Array.isArray(data)) throw new Error("Projektliste kann nicht gelesen werden.");
  return data.map((project) => ({ clips: [], layers: [], ...project }));
}

export function makeProject(name, clips) {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    name: name.trim() || "Unbenanntes Projekt",
    createdAt: now,
    updatedAt: now,
    clips,
    layers: [],
    exportOptions: { resolution: "1080", fps: "30" },
  };
}

export function saveProject(project) {
  const projects = loadProjects().filter(({ id }) => id !== project.id);
  const updated = { ...project, updatedAt: new Date().toISOString() };
  localStorage.setItem(storageKey, JSON.stringify([updated, ...projects]));
  return updated;
}

export function createHistory(initialProject, save) {
  let project = initialProject;
  const past = [];
  const future = [];
  return {
    get project() { return project; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    commit(next) {
      if (next === project) return;
      const saved = save(next);
      past.push(project);
      if (past.length > 50) past.shift();
      future.length = 0;
      project = saved;
    },
    undo() {
      if (!past.length) return;
      const saved = save({ ...past.at(-1), exportOptions: project.exportOptions });
      past.pop();
      future.push(project);
      project = saved;
    },
    redo() {
      if (!future.length) return;
      const saved = save({ ...future.at(-1), exportOptions: project.exportOptions });
      future.pop();
      past.push(project);
      project = saved;
    },
    settings(options) {
      project = save({ ...project, exportOptions: options });
    },
  };
}
