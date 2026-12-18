// The Dadis UI delegates HTTP requests to api.js and audio controls to voice.js.

import { requestRoomToken } from "./api.js";
import { LiveKitEngine } from "./voice.js";

const engine = new LiveKitEngine();

const $ = (id) => document.getElementById(id);
const joinForm = $("join-form");
const callPanel = $("call-panel");
const statusEl = $("status");
const listEl = $("participants");
const micBtn = $("mic-btn");
const deafBtn = $("deaf-btn");

let micOn = true;
let deafened = false;

// Restore the last display name when the browser allows local storage.
try {
  $("name").value = localStorage.getItem("vc-name") ?? "";
} catch {}

joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("name").value.trim();
  const room = $("room").value.trim();
  try {
    localStorage.setItem("vc-name", name);
  } catch {}

  setStatus("Получаю токен…");
  try {
    // Request a room token from the Dadis API.
    const { token, url } = await requestRoomToken(room, name);

    // Connect directly to LiveKit with the room token.
    setStatus("Подключаюсь к LiveKit…");
    await engine.join(url, token);

    micOn = true;
    deafened = false;
    renderButtons();
    $("room-title").textContent = room;
    joinForm.hidden = true;
    callPanel.hidden = false;
    setStatus("");
  } catch (err) {
    console.error(err);
    setStatus(`Ошибка: ${err.message}`, true);
    await engine.leave();
  }
});

micBtn.addEventListener("click", async () => {
  micOn = !micOn;
  if (micOn && deafened) {
    deafened = false;
    engine.setDeafened(false);
  }
  await engine.setMicEnabled(micOn);
  renderButtons();
});

deafBtn.addEventListener("click", async () => {
  deafened = !deafened;
  engine.setDeafened(deafened);
  // Deafening also mutes the local microphone.
  if (deafened && micOn) {
    micOn = false;
    await engine.setMicEnabled(false);
  }
  renderButtons();
});

$("leave-btn").addEventListener("click", () => engine.leave());

engine.onDisconnected = () => {
  callPanel.hidden = true;
  joinForm.hidden = false;
  listEl.replaceChildren();
};

engine.onParticipantsChanged = (participants) => {
  listEl.replaceChildren(...participants.map(renderParticipant));
};

engine.onSpeakingChanged = (speakingIds) => {
  for (const li of listEl.children) {
    li.classList.toggle("speaking", speakingIds.has(li.dataset.id));
  }
};

function renderParticipant(p) {
  const li = document.createElement("li");
  li.dataset.id = p.id;

  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.textContent = p.name.slice(0, 1).toUpperCase();

  const name = document.createElement("span");
  name.className = "pname";
  name.textContent = p.isLocal ? `${p.name} (вы)` : p.name;

  const mic = document.createElement("span");
  mic.className = "mic";
  mic.textContent = p.micOn ? "" : "🔇";
  mic.title = p.micOn ? "" : "микрофон выключен";

  li.append(avatar, name, mic);

  // Only remote participants have a playback volume slider.
  if (!p.isLocal) {
    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.value = String(Math.round(engine.getUserVolume(p.id) * 100));
    slider.title = "Громкость";
    slider.addEventListener("input", () => engine.setUserVolume(p.id, slider.value / 100));
    li.append(slider);
  }
  return li;
}

function renderButtons() {
  micBtn.textContent = micOn ? "🎤 Микрофон вкл" : "🔇 Микрофон выкл";
  micBtn.classList.toggle("off", !micOn);
  deafBtn.textContent = deafened ? "🔕 Звук выкл" : "🎧 Звук вкл";
  deafBtn.classList.toggle("off", deafened);
}

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
}
