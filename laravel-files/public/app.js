// Uploads go from the browser straight to File Storage. For each file the app picks a key and
// returns a presigned PUT URL; the browser sends the bytes there and reloads the list when done.

const form = document.getElementById('upload');
const csrf = document.querySelector('meta[name="csrf-token"]').content;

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

  const prepare = async (file, retention) => {
    const response = await fetch(form.dataset.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-TOKEN': csrf },
      body: JSON.stringify({ name: file.name, size: file.size, type: file.type || null, retention }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const firstError = body.errors ? Object.values(body.errors)[0][0] : null;
      throw new Error(firstError || body.message || `The app answered ${response.status}`);
    }
    return body;
  };

  const send = (file, upload, onProgress) =>
    new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('PUT', upload.url);
      for (const [name, value] of Object.entries(upload.headers)) request.setRequestHeader(name, value);
      request.upload.onprogress = (event) => event.lengthComputable && onProgress(event.loaded / event.total);
      request.onload = () =>
        request.status >= 200 && request.status < 300
          ? resolve()
          : reject(new Error(`File Storage answered ${request.status}`));
      request.onerror = () => reject(new Error('The upload was interrupted'));
      request.send(file);
    });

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
        view.state('Preparing');
        const upload = await prepare(file, retention);
        view.state('Uploading');
        await send(file, upload, view.bar);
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
