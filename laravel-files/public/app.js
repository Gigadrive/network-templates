// Uploads go from the browser straight to File Storage. For each file the page hashes it, asks the
// app to open an upload session for exactly that size and SHA-256, and sends the bytes to the
// session's tus URL in chunks. File Storage creates the object when the last chunk lands.

const form = document.getElementById('upload');
const csrf = document.querySelector('meta[name="csrf-token"]').content;

// Every chunk but the last must be at least 5 MiB.
const CHUNK_BYTES = 8 * 1024 * 1024;

if (form) {
  const input = form.querySelector('input[type="file"]');
  const dropzone = form.querySelector('.dropzone');
  const progress = form.querySelector('.progress');
  const submit = form.querySelector('button[type="submit"]');
  const maxBytes = Number(form.dataset.maxBytes);

  const row = (name) => {
    const item = document.createElement('li');
    item.innerHTML = '<span class="file"></span><span class="state muted">Waiting</span><div class="bar"><span></span></div>';
    item.querySelector('.file').textContent = name;
    progress.append(item);
    return {
      state: (text, failed = false) => {
        const state = item.querySelector('.state');
        state.textContent = text;
        state.classList.toggle('failed', failed);
      },
      bar: (fraction) => {
        item.querySelector('.bar span').style.width = `${Math.round(fraction * 100)}%`;
      },
    };
  };

  // crypto.subtle has no streaming digest, so the file is read into memory once.
  const sha256 = async (file) => {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  };

  const openSession = async (file, digest, retention) => {
    const response = await fetch(form.dataset.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-TOKEN': csrf },
      body: JSON.stringify({ name: file.name, size: file.size, sha256: digest, type: file.type || null, retention }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const firstError = body.errors ? Object.values(body.errors)[0][0] : null;
      throw new Error(firstError || body.message || `The app answered ${response.status}`);
    }
    return body;
  };

  // A failed request worth trying again: the connection dropped, the server had a moment, or
  // the offset we sent no longer matches the one File Storage holds.
  const failure = (status) => {
    const error = new Error(status === 0 ? 'The upload was interrupted' : `File Storage answered ${status}`);
    error.retryable = status === 0 || status === 409 || status === 423 || status === 429 || status >= 500;
    return error;
  };

  // One tus PATCH per chunk. File Storage answers with the offset it now holds.
  const patch = (url, chunk, offset, onProgress) =>
    new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('PATCH', url);
      request.setRequestHeader('Tus-Resumable', '1.0.0');
      request.setRequestHeader('Upload-Offset', String(offset));
      request.setRequestHeader('Content-Type', 'application/offset+octet-stream');
      request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded);
      request.onload = () =>
        request.status === 204 || request.status === 200
          ? resolve(Number(request.getResponseHeader('Upload-Offset') ?? offset + chunk.size))
          : reject(failure(request.status));
      request.onerror = () => reject(failure(0));
      request.send(chunk);
    });

  // A tus HEAD: how many bytes File Storage holds. It counts only whole chunks it has stored.
  const storedOffset = (url) =>
    new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('HEAD', url);
      request.setRequestHeader('Tus-Resumable', '1.0.0');
      request.onload = () => {
        const offset = request.getResponseHeader('Upload-Offset');
        request.status >= 200 && request.status < 300 && offset !== null
          ? resolve(Number(offset))
          : reject(failure(request.status));
      };
      request.onerror = () => reject(failure(0));
      request.send();
    });

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Waits before each new try of a chunk that failed. After the last one the upload gives up.
  const RETRY_DELAYS = [1000, 3000, 5000, 10000, 20000];

  // Sends the file chunk by chunk. After a failure it asks File Storage for its offset and
  // carries on from there, so a dropped connection costs at most the chunk in flight.
  const send = async (file, url, onProgress, onState) => {
    let offset = 0;
    let failures = 0;
    while (offset < file.size) {
      const start = offset;
      try {
        offset = await patch(url, file.slice(start, start + CHUNK_BYTES), start, (sent) =>
          onProgress((start + sent) / file.size),
        );
        if (!(offset > start)) throw new Error('File Storage did not take the chunk');
        if (failures > 0) onState('Uploading');
        failures = 0;
      } catch (error) {
        failures++;
        if (!error.retryable || failures > RETRY_DELAYS.length) throw error;
        onState(`${error.message}. Trying again (${failures} of ${RETRY_DELAYS.length})`);
        await wait(RETRY_DELAYS[failures - 1]);
        offset = await storedOffset(url).catch(() => start);
      }
    }
  };

  const uploadAll = async (files) => {
    if (files.length === 0) return;
    submit.disabled = true;
    input.disabled = true;
    const retention = Number(form.retention.value);
    let uploaded = 0;

    for (const file of files) {
      const view = row(file.name);
      if (file.size > maxBytes) {
        view.state('Too large', true);
        continue;
      }
      try {
        view.state('Checking');
        const digest = await sha256(file);
        view.state('Preparing');
        const upload = await openSession(file, digest, retention);
        view.state('Uploading');
        await send(file, upload.url, view.bar, view.state);
        view.bar(1);
        view.state('Done');
        uploaded++;
      } catch (error) {
        view.state(error.message, true);
      }
    }

    if (uploaded === files.length) {
      window.location.reload();
    } else {
      submit.disabled = false;
      input.disabled = false;
      input.value = '';
    }
  };

  // The button stays disabled in the HTML until this script is running.
  submit.disabled = false;

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (input.files.length === 0) {
      input.click();
      return;
    }
    uploadAll([...input.files]);
  });

  input.addEventListener('change', () => {
    const count = input.files.length;
    dropzone.querySelector('.dropzone-title').textContent =
      count === 0 ? 'Choose files or drop them here' : count === 1 ? input.files[0].name : `${count} files selected`;
  });

  dropzone.addEventListener('dragover', (event) => {
    event.preventDefault();
    dropzone.classList.add('active');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('active'));
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('active');
    uploadAll([...event.dataTransfer.files]);
  });
}

for (const button of document.querySelectorAll('button.copy')) {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.url);
      button.textContent = 'Copied';
    } catch {
      window.prompt('Copy this link', button.dataset.url);
      return;
    }
    setTimeout(() => (button.textContent = 'Copy link'), 1500);
  });
}

for (const deleteForm of document.querySelectorAll('form[data-confirm]')) {
  deleteForm.addEventListener('submit', (event) => {
    if (!window.confirm(deleteForm.dataset.confirm)) event.preventDefault();
  });
}
