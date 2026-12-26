// Tag entry, arcade style: three letters or digits, by keyboard, mouse or touch.

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/**
 * @param {HTMLElement} root the element that holds the three slots
 * @param {function(): void} onChange called after every change, for the click sound
 */
export function createTagEntry(root, onChange) {
  let letters = ['A', 'A', 'A'];
  let active = 0;

  const render = () => {
    root.innerHTML = letters
      .map((ch, i) =>
        `<div class="tag-slot${i === active ? ' active' : ''}" data-i="${i}">` +
        '<button type="button" data-d="1" tabindex="-1" aria-label="Next letter">&#9650;</button>' +
        `<div class="letter" data-pick="1">${ch}</div>` +
        '<button type="button" data-d="-1" tabindex="-1" aria-label="Previous letter">&#9660;</button>' +
        '</div>')
      .join('');
  };
  const cycle = (i, d) => {
    const at = CHARS.indexOf(letters[i]);
    letters[i] = CHARS[(at + d + CHARS.length) % CHARS.length];
  };

  root.addEventListener('click', (e) => {
    const slot = e.target.closest('.tag-slot');
    if (!slot) return;
    active = Number(slot.dataset.i);
    if (e.target.dataset.d) cycle(active, Number(e.target.dataset.d));
    onChange();
    render();
  });
  render();

  return {
    get value() { return letters.join(''); },
    set(text) {
      const clean = String(text).toUpperCase().replace(/[^A-Z0-9]/g, '').padEnd(3, 'A').slice(0, 3);
      letters = clean.split('');
      active = 0;
      render();
    },
    /** Returns true when the key was used. */
    key(e) {
      const k = e.key;
      if (k.length === 1 && CHARS.includes(k.toUpperCase())) {
        letters[active] = k.toUpperCase();
        active = Math.min(2, active + 1);
      } else if (k === 'Backspace' || k === 'ArrowLeft') {
        active = Math.max(0, active - 1);
      } else if (k === 'ArrowRight' || k === 'Tab') {
        active = Math.min(2, active + 1);
      } else if (k === 'ArrowUp') {
        cycle(active, 1);
      } else if (k === 'ArrowDown') {
        cycle(active, -1);
      } else {
        return false;
      }
      onChange();
      render();
      return true;
    },
  };
}
