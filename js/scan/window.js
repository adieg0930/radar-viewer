// Makes a panel a free window: drag it by its title bar, size it from the
// corner, and it comes back where it was left.
const MIN_W = 260, MIN_H = 170;

/** Keep a box {x, y, w, h} inside a view {w, h}. */
export function clampBox(box, view) {
  const w = Math.min(view.w, Math.max(MIN_W, box.w)), h = Math.min(view.h, Math.max(MIN_H, box.h));
  return { w, h, x: Math.max(0, Math.min(box.x, view.w - w)), y: Math.max(0, Math.min(box.y, view.h - h)) };
}

/** Where a new window goes: low on the left, leaving most of the map clear. */
export function startBox(view) {
  const narrow = view.w <= 700;
  const w = narrow ? view.w - 8 : Math.min(760, view.w - 16);
  const h = Math.round(view.h * 0.38); // a storm centered on the map stays above it
  return clampBox({ x: narrow ? 4 : 8, y: view.h - h - (narrow ? 4 : 8), w, h }, view);
}

/** `handle` moves the window, `grip` sizes it. Returns {place, toggleSize}. */
export function floating(root, handle, grip, key) {
  const view = () => ({ w: window.innerWidth, h: window.innerHeight });
  let box = null;
  try {
    const s = JSON.parse(localStorage.getItem(key));
    if (['x', 'y', 'w', 'h'].every((k) => Number.isFinite(s?.[k]))) box = s;
  } catch { /* nothing saved */ }
  let small = null; // the box to go back to after making it big

  // the saved box is kept as chosen; only what is shown is squeezed to the screen
  function place() {
    box ??= startBox(view());
    const b = clampBox(box, view());
    Object.assign(root.style, { left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });
    return b;
  }
  const keep = () => { try { localStorage.setItem(key, JSON.stringify(box)); } catch { /* not allowed */ } };

  function drag(part, change) {
    part.addEventListener('pointerdown', (e) => {
      if (e.button || (e.target !== part && e.target.closest('button'))) return;
      e.preventDefault();
      const from = place(), x = e.clientX, y = e.clientY;
      part.setPointerCapture(e.pointerId);
      const move = (m) => {
        box = clampBox(change(from, m.clientX - x, m.clientY - y), view());
        small = null;
        place();
      };
      const end = () => {
        part.removeEventListener('pointermove', move);
        part.removeEventListener('pointerup', end);
        part.removeEventListener('pointercancel', end);
        keep();
      };
      part.addEventListener('pointermove', move);
      part.addEventListener('pointerup', end);
      part.addEventListener('pointercancel', end);
    });
  }
  drag(handle, (b, dx, dy) => ({ ...b, x: b.x + dx, y: b.y + dy }));
  // the corner stays under the pointer, so the far corner does not move
  drag(grip, (b, dx, dy) => ({ x: b.x, y: b.y, w: Math.min(b.w + dx, view().w - b.x), h: Math.min(b.h + dy, view().h - b.y) }));
  window.addEventListener('resize', () => { if (!root.hidden) place(); });

  function toggleSize() {
    if (small) { box = small; small = null; } else {
      small = place();
      const v = view();
      box = clampBox({ x: small.x, y: 8, w: Math.max(small.w, Math.min(1100, v.w - 8)), h: v.h - 16 }, v);
    }
    place();
    keep();
  }
  return { place, toggleSize };
}
