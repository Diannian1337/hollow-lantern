// A tiny event bus so the HUD can open menus without importing them (avoids circular imports).
const handlers = new Map();

export const bus = {
  on(name, fn) {
    if (!handlers.has(name)) handlers.set(name, new Set());
    handlers.get(name).add(fn);
    return () => handlers.get(name).delete(fn);
  },
  emit(name, ...args) {
    for (const fn of handlers.get(name) || []) fn(...args);
  },
};
