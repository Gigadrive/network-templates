// The start page: draws the built-in pictures, shrinks a chosen photo, and creates the room.

import { drawArt } from './art.js';

const MAX_SIDE = 1800;
const MIN_ASPECT = 0.5;
const MAX_ASPECT = 2;
/** Bigger files than this are refused before the browser tries to decode them. */
const MAX_ORIGINAL_BYTES = 30 * 1024 * 1024;

for (const canvas of document.querySelectorAll('canvas[data-art]')) {
  canvas.width = 300 * devicePixelRatio;
  canvas.height = 200 * devicePixelRatio;
  drawArt(canvas, canvas.dataset.art);
}

const form = document.getElementById('create');
const fileInput = document.getElementById('photo');
const preview = document.getElementById('photo-preview');
const errorBox = document.getElementById('create-error');
const button = document.getElementById('create-button');
const photoRadio = form.querySelector('input[value="photo"]');
let photo = null;

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = !message;
}

// Picking "Your photo" opens the file chooser straight away.
photoRadio.addEventListener('click', () => {
  if (!photo) fileInput.click();
});
preview.addEventListener('click', (event) => {
  event.preventDefault();
  photoRadio.checked = true;
  fileInput.click();
});

/** Shrinks the photo to at most 1800 pixels a side, crops it to between 1:2 and 2:1, and makes it a JPEG. */
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  let sw = bitmap.width;
  let sh = bitmap.height;
  if (sw / sh > MAX_ASPECT) sw = sh * MAX_ASPECT;
  if (sw / sh < MIN_ASPECT) sh = sw / MIN_ASPECT;
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.86));
  return { blob, aspect: canvas.width / canvas.height, url: URL.createObjectURL(blob) };
}

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  showError('');
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return showError('Choose a JPEG, PNG or WebP photo.');
  if (file.size > MAX_ORIGINAL_BYTES) return showError('That photo is too large. Choose one under 30 MB.');
  try {
    photo = await shrink(file);
  } catch {
    return showError('That photo could not be read. Try another one.');
  }
  preview.innerHTML = '';
  preview.style.backgroundImage = `url(${photo.url})`;
  preview.classList.add('filled');
  photoRadio.checked = true;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  const data = new FormData(form);
  const picture = data.get('picture');
  const pieces = data.get('pieces');
  if (picture === 'photo' && !photo) {
    fileInput.click();
    return showError('Choose a photo first.');
  }
  button.disabled = true;
  button.textContent = picture === 'photo' ? 'Uploading…' : 'Setting the table…';
  try {
    const response =
      picture === 'photo'
        ? await fetch(`/rooms/photo?pieces=${pieces}&aspect=${photo.aspect.toFixed(4)}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: photo.blob })
        : await fetch('/rooms', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ picture, pieces: Number(pieces) }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? 'The puzzle could not be made. Try again.');
    remember(body.code, picture);
    location.href = body.url;
  } catch (error) {
    showError(error.message);
    button.disabled = false;
    button.textContent = 'Start the puzzle';
  }
});

// Puzzles started or joined on this device, newest first. Kept in this browser only.
function remember(code, picture) {
  try {
    const list = JSON.parse(localStorage.getItem('jigsaw-recent') ?? '[]').filter((item) => item.code !== code);
    list.unshift({ code, picture, at: Date.now() });
    localStorage.setItem('jigsaw-recent', JSON.stringify(list.slice(0, 8)));
  } catch {
    // Storage is unavailable; the list is a convenience.
  }
}

const NAMES = { dusk: 'Hills at dusk', tiles: 'Tiles', meadow: 'Meadow', harbour: 'Harbour at night', photo: 'Photo' };
try {
  const list = JSON.parse(localStorage.getItem('jigsaw-recent') ?? '[]');
  if (list.length > 0) {
    const ul = document.getElementById('recent-list');
    for (const item of list) {
      const li = document.createElement('li');
      const link = document.createElement('a');
      link.href = `/r/${item.code}`;
      link.textContent = NAMES[item.picture] ?? 'Puzzle';
      const when = document.createElement('span');
      when.className = 'muted';
      when.textContent = new Date(item.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      li.append(link, when);
      ul.append(li);
    }
    document.getElementById('recent').hidden = false;
  }
} catch {
  // No storage, no list.
}
