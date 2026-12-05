// The big screen: redraws the bars on every tally, and lets the presenter close the poll.

const root = document.getElementById('screen');
const code = root.dataset.code;
const bars = document.getElementById('bars');
const totals = document.getElementById('totals');
const closeButton = document.getElementById('close');

let labels = [];
let socket = null;

function showTotals(total, connected) {
  totals.textContent = `${total} ${total === 1 ? 'vote' : 'votes'} · ${connected} ${connected === 1 ? 'person' : 'people'} connected`;
}

closeButton?.addEventListener('click', () => {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  if (!confirm('Close the poll? Voting stops and the results are saved.')) return;
  closeButton.disabled = true;
  closeButton.textContent = 'Closing…';
  socket.send(JSON.stringify({ type: 'close' }));
});

window.livePoll(
  code,
  { type: 'hello', role: 'screen', token: root.dataset.token || undefined },
  {
    status: (text) => {
      totals.textContent = text;
    },
    message(message, current) {
      socket = current;
      if (message.type === 'state') {
        labels = message.options;
        window.renderBars(bars, labels, message.counts);
        showTotals(message.total, message.connected);
        if (closeButton) closeButton.hidden = !message.presenter || message.closed;
      } else if (message.type === 'tally') {
        window.renderBars(bars, labels, message.counts);
        showTotals(message.total, message.connected);
      } else if (message.type === 'closed') {
        window.renderBars(bars, labels, message.counts);
        root.classList.add('closed');
        totals.innerHTML = '';
        totals.append(`Final results · ${message.total} ${message.total === 1 ? 'vote' : 'votes'} · `);
        const link = document.createElement('a');
        link.href = `/p/${code}/results`;
        link.textContent = 'Open the results page';
        totals.append(link);
        closeButton?.remove();
      } else if (message.type === 'error') {
        totals.textContent = message.message;
        if (closeButton) {
          closeButton.disabled = false;
          closeButton.textContent = 'Close poll';
        }
      }
    },
  }
);
