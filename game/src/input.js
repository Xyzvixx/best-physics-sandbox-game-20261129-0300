// SCRAPFORGE — input.js
// Keyboard + mouse, in one place. The game layer subscribes to the events
// it needs; this module only normalises them (canvas coordinates, key
// names) and tracks held keys. No sim logic lives here.
//
// Mouse: position in canvas pixels (canvas is 1280x800, scaled by CSS).
// Keys (the real map — see boot.js onKey and ui.js SHORTCUTS): Space
// run/pause, Z undo, Y redo, C copy, V mirror, Q/E/R rotate, F rockets,
// H help, M mute, Delete/Backspace remove (hover a part), 1-9/0 and
// Shift+1-4 select toolbar slots, Esc pause, 1/2/3 spawn in sandbox.

// Keys whose default browser action would scroll or otherwise fight the
// game; suppressed on keydown.
const SCROLL_KEYS = [' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

function normalizeKey(key) {
  return key.length === 1 ? key.toLowerCase() : key;
}

export function createInput(canvas) {
  const input = {
    mouse: { x: 0, y: 0, down: false, rightDown: false },
    keys: new Set(),
    // Callbacks the game layer assigns.
    onMouseDown: null,
    onMouseUp: null,
    onMouseMove: null,
    onKey: null,
    onWheel: null,
    toCanvas(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((clientX - rect.left) / rect.width) * canvas.width,
        y: ((clientY - rect.top) / rect.height) * canvas.height,
      };
    },
    attach() {
      canvas.addEventListener('mousemove', (e) => {
        const p = this.toCanvas(e.clientX, e.clientY);
        this.mouse.x = p.x;
        this.mouse.y = p.y;
        if (this.onMouseMove) this.onMouseMove(p, e);
      });
      canvas.addEventListener('mousedown', (e) => {
        const p = this.toCanvas(e.clientX, e.clientY);
        this.mouse.x = p.x;
        this.mouse.y = p.y;
        if (e.button === 0) this.mouse.down = true;
        if (e.button === 2) this.mouse.rightDown = true;
        if (this.onMouseDown) this.onMouseDown(p, e);
        e.preventDefault();
      });
      window.addEventListener('mouseup', (e) => {
        const p = this.toCanvas(e.clientX, e.clientY);
        if (e.button === 0) this.mouse.down = false;
        if (e.button === 2) this.mouse.rightDown = false;
        if (this.onMouseUp) this.onMouseUp(p, e);
      });
      canvas.addEventListener('contextmenu', (e) => e.preventDefault());
      canvas.addEventListener('wheel', (e) => {
        if (this.onWheel) this.onWheel(e.deltaY);
        e.preventDefault();
      }, { passive: false });
      window.addEventListener('keydown', (e) => {
        // Ignore repeats for action keys; held keys still register.
        if (!e.repeat) {
          if (this.onKey) this.onKey(e.key, e);
        }
        this.keys.add(normalizeKey(e.key));
        if (SCROLL_KEYS.includes(e.key)) {
          e.preventDefault();
        }
      });
      window.addEventListener('keyup', (e) => {
        this.keys.delete(normalizeKey(e.key));
      });
      window.addEventListener('blur', () => {
        this.keys.clear();
        this.mouse.down = false;
        this.mouse.rightDown = false;
      });
    },
    isDown(key) {
      return this.keys.has(normalizeKey(key));
    },
  };
  return input;
}
