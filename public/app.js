const $ = (id) => document.getElementById(id);

const state = {
  role: null,
  roomId: '',
  pc: null,
  localStream: null,
  recognition: null,
  candidateSince: 0,
  eventSince: 0,
  joined: false,
  signalingTimer: null,
  eventsTimer: null,
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

async function loadConfig() {
  try {
    const config = await api('/api/config');
    if (Array.isArray(config.iceServers) && config.iceServers.length > 0) {
      state.iceServers = config.iceServers;
    }
  } catch (error) {
    state.iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  }
}

async function api(path, options = {}) {
  const init = {
    method: options.method || 'GET',
    headers: { 'content-type': 'application/json' },
  };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const response = await fetch(path, init);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `request failed: ${response.status}`);
  return payload;
}

function setStatus(text) {
  $('remoteHint').textContent = text;
  $('callStatus').textContent = text;
}

function showError(text) {
  $('errorText').textContent = text;
  $('errorBanner').hidden = false;
}

function hideError() {
  $('errorBanner').hidden = true;
  $('errorText').textContent = '';
}

function setScreen(name) {
  $('lobby').hidden = name !== 'lobby';
  $('call').hidden = name !== 'call';
  document.body.dataset.screen = name;
}

function setJoinEnabled(enabled) {
  $('joinDeaf').disabled = !enabled;
  $('joinHearing').disabled = !enabled;
  $('room').disabled = !enabled;
  $('copyRoomLinkLobby').disabled = !enabled;
}

function appendMessage(text, from, type) {
  const messages = $('messages');
  const empty = messages.querySelector('.empty');
  if (empty) empty.remove();
  const row = document.createElement('p');
  row.className = `message ${type}`;
  const who = from === state.role ? 'you' : from;
  row.textContent = `${who}: ${text}`;
  messages.appendChild(row);
  messages.scrollTop = messages.scrollHeight;
}

function appendCaption(text) {
  const box = $('captions');
  const empty = box.querySelector('.empty');
  if (empty) empty.remove();
  const row = document.createElement('p');
  row.textContent = text;
  box.replaceChildren(row);
}

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

async function postEvent(type, text) {
  await api(`/api/rooms/${encodeURIComponent(state.roomId)}/events`, {
    method: 'POST',
    body: { type, text, from: state.role },
  });
}

function startRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    $('captions').innerHTML = '<p class="empty">Speech recognition unavailable in this browser. Use Chrome or Edge.</p>';
    setStatus('Speech recognition unavailable. Text relay still works.');
    return;
  }
  state.recognition = new Recognition();
  state.recognition.continuous = true;
  state.recognition.interimResults = true;
  state.recognition.lang = 'en-US';
  state.recognition.onresult = (event) => {
    let finalText = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
    }
    const text = finalText.trim();
    if (text) postEvent('caption', text).catch((error) => setStatus(error.message));
  };
  state.recognition.onerror = (event) => setStatus(`Speech recognition: ${event.error}`);
  state.recognition.start();
}

async function createPeer() {
  state.pc = new RTCPeerConnection({ iceServers: state.iceServers });

  state.localStream.getTracks().forEach((track) => {
    state.pc.addTrack(track, state.localStream);
  });

  state.pc.onicecandidate = (event) => {
    if (!event.candidate) return;
    const candidate = event.candidate.toJSON ? event.candidate.toJSON() : event.candidate;
    api(`/api/rooms/${encodeURIComponent(state.roomId)}/candidates`, {
      method: 'POST',
      body: { candidate, from: state.role },
    }).catch((error) => setStatus(error.message));
  };

  state.pc.ontrack = (event) => {
    $('remoteVideo').srcObject = event.streams[0];
    $('remoteRole').textContent = state.role === 'deaf' ? 'hearing speaker' : 'deaf signer';
    setStatus('Connected.');
  };

  state.pc.onconnectionstatechange = () => {
    const connection = state.pc.connectionState;
    $('connectionState').textContent = connection;
    $('connectionState').className = `connection ${connection}`;
    if (connection === 'failed') {
      leaveCall();
      showError('The peer connection failed. Try a new room code or check your network.');
    }
    if (connection === 'disconnected') setStatus('Peer disconnected. Trying to recover…');
    if (connection === 'connected') setStatus('Connected.');
  };
}

async function join(role) {
  if (state.joined) return;
  hideError();
  state.role = role;
  state.roomId = $('room').value.trim() || 'demo';
  $('room').value = state.roomId;
  $('roomLabel').textContent = state.roomId;
  localStorage.setItem('openhands-access-room', state.roomId);
  localStorage.setItem('openhands-access-role', role);
  setJoinEnabled(false);
  $('localRole').textContent = role === 'deaf' ? 'deaf signer' : 'hearing speaker';
  $('localHint').textContent = 'camera live';
  setStatus('Requesting camera…');

  try {
    if (!navigator.mediaDevices) {
      throw new Error('Camera access requires HTTPS or localhost.');
    }
    await loadConfig();
    state.localStream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: role === 'hearing',
    });
    $('localVideo').srcObject = state.localStream;
    document.body.dataset.role = role;
    setScreen('call');
    await createPeer();

    if (role === 'deaf') {
      const offer = await state.pc.createOffer();
      await state.pc.setLocalDescription(offer);
      await api(`/api/rooms/${encodeURIComponent(state.roomId)}/offer`, {
        method: 'POST',
        body: { sdp: state.pc.localDescription.sdp },
      });
      setStatus('Invite sent. Waiting for the hearing speaker…');
    } else {
      setStatus('Waiting for the deaf signer…');
      startRecognition();
    }

    state.joined = true;
    pollSignaling();
    pollEvents();
  } catch (error) {
    document.body.dataset.role = 'none';
    setScreen('lobby');
    setJoinEnabled(true);
    showError(error.message);
    setStatus('Join failed.');
  }
}

async function pollSignaling() {
  if (!state.joined) return;
  try {
    if (state.role === 'deaf' && !state.pc.currentRemoteDescription) {
      const answer = await api(`/api/rooms/${encodeURIComponent(state.roomId)}/answer`);
      if (answer.sdp) {
        await state.pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
        setStatus('Answer received. Connecting…');
      }
    }

    if (state.role === 'hearing' && !state.pc.currentLocalDescription) {
      const offer = await api(`/api/rooms/${encodeURIComponent(state.roomId)}/offer`);
      if (offer.sdp) {
        await state.pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
        const answer = await state.pc.createAnswer();
        await state.pc.setLocalDescription(answer);
        await api(`/api/rooms/${encodeURIComponent(state.roomId)}/answer`, {
          method: 'POST',
          body: { sdp: state.pc.localDescription.sdp },
        });
        setStatus('Answer sent. Connecting…');
      }
    }

    const data = await api(
      `/api/rooms/${encodeURIComponent(state.roomId)}/candidates?since=${state.candidateSince}`,
    );
    for (const item of data.candidates) {
      state.candidateSince = Math.max(state.candidateSince, item.id);
      if (item.from === state.role || !item.candidate) continue;
      await state.pc.addIceCandidate(item.candidate);
    }
  } catch (error) {
    setStatus(error.message);
  }
  if (state.joined) state.signalingTimer = setTimeout(pollSignaling, 600);
}

async function pollEvents() {
  if (!state.joined) return;
  try {
    const data = await api(
      `/api/rooms/${encodeURIComponent(state.roomId)}/events?since=${state.eventSince}`,
    );
    for (const item of data.events) {
      state.eventSince = Math.max(state.eventSince, item.seq);
      if (item.type === 'caption') {
        appendCaption(item.text);
        document.dispatchEvent(
          new CustomEvent('openhands-caption', { detail: { text: item.text, from: item.from } }),
        );
      } else if (item.type === 'message') {
        appendMessage(item.text, item.from, 'message');
        if (state.role === 'hearing' && item.from === 'deaf') speak(item.text);
      } else if (item.type === 'status') {
        setStatus(item.text);
      }
    }
  } catch (error) {
    setStatus(error.message);
  }
  if (state.joined) state.eventsTimer = setTimeout(pollEvents, 500);
}

async function sendMessage() {
  const input = $('messageInput');
  const text = input.value.trim();
  if (!text || !state.joined) return;
  input.value = '';
  appendMessage(text, state.role, 'message');
  await postEvent('message', text);
}

async function copyLink() {
  const url = new URL(window.location.href);
  url.searchParams.set('room', $('room').value.trim() || 'demo');
  try {
    await navigator.clipboard.writeText(url.toString());
    setStatus('Room link copied.');
  } catch (error) {
    setStatus(`Copy failed: ${error.message}`);
  }
}

function leaveCall() {
  clearTimeout(state.signalingTimer);
  clearTimeout(state.eventsTimer);
  state.signalingTimer = null;
  state.eventsTimer = null;
  if (state.recognition) {
    state.recognition.stop();
    state.recognition = null;
  }
  if (state.localStream) {
    state.localStream.getTracks().forEach((track) => track.stop());
    state.localStream = null;
  }
  if (state.pc) {
    state.pc.close();
    state.pc = null;
  }
  state.joined = false;
  state.role = null;
  state.candidateSince = 0;
  state.eventSince = 0;
  $('localVideo').srcObject = null;
  $('remoteVideo').srcObject = null;
  $('connectionState').textContent = 'new';
  $('connectionState').className = 'connection';
  document.body.dataset.role = 'none';
  setScreen('lobby');
  setJoinEnabled(true);
  setStatus('Call ended.');
}

async function checkHealth() {
  try {
    const data = await api('/api/health');
    $('health').textContent = `${data.service} · ok`;
  } catch (error) {
    $('health').textContent = 'offline';
  }
}

window.OpenHandsAccess = { postEvent, appendMessage, setStatus, state };

$('joinDeaf').addEventListener('click', () => join('deaf'));
$('joinHearing').addEventListener('click', () => join('hearing'));
$('leaveCall').addEventListener('click', leaveCall);
$('retryJoin').addEventListener('click', () => {
  hideError();
  setScreen('lobby');
});
$('copyRoomLink').addEventListener('click', copyLink);
$('copyRoomLinkLobby').addEventListener('click', copyLink);
$('sendMessage').addEventListener('click', () => sendMessage().catch((e) => setStatus(e.message)));
$('messageInput').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') sendMessage().catch((e) => setStatus(e.message));
});

const queryRoom = new URLSearchParams(window.location.search).get('room');
$('room').value = queryRoom || localStorage.getItem('openhands-access-room') || 'demo';

checkHealth();
