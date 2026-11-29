// SCRAPFORGE — input.js
// Mouse and keyboard wiring between the canvas and the game. This
// module owns no game logic: it translates raw browser events into the
// two things boot.js consumes — a canvas-space point for the mouse and
// a lowercased key name for the keyboard — and keeps the small pieces
// of state boot.js reads back (the pointer position and the set of
// keys currently held down).
//
// The canvas is drawn at 1280x800 but CSS may scale it, so every mouse
// coordinate is mapped through getBoundingClientRect: the rect gives
// the on-screen size, and the ratio of canvas pixels to screen pixels
// turns a client coordinate into a world coordinate.

export function createInput(canvas) {
  const input = {
    // Last pointer position in canvas pixels (1280x800 space).
    mouse: { x: 0, y: 0 },
    // Keys currently held, stored exactly as the browser reports them
    // (e.key: 'Shift', 'a', ' ' ...). Tests and boot.js add and remove
    // entries directly, so this stays a plain public Set.
    keys: new Set(),
    // Slots boot.js fills in: called with a canvas-space point and the
    // original event (mouse), or with the lowercased key (keyboard).
    onMouseDown: null,
    onMouseMove: null,
    onKey: null,
    // True while the named key is held. The comparison is
    // case-insensitive, so isDown('Shift') finds a stored 'Shift' and
    // isDown('shift') finds it too.
    isDown(name) {
      if (typeof name !== 'string') return false;
      if (input.keys.has(name)) return true;
      const lower = name.toLowerCase();
      if (input.keys.has(lower)) return true;
      const titled = lower.charAt(0).toUpperCase() + lower.slice(1);
      return input.keys.has(titled);
    },
    attach,
    detach,
  };

  let attached = false;

  function toCanvasPoint(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function handleMouseMove(e) {
    const p = toCanvasPoint(e);
    input.mouse.x = p.x;
    input.mouse.y = p.y;
    if (typeof input.onMouseMove === 'function') input.onMouseMove(p, e);
  }

  function handleMouseDown(e) {
    const p = toCanvasPoint(e);
    input.mouse.x = p.x;
    input.mouse.y = p.y;
    if (typeof input.onMouseDown === 'function') input.onMouseDown(p, e);
  }

  function handleKeyDown(e) {
    input.keys.add(e.key);
    // Space scrolls the page; the game uses it to run and pause.
    if (e.key === ' ') e.preventDefault();
    if (typeof input.onKey === 'function') {
      input.onKey(String(e.key).toLowerCase());
    }
  }

  function handleKeyUp(e) {
    input.keys.delete(e.key);
  }

  // Losing the window (alt-tab, devtools) drops keyup events, which
  // would leave Shift "held" forever. Clear the set on blur instead.
  function handleBlur() {
    input.keys.clear();
  }

  function handleContextMenu(e) {
    // Right-click cancels a beam in progress; the browser menu must
    // never pop up over the yard instead.
    e.preventDefault();
  }

  function attach() {
    if (attached) return;
    attached = true;
    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mousedown', handleMouseDown);
    canvas.addEventListener('contextmenu', handleContextMenu);
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('keydown', handleKeyDown);
      window.addEventListener('keyup', handleKeyUp);
      window.addEventListener('blur', handleBlur);
    }
  }

  function detach() {
    if (!attached) return;
    attached = false;
    canvas.removeEventListener('mousemove', handleMouseMove);
    canvas.removeEventListener('mousedown', handleMouseDown);
    canvas.removeEventListener('contextmenu', handleContextMenu);
    if (typeof window !== 'undefined' && window.removeEventListener) {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    }
  }

  return input;
}
