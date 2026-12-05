// The voting page: one tap sends the vote over the poll's socket, then the live tally shows.

const root = document.getElementById('vote');
const code = root.dataset.code;
const buttons = [...document.querySelectorAll('.option')];
const results = document.getElementById('results');
const status = document.getElementById('status');

let labels = buttons.map((button) => button.textContent);
let myVote = null;
let socket = null;

function setStatus(text) {
  status.textContent = text;
}

function showResults(counts, final) {
  document.getElementById('options').hidden = true;
  results.hidden = false;
  const total = window.renderBars(results, labels, counts, { mine: myVote });
  if (final) setStatus(`Voting is closed. ${total} ${total === 1 ? 'vote' : 'votes'} in total.`);
  else setStatus(myVote === null ? 'Voting is open.' : `Your vote for “${labels[myVote]}” is in. Results update live.`);
}

function enableVoting() {
  for (const button of buttons) button.disabled = false;
  setStatus('Tap an answer to vote. You can vote once.');
}

for (const button of buttons) {
  button.addEventListener('click', () => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return setStatus('Not connected yet. One moment…');
    for (const other of buttons) other.disabled = true;
    button.classList.add('chosen');
    setStatus('Sending your vote…');
    socket.send(JSON.stringify({ type: 'vote', option: Number(button.dataset.option) }));
  });
}

window.livePoll(
  code,
  { type: 'hello', role: 'voter', deviceId: root.dataset.device },
  {
    status: setStatus,
    disconnected() {
      for (const button of buttons) button.disabled = true;
    },
    message(message, current) {
      socket = current;
      if (message.type === 'state') {
        labels = message.options;
        myVote = message.yourVote;
        if (message.closed) showResults(message.counts, true);
        else if (myVote !== null) showResults(message.counts, false);
        else enableVoting();
      } else if (message.type === 'voted') {
        myVote = message.option;
        setStatus(`Your vote for “${labels[myVote]}” is in.`);
      } else if (message.type === 'tally') {
        if (myVote !== null) showResults(message.counts, false);
      } else if (message.type === 'closed') {
        showResults(message.counts, true);
      } else if (message.type === 'error') {
        setStatus(message.message);
        if (myVote === null) {
          for (const button of buttons) button.classList.remove('chosen');
          enableVoting();
        }
      }
    },
  }
);
