import { copyFields } from "./model.js";

//! src/scenes/session.js · 进入场景前的原始状态和上一场景各保留一份，历史不嵌套。
export function createSceneSession({ state, model, confirmScene, onExit, refreshScenes, showToast }) {
  const { captureScene, applySceneData, restoreSceneLayout } = model;
  const sceneLibrary = state.scenes;
  const sceneById = id => sceneLibrary.find(item => item.id === id);

  function sceneChanged(item) {
    return JSON.stringify(captureScene(item.fields)) !== JSON.stringify(state.sceneSession?.baseline);
  }

  function switchScene(action, item) {
    const session = state.sceneSession;
    if (action === "exit") {
      const daily = session.origin;
      restoreSceneLayout({ layout: daily.layout, positions: daily.positions }, {});
      state.sceneSession = null;
      onExit();
      refreshScenes();
      return;
    }
    const previous = action === "back" ? session.previous : null;
    const restore = action === "origin";
    const target = restore ? null : previous ? sceneById(previous.id) : item;
    if (!restore && !target) return;
    const data = restore ? session.origin : previous ? previous.data : target.data;
    const strategy = restore || previous || !data.rooms ? "replace" : target.strategy;
    confirmScene(data, strategy, plan => {
      const current = captureScene();
      const origin = session?.origin || current;
      const last = session && session.id !== target?.id
        ? { id: session.id, data: current, baseline: session.baseline }
        : session?.previous;
      applySceneData(data, plan);
      state.sceneSession = restore ? null : {
        id: target.id, origin, previous: last || null,
        baseline: previous ? previous.baseline : captureScene(target.fields),
      };
      refreshScenes();
      showToast(restore ? "已恢复进入前状态" : "已应用场景 · " + target.name);
    });
  }

  function storeScene(existing, copy, label, keys, strategy) {
    const data = captureScene(keys);
    if (existing) Object.assign(data, copyFields(existing.data, keys));
    const entry = existing || { id: (state.sceneSerial = (state.sceneSerial || 0) + 1) };
    Object.assign(entry, { name: label, fields: keys, strategy, data });
    if (!existing) sceneLibrary.push(entry);
    const session = state.sceneSession;
    if (session && copy) {
      session.previous = { id: session.id, data: captureScene(), baseline: session.baseline };
      session.id = entry.id;
      session.baseline = structuredClone(data);
    } else if (session && existing) {
      for (const ref of [session, session.previous]) {
        if (ref?.id === entry.id) ref.baseline = { ...structuredClone(data), ...copyFields(ref.baseline, keys) };
      }
    }
  }

  function saveChanges(active) {
    active.data = captureScene(active.fields);
    state.sceneSession.baseline = structuredClone(active.data);
  }

  function removeScene(item) {
    if (!item || state.sceneSession?.id === item.id) return;
    if (state.sceneSession?.previous?.id === item.id) state.sceneSession.previous = null;
    const index = sceneLibrary.indexOf(item);
    if (index !== -1) sceneLibrary.splice(index, 1);
  }

  return { sceneById, sceneChanged, switchScene, storeScene, saveChanges, removeScene };
}
