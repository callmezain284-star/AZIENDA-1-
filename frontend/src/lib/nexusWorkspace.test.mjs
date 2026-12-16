import test from "node:test";
import assert from "node:assert/strict";

import {
  createDefaultNexusState,
  nexusStorageKey,
  normalizeNexusState,
  readNexusState,
  writeNexusState,
} from "./nexusWorkspace.mjs";

function storageMock() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

test("workspace preferences use an isolated key for each authenticated user", () => {
  const storage = storageMock();
  const firstUser = { ...createDefaultNexusState(), notes: "Personal note" };

  writeNexusState("user/1", firstUser, storage);

  assert.notEqual(nexusStorageKey("user/1"), nexusStorageKey("user/2"));
  assert.equal(readNexusState("user/1", storage).notes, "Personal note");
  assert.equal(readNexusState("user/2", storage).notes, "");
});

test("workspace projects start empty and discard legacy placeholder projects", () => {
  assert.deepEqual(createDefaultNexusState().projects, []);
  const state = normalizeNexusState({
    projects: [
      { id: "nexus", name: "NEXUS" },
      { id: "my-project", name: "My project", status: "Planning" },
    ],
  });
  assert.deepEqual(state.projects.map(({ id, name }) => ({ id, name })), [
    { id: "my-project", name: "My project" },
  ]);
});

test("saved workspace layout ignores unknown widgets and preserves missing defaults", () => {
  const state = normalizeNexusState({
    widgetOrder: ["ai", "unknown", "ai"],
    hiddenWidgets: ["business", "unknown"],
    refreshMinutes: 37,
  });

  assert.deepEqual(state.widgetOrder, ["ai", "personal", "projects", "business"]);
  assert.deepEqual(state.hiddenWidgets, ["business"]);
  assert.equal(state.refreshMinutes, 5);
});

test("corrupt local preferences recover without exposing another user's data", () => {
  const storage = storageMock();
  storage.setItem(nexusStorageKey("user-1"), "{invalid");

  assert.deepEqual(readNexusState("user-1", storage), createDefaultNexusState());
});
