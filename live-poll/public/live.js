// Shared by the voting page and the big screen: opens the poll's socket and reconnects.
//
// The socket address comes from /p/<code>/socket on every attempt. In a deployment that is a
// sticky URL on the deployment's own hostname, so a reconnect after a network drop, or after
// the four-hour socket limit, reaches the same copy and the same tally.

window.livePoll = function connect(code, hello, handlers) {
  let attempt = 0;
  let finished = false;

  async function open() {
    let socket;
    try {
      const response = await fetch(`/p/${code}/socket`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`socket URL: ${response.status}`);
      const { url } = await response.json();
      const target = new URL(url, location.href);
      if (target.protocol === 'https:') target.protocol = 'wss:';
      if (target.protocol === 'http:') target.protocol = 'ws:';
      socket = new WebSocket(target);
    } catch {
      return retry();
    }

    socket.addEventListener('open', () => {
      attempt = 0;
      socket.send(JSON.stringify(hello));
    });
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.type === 'closed') finished = true;
      handlers.message(message, socket);
    });
    socket.addEventListener('close', (event) => {
      if (event.code === 4004) {
        finished = true;
        handlers.status('This poll no longer exists.');
      }
      if (event.code === 4001) {
        finished = true;
        handlers.status('This page has expired. Reload it to vote.');
      }
      if (!finished) retry();
    });
  }

  function retry() {
    if (finished) return;
    handlers.status('Connection lost. Reconnecting…');
    handlers.disconnected?.();
    const delay = Math.min(1000 * 2 ** attempt++, 15000);
    setTimeout(open, delay);
  }

  open();
  return {
    stop() {
      finished = true;
    },
  };
};

/** Draws bar rows into a container. Rows are reused so the widths animate. */
window.renderBars = function renderBars(container, labels, counts, options = {}) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  const leader = Math.max(...counts);
  while (container.children.length < labels.length) {
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML =
      '<div class="bar-label"><span></span><span class="bar-figures"><b></b> · <i></i></span></div><div class="bar-track"><div class="bar-fill"></div></div>';
    container.append(row);
  }
  labels.forEach((label, index) => {
    const row = container.children[index];
    const count = counts[index] ?? 0;
    const percent = total === 0 ? 0 : Math.round((count / total) * 100);
    row.querySelector('.bar-label > span').textContent = label;
    row.querySelector('b').textContent = String(count);
    row.querySelector('i').textContent = `${percent}%`;
    row.querySelector('.bar-fill').style.width = `${percent}%`;
    row.classList.toggle('winner', total > 0 && count === leader);
    row.classList.toggle('mine', options.mine === index);
  });
  return total;
};
