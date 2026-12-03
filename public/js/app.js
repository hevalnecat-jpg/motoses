import { MotoAudioEngine, HELMET_PROFILES } from './audio-engine.js';
import { MotoWebRTCManager } from './webrtc-manager.js';
import { WakeLockManager } from './wake-lock.js';

// ---------- DOM Elements ----------
const els = {
  lobbyView: document.getElementById('lobby-view'),
  cockpitView: document.getElementById('cockpit-view'),
  inviteBanner: document.getElementById('invite-banner'),
  inviteBannerTitle: document.getElementById('invite-banner-title'),
  inviteBannerSub: document.getElementById('invite-banner-sub'),

  joinForm: document.getElementById('join-form'),
  riderNameInput: document.getElementById('rider-name-input'),
  roomCodeInput: document.getElementById('room-code-input'),
  roomPinInput: document.getElementById('room-pin-input'),
  randomFreqBtn: document.getElementById('random-freq-btn'),
  lobbyProfileGrid: document.getElementById('lobby-profile-grid'),
  joinBtn: document.getElementById('join-btn'),
  joinBtnText: document.getElementById('join-btn-text'),
  openLabLobbyBtn: document.getElementById('open-lab-lobby-btn'),

  // Cockpit Top Bar
  connDot: document.getElementById('conn-dot'),
  cockpitFreq: document.getElementById('cockpit-freq'),
  connStatusText: document.getElementById('conn-status-text'),
  riderCountText: document.getElementById('rider-count-text'),
  pingText: document.getElementById('ping-text'),
  whatsappShareBtn: document.getElementById('whatsapp-share-btn'),
  wakelockBtn: document.getElementById('wakelock-btn'),
  settingsBtn: document.getElementById('settings-btn'),
  leaveBtn: document.getElementById('leave-btn'),

  // Active Speaker & Telemetry
  activeSpeakerName: document.getElementById('active-speaker-name'),
  voiceMeterBars: document.getElementById('voice-meter-bars'),
  metricVad: document.getElementById('metric-vad'),
  metricReduction: document.getElementById('metric-reduction'),
  metricGate: document.getElementById('metric-gate'),

  // Mode & Talk Pad
  modeTabs: document.getElementById('mode-tabs'),
  talkPad: document.getElementById('talk-pad'),
  talkPadTitle: document.getElementById('talk-pad-title'),
  talkPadSub: document.getElementById('talk-pad-sub'),

  // AI & Profile Controls
  toggleAiOut: document.getElementById('toggle-ai-out'),
  aiOutState: document.getElementById('ai-out-state'),
  toggleAiIn: document.getElementById('toggle-ai-in'),
  aiInState: document.getElementById('ai-in-state'),
  cockpitProfilePills: document.getElementById('cockpit-profile-pills'),
  openLabCockpitBtn: document.getElementById('open-lab-cockpit-btn'),
  ridersList: document.getElementById('riders-list'),

  // Lab Modal
  labModal: document.getElementById('lab-modal'),
  closeLabBtn: document.getElementById('close-lab-btn'),
  labInDb: document.getElementById('lab-in-db'),
  labVad: document.getElementById('lab-vad'),
  labRedDb: document.getElementById('lab-red-db'),
  labSimBtn: document.getElementById('lab-sim-btn'),
  labRecordBtn: document.getElementById('lab-record-btn'),
  labProgressWrap: document.getElementById('lab-progress-wrap'),
  labProgressFill: document.getElementById('lab-progress-fill'),
  labAbResults: document.getElementById('lab-ab-results'),
  labAudioRaw: document.getElementById('lab-audio-raw'),
  labAudioAi: document.getElementById('lab-audio-ai'),
  labMonitorTabs: document.getElementById('lab-monitor-tabs'),

  // Settings Modal
  settingsModal: document.getElementById('settings-modal'),
  closeSettingsBtn: document.getElementById('close-settings-btn'),
  micSelect: document.getElementById('mic-select'),
  vadSlider: document.getElementById('vad-slider'),
  vadValLabel: document.getElementById('vad-val-label'),
  masterVolSlider: document.getElementById('master-vol-slider'),
  masterVolLabel: document.getElementById('master-vol-label'),
  gateToggleBtn: document.getElementById('gate-toggle-btn'),
  beepToggleBtn: document.getElementById('beep-toggle-btn'),
  inviteUrlPreview: document.getElementById('invite-url-preview'),
  copyLinkBtn: document.getElementById('copy-link-btn'),

  toast: document.getElementById('toast')
};

// ---------- Application State ----------
const state = {
  inRoom: false,
  labOpen: false,
  labStandaloneMic: false,
  selfId: null,
  selfName: '',
  roomCode: '',
  requiresPin: false,
  isLeader: false,
  profile: 'standard',
  mode: 'vox', // 'vox' | 'ptt' | 'tap'
  muted: false,
  transmitting: false,
  pttPressed: false,
  tapActive: false,
  aiOutgoing: true,
  aiIncoming: true,
  gateEnabled: true,
  rogerBeep: true,
  wakeLockActive: false,
  peers: new Map() // peerId -> { id, name, isLeader, speaking, muted, localMuted, localVolume, localAi, connState, vad, level }
};

let toastTimer = null;
function showToast(message, duration = 2800) {
  els.toast.textContent = message;
  els.toast.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('visible'), duration);
}

function haptic(ms = 20) {
  if (navigator.vibrate) {
    try { navigator.vibrate(ms); } catch {}
  }
}

function generateRandomFrequency() {
  const major = 430 + Math.floor(Math.random() * 16);
  const steps = ['025', '100', '125', '250', '375', '500', '625', '750', '875'];
  const minor = steps[Math.floor(Math.random() * steps.length)];
  return `${major}.${minor}`;
}

function getInviteUrl(code = state.roomCode) {
  const clean = encodeURIComponent(code || els.roomCodeInput.value.trim().toUpperCase());
  const basePath = location.pathname.replace(/\/kanal\/[^/]+$/i, '/');
  return `${location.origin}${basePath}?kanal=${clean}`;
}

function initialsOf(name) {
  const words = (name || 'S').match(/[\p{L}\p{N}]+/gu) || ['S'];
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return words[0].slice(0, 2).toUpperCase();
}

// Build 14-bar audio visualizer
const BAR_COUNT = 14;
const meterBars = [];
for (let i = 0; i < BAR_COUNT; i++) {
  const bar = document.createElement('div');
  bar.className = 'meter-bar';
  els.voiceMeterBars.appendChild(bar);
  meterBars.push(bar);
}

function updateMeterBars(level01, colorMode = 'idle') {
  const clamped = Math.max(0, Math.min(1, level01));
  for (let i = 0; i < BAR_COUNT; i++) {
    const wave = Math.sin((i / (BAR_COUNT - 1)) * Math.PI);
    const jitter = 0.72 + 0.28 * Math.sin(Date.now() * 0.015 + i * 1.1);
    const h = Math.max(5, Math.round(5 + clamped * wave * jitter * 27));
    meterBars[i].style.height = `${h}px`;
    if (clamped > 0.04 && colorMode === 'self') {
      meterBars[i].style.backgroundColor = '#ff6b1a';
    } else if (clamped > 0.04 && colorMode === 'remote') {
      meterBars[i].style.backgroundColor = '#10b981';
    } else {
      meterBars[i].style.backgroundColor = '#2b3443';
    }
  }
}

// ---------- Core Engines ----------
const wakeLock = new WakeLockManager(({ active }) => {
  state.wakeLockActive = active;
  els.wakelockBtn.classList.toggle('wakelock-on', active);
  els.wakelockBtn.title = active ? 'Ekran Açık Tutuluyor' : 'Ekranı Açık Tut';
});

const audioEngine = new MotoAudioEngine({
  onWasmReady(sampleRate) {
    console.log(`[MotoSes] RNNoise v0.2 WASM active @ ${sampleRate} Hz`);
  },

  onOutgoingTelemetry(t) {
    const vadPct = Math.round(Math.max(0, Math.min(1, t.vadSmooth)) * 100);
    const redDb = Math.round(t.reductionDb || 0);
    const inDb = Math.max(-60, Math.round(t.inputDb));

    if (state.inRoom) {
      els.metricVad.textContent = `%${vadPct}`;
      els.metricReduction.textContent = `-${redDb} dB`;
      els.metricGate.textContent = t.transmitting ? 'AÇIK' : 'KAPALI';
      els.metricGate.className = 'telemetry-val ' + (t.transmitting ? 'amber' : '');

      if (t.transmitting) {
        const norm = Math.max(0, Math.min(1, (t.outputDb + 50) / 40));
        updateMeterBars(norm, 'self');
      } else {
        // Show remote speaker level if someone else is speaking
        let maxRemote = 0;
        for (const p of state.peers.values()) {
          if (p.speaking && p.level > maxRemote) maxRemote = p.level;
        }
        updateMeterBars(maxRemote, maxRemote > 0.03 ? 'remote' : 'idle');
      }
    }

    if (state.labOpen) {
      els.labInDb.textContent = `${inDb} dB`;
      els.labVad.textContent = `%${vadPct}`;
      els.labRedDb.textContent = `-${redDb} dB`;
    }
  },

  onTxStateChange(transmitting) {
    state.transmitting = transmitting;
    updateTalkPadUI();
    updateActiveSpeakerUI();
    renderRidersList();
    if (state.inRoom) {
      webrtc.sendPeerState({
        speaking: transmitting,
        muted: state.muted,
        profile: state.profile,
        aiOutgoing: state.aiOutgoing
      });
    }
  },

  onTapAutoClosed() {
    state.tapActive = false;
    updateTalkPadUI();
  },

  onPeerTelemetry(peerId, t) {
    const peer = state.peers.get(peerId);
    if (!peer) return;
    const norm = Math.max(0, Math.min(1, (t.outputDb + 50) / 42));
    peer.level = norm;
    peer.vad = t.vadSmooth;
    const localSpeaking = t.gateGain > 0.25 && norm > 0.06;
    if (localSpeaking !== peer.localSpeaking) {
      peer.localSpeaking = localSpeaking;
      updateActiveSpeakerUI();
      const card = els.ridersList.querySelector(`[data-peer-id="${peerId}"]`);
      if (card) card.classList.toggle('speaking', peer.speaking || peer.localSpeaking);
    }
  }
});

const webrtc = new MotoWebRTCManager({
  onConnectionStatus(connState, label) {
    els.connStatusText.textContent = label;
    els.connDot.className = 'conn-dot';
    if (connState === 'reconnecting' || connState === 'connecting') {
      els.connDot.classList.add('reconnecting');
    } else if (connState === 'disconnected') {
      els.connDot.classList.add('disconnected');
    }
  },

  onLatency(ms) {
    els.pingText.textContent = `· ${ms} ms`;
    els.pingText.classList.remove('hidden');
  },

  onError(_code, message) {
    showToast(message || 'Bağlantı hatası oluştu', 4000);
    exitCockpit(false);
  },

  onRoomJoined(msg) {
    state.selfId = msg.selfId;
    state.roomCode = msg.roomCode;
    state.requiresPin = msg.requiresPin;
    state.isLeader = msg.isLeader;
    state.peers.clear();

    for (const p of msg.peers || []) {
      state.peers.set(p.id, {
        ...p,
        localMuted: false,
        localVolume: 1.0,
        localAi: state.aiIncoming,
        localSpeaking: false,
        connState: 'connecting',
        level: 0
      });
    }

    els.cockpitFreq.textContent = state.roomCode;
    els.inviteUrlPreview.textContent = getInviteUrl(state.roomCode);
    updateRiderCount();
    renderRidersList();
    updateActiveSpeakerUI();
    audioEngine.playBeep('join');

    // Update URL cleanly without reloading (subpath-safe for GitHub Pages)
    try {
      const basePath = location.pathname.replace(/\/kanal\/[^/]+$/i, '/');
      history.replaceState(null, '', `${basePath}?kanal=${encodeURIComponent(state.roomCode)}`);
    } catch {}
  },

  onLeaderSync(leaderId) {
    state.isLeader = leaderId === state.selfId;
    for (const peer of state.peers.values()) {
      peer.isLeader = peer.id === leaderId;
    }
    renderRidersList();
  },

  onPeerJoined(peer) {
    state.peers.set(peer.id, {
      ...peer,
      localMuted: false,
      localVolume: 1.0,
      localAi: state.aiIncoming,
      localSpeaking: false,
      connState: 'connecting',
      level: 0
    });
    updateRiderCount();
    renderRidersList();
    audioEngine.playBeep('join');
    showToast(`${peer.name} kanala katıldı`);
  },

  onPeerLeft(peerId, newLeaderId) {
    const leaving = state.peers.get(peerId);
    audioEngine.detachRemotePeer(peerId);
    state.peers.delete(peerId);

    if (newLeaderId) {
      if (newLeaderId === state.selfId) {
        state.isLeader = true;
        showToast('Sürüş liderliği sana geçti');
      } else {
        const nl = state.peers.get(newLeaderId);
        if (nl) nl.isLeader = true;
      }
    }

    if (leaving) {
      audioEngine.playBeep('leave');
      showToast(`${leaving.name} kanaldan ayrıldı`);
    }
    updateRiderCount();
    renderRidersList();
    updateActiveSpeakerUI();
  },

  onPeerState(msg) {
    const peer = state.peers.get(msg.peerId);
    if (!peer) return;
    peer.speaking = Boolean(msg.speaking);
    peer.muted = Boolean(msg.muted);
    if (msg.profile) peer.profile = msg.profile;
    if (typeof msg.aiOutgoing === 'boolean') peer.aiOutgoing = msg.aiOutgoing;
    updateActiveSpeakerUI();
    renderRidersList();
  },

  async onRemoteStream(peerId, stream) {
    try {
      await audioEngine.attachRemotePeer(peerId, stream);
      const peer = state.peers.get(peerId);
      if (peer) {
        audioEngine.setPeerAiEnabled(peerId, peer.localAi);
        audioEngine.setPeerVolume(peerId, peer.localVolume);
        audioEngine.setPeerMuted(peerId, peer.localMuted);
      }
    } catch (err) {
      console.error('[MotoSes] Failed to attach remote peer audio:', err);
    }
  },

  onPeerConnectionState(peerId, connState) {
    const peer = state.peers.get(peerId);
    if (!peer) return;
    peer.connState = connState;
    renderRidersList();
  },

  onForceMute(byLeader) {
    state.muted = true;
    state.tapActive = false;
    state.pttPressed = false;
    audioEngine.setMuted(true);
    updateTalkPadUI();
    webrtc.sendPeerState({ speaking: false, muted: true });
    showToast(`${byLeader} mikrofonunu susturdu`, 3500);
  },

  onKicked(message) {
    showToast(message || 'Kanaldan çıkarıldınız.', 4000);
    exitCockpit(false);
  }
});

// ---------- UI Rendering ----------

function updateRiderCount() {
  const total = state.peers.size + 1;
  els.riderCountText.textContent = `${total} sürücü`;
}

function updateActiveSpeakerUI() {
  const talkingNames = [];
  if (state.transmitting && !state.muted) {
    talkingNames.push(`${state.selfName} (Sen)`);
  }
  for (const peer of state.peers.values()) {
    if (!peer.localMuted && (peer.speaking || peer.localSpeaking)) {
      talkingNames.push(peer.name);
    }
  }

  els.activeSpeakerName.classList.remove('active-self', 'active-remote');
  if (talkingNames.length === 0) {
    els.activeSpeakerName.textContent = state.muted ? 'Mikrofonun Kapalı · Dinliyor' : 'Kanal Sessiz · Dinliyor';
  } else if (state.transmitting && !state.muted && talkingNames.length === 1) {
    els.activeSpeakerName.textContent = talkingNames[0];
    els.activeSpeakerName.classList.add('active-self');
  } else {
    els.activeSpeakerName.textContent = talkingNames.join(' · ');
    els.activeSpeakerName.classList.add('active-remote');
  }
}

function updateTalkPadUI() {
  els.talkPad.classList.remove('transmitting', 'muted');

  if (state.muted) {
    els.talkPad.classList.add('muted');
    els.talkPadTitle.textContent = 'MİKROFON KAPALI';
    els.talkPadSub.textContent = 'Mikrofonu tekrar açmak için dokun';
    return;
  }

  if (state.mode === 'ptt') {
    if (state.pttPressed || state.transmitting) {
      els.talkPad.classList.add('transmitting');
      els.talkPadTitle.textContent = 'KONUŞULUYOR · NET SES';
      els.talkPadSub.textContent = 'Bırakınca yayın kapanır (AI filtre aktif)';
    } else {
      els.talkPadTitle.textContent = 'BASILI TUT VE KONUŞ';
      els.talkPadSub.textContent = 'Eldivenle basılı tut · Rüzgâr otomatik filtrelenir';
    }
  } else if (state.mode === 'tap') {
    if (state.tapActive) {
      els.talkPad.classList.add('transmitting');
      els.talkPadTitle.textContent = 'YAYIN AÇIK · KONUŞ';
      els.talkPadSub.textContent = 'Susunca otomatik kapanır veya kapatmak için dokun';
    } else {
      els.talkPadTitle.textContent = 'KONUŞMAK İÇİN DOKUN';
      els.talkPadSub.textContent = 'Bir kez bas konuş, susunca kendiliğinden kapanır';
    }
  } else {
    // VOX (Otomatik)
    if (state.transmitting) {
      els.talkPad.classList.add('transmitting');
      els.talkPadTitle.textContent = 'YAYINDA · NET SES GİDİYOR';
      els.talkPadSub.textContent = 'İnsan sesi algılandı · Susturmak için dokun';
    } else {
      els.talkPadTitle.textContent = 'DİNLİYOR · RÜZGÂR SESSİZ';
      els.talkPadSub.textContent = 'Konuştuğunda otomatik iletir · Susturmak için dokun';
    }
  }
}

function syncProfileButtons(profileId) {
  state.profile = profileId;
  for (const btn of els.lobbyProfileGrid.querySelectorAll('.profile-option')) {
    btn.classList.toggle('active', btn.dataset.profile === profileId);
  }
  for (const btn of els.cockpitProfilePills.querySelectorAll('.mini-pill')) {
    btn.classList.toggle('active', btn.dataset.profile === profileId);
  }
  const prof = HELMET_PROFILES[profileId] || HELMET_PROFILES.standard;
  const pct = Math.round(prof.vadThreshold * 100);
  els.vadSlider.value = String(pct);
  els.vadValLabel.textContent = `%${pct}`;
  audioEngine.setProfile(profileId);
  localStorage.setItem('motoses_profile', profileId);
  if (state.inRoom) {
    webrtc.sendPeerState({ profile: profileId });
  }
}

function renderRidersList() {
  els.ridersList.innerHTML = '';

  // 1. Self Rider Card
  const selfCard = document.createElement('div');
  selfCard.className = `rider-card self ${state.transmitting && !state.muted ? 'speaking' : ''}`;
  const profLabel = (HELMET_PROFILES[state.profile] || HELMET_PROFILES.standard).shortLabel;
  selfCard.innerHTML = `
    <div class="rider-top">
      <div class="rider-identity">
        <div class="rider-avatar">${initialsOf(state.selfName)}</div>
        <div>
          <div class="rider-name-line">
            <span>${escapeHtml(state.selfName)}</span>
            <span class="badge-self">Sen</span>
            ${state.isLeader ? '<span class="badge-leader">Lider</span>' : ''}
          </div>
          <div class="rider-status">${state.muted ? 'Mikrofon kapalı' : (state.transmitting ? 'Konuşuyor · Net ses iletiliyor' : `Hazır · ${profLabel}`)}</div>
        </div>
      </div>
      <div class="rider-actions">
        <button type="button" class="rider-chip-btn ${state.muted ? 'muted-on' : 'ai-on'}" data-action="self-mute">
          ${state.muted ? 'Kapalı' : 'Mikrofon Açık'}
        </button>
      </div>
    </div>
  `;
  selfCard.querySelector('[data-action="self-mute"]').addEventListener('click', () => toggleSelfMute());
  els.ridersList.appendChild(selfCard);

  // 2. Remote Riders
  if (state.peers.size === 0) {
    const tip = document.createElement('div');
    tip.className = 'empty-riders-tip';
    tip.innerHTML = `
      Grupta henüz başka sürücü yok.<br />
      Yukarıdaki <strong>WhatsApp</strong> butonuna basıp davet linkini grubunuza gönderin; herkes tek tıkla bağlansın.
    `;
    els.ridersList.appendChild(tip);
    return;
  }

  for (const peer of state.peers.values()) {
    const card = document.createElement('div');
    const isSpeaking = !peer.localMuted && (peer.speaking || peer.localSpeaking);
    card.className = `rider-card ${isSpeaking ? 'speaking' : ''}`;
    card.dataset.peerId = peer.id;

    let statusText = 'Bağlanıyor...';
    if (peer.connState === 'connected' || peer.connState === 'completed') {
      if (peer.muted) statusText = 'Mikrofonu kapalı';
      else if (isSpeaking) statusText = peer.localAi ? 'Konuşuyor · AI ile temizleniyor' : 'Konuşuyor';
      else statusText = peer.localAi ? 'Bağlı · Gelen AI temizleme aktif' : 'Bağlı';
    } else if (peer.connState === 'failed' || peer.connState === 'disconnected') {
      statusText = 'Sinyal zayıf · Yeniden bağlanıyor...';
    }

    const volPct = Math.round((peer.localVolume ?? 1.0) * 100);

    card.innerHTML = `
      <div class="rider-top">
        <div class="rider-identity">
          <div class="rider-avatar">${initialsOf(peer.name)}</div>
          <div style="min-width:0">
            <div class="rider-name-line">
              <span>${escapeHtml(peer.name)}</span>
              ${peer.isLeader ? '<span class="badge-leader">Lider</span>' : ''}
            </div>
            <div class="rider-status">${statusText}</div>
          </div>
        </div>
      </div>
      <div class="rider-actions">
        <button type="button" class="rider-chip-btn ${peer.localAi ? 'ai-on' : ''}" data-action="peer-ai" title="Bu kişinin sesini senin telefonunda AI ile temizle">
          AI ${peer.localAi ? 'Açık' : 'Kapalı'}
        </button>
        <button type="button" class="rider-chip-btn ${peer.localMuted ? 'muted-on' : ''}" data-action="peer-mute">
          ${peer.localMuted ? 'Susturuldu' : 'Sustur'}
        </button>
        ${state.isLeader ? '<button type="button" class="rider-chip-btn" data-action="leader-mute" title="Lider: Bu kişinin mikrofonunu kapat">Mik. Kapat</button>' : ''}
      </div>
      <div class="rider-vol-row">
        <span class="vol-label">Ses</span>
        <input type="range" min="0" max="200" value="${volPct}" class="range-slider" data-action="peer-vol" aria-label="${escapeHtml(peer.name)} ses seviyesi" />
        <span class="vol-label" data-role="vol-pct">${volPct}%</span>
      </div>
    `;

    card.querySelector('[data-action="peer-ai"]').addEventListener('click', () => {
      peer.localAi = !peer.localAi;
      audioEngine.setPeerAiEnabled(peer.id, peer.localAi);
      renderRidersList();
      showToast(peer.localAi ? `${peer.name} için AI ses temizleme açıldı` : `${peer.name} için AI temizleme kapatıldı`);
    });

    card.querySelector('[data-action="peer-mute"]').addEventListener('click', () => {
      peer.localMuted = !peer.localMuted;
      audioEngine.setPeerMuted(peer.id, peer.localMuted);
      renderRidersList();
    });

    const leaderMuteBtn = card.querySelector('[data-action="leader-mute"]');
    if (leaderMuteBtn) {
      leaderMuteBtn.addEventListener('click', () => {
        webrtc.leaderMutePeer(peer.id);
        showToast(`${peer.name} susturuldu`);
      });
    }

    const slider = card.querySelector('[data-action="peer-vol"]');
    const pctLabel = card.querySelector('[data-role="vol-pct"]');
    slider.addEventListener('input', () => {
      const val = Number(slider.value);
      peer.localVolume = val / 100;
      pctLabel.textContent = `${val}%`;
      audioEngine.setPeerVolume(peer.id, peer.localVolume);
    });

    els.ridersList.appendChild(card);
  }
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

// ---------- Actions & Handlers ----------

function toggleSelfMute() {
  state.muted = !state.muted;
  if (state.muted) {
    state.tapActive = false;
    state.pttPressed = false;
    audioEngine.setTapActive(false);
  }
  audioEngine.setMuted(state.muted);
  haptic(20);
  updateTalkPadUI();
  updateActiveSpeakerUI();
  renderRidersList();
  if (state.inRoom) {
    webrtc.sendPeerState({ muted: state.muted, speaking: false });
  }
}

function setSpeakingMode(mode) {
  state.mode = mode;
  state.pttPressed = false;
  state.tapActive = false;
  audioEngine.setMode(mode);
  audioEngine.setPttPressed(false);
  audioEngine.setTapActive(false);

  for (const tab of els.modeTabs.querySelectorAll('.mode-tab')) {
    const isAct = tab.dataset.mode === mode;
    tab.classList.toggle('active', isAct);
    tab.setAttribute('aria-selected', String(isAct));
  }
  updateTalkPadUI();
  haptic(15);
}

async function enterCockpit({ name, roomCode, pin }) {
  els.joinBtn.disabled = true;
  els.joinBtnText.textContent = 'AI Motoru Başlatılıyor...';

  try {
    state.selfName = name;
    state.roomCode = roomCode;
    localStorage.setItem('motoses_name', name);
    localStorage.setItem('motoses_room', roomCode);

    // Start microphone + RNNoise v0.2 outgoing pipeline
    const processedStream = await audioEngine.startMicrophone();
    audioEngine.setProfile(state.profile);
    audioEngine.setAiOutgoing(state.aiOutgoing);
    audioEngine.setGateEnabled(state.gateEnabled);
    audioEngine.setMode(state.mode);
    audioEngine.setMuted(false);
    state.muted = false;
    state.labStandaloneMic = false;

    await refreshMicrophoneList();

    // Switch UI to cockpit immediately
    state.inRoom = true;
    els.lobbyView.classList.add('hidden');
    els.cockpitView.classList.remove('hidden');
    els.cockpitFreq.textContent = roomCode;
    els.inviteUrlPreview.textContent = getInviteUrl(roomCode);
    updateTalkPadUI();
    renderRidersList();

    // Acquire Screen Wake Lock for handlebar riding
    wakeLock.acquire();

    // Connect signaling + mesh WebRTC
    await webrtc.connectAndJoin({
      roomCode,
      name,
      pin,
      profile: state.profile,
      aiOutgoing: state.aiOutgoing,
      muted: state.muted,
      localStream: processedStream
    });
  } catch (err) {
    console.error('[MotoSes] Join error:', err);
    const msg = err && err.name === 'NotAllowedError'
      ? 'Mikrofon izni reddedildi. Tarayıcı ayarlarından mikrofona izin verin.'
      : (err && err.message) || 'Mikrofon başlatılamadı.';
    showToast(msg, 4500);
    exitCockpit(false);
  } finally {
    els.joinBtn.disabled = false;
    els.joinBtnText.textContent = 'Kanala Bağlan';
  }
}

function exitCockpit(showNotice = true) {
  state.inRoom = false;
  state.transmitting = false;
  state.pttPressed = false;
  state.tapActive = false;
  state.peers.clear();

  webrtc.leave();
  audioEngine.stopAll();
  wakeLock.release();

  els.cockpitView.classList.add('hidden');
  els.lobbyView.classList.remove('hidden');
  els.pingText.classList.add('hidden');
  updateMeterBars(0, 'idle');

  if (showNotice) showToast('Kanaldan ayrıldınız');
}

async function refreshMicrophoneList() {
  const inputs = await audioEngine.listAudioInputs();
  const prev = audioEngine.selectedDeviceId;
  els.micSelect.innerHTML = '<option value="">Varsayılan Mikrofon / İnterkom</option>';
  for (const dev of inputs) {
    const opt = document.createElement('option');
    opt.value = dev.deviceId;
    opt.textContent = dev.label;
    if (dev.deviceId === prev) opt.selected = true;
    els.micSelect.appendChild(opt);
  }
}

// ---------- WhatsApp Invite Share ----------
function shareToWhatsApp() {
  const url = getInviteUrl(state.roomCode);
  const text = `MotoSes Grup Telsizi\nFrekans: ${state.roomCode}${state.requiresPin ? ' (Şifreli)' : ''}\nKurulumsuz · Çift yönlü AI rüzgâr filtreli ses odası:\n${url}`;
  const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;

  // Also copy link to clipboard silently for desktop convenience
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).catch(() => {});
  }
  window.open(waUrl, '_blank', 'noopener');
  showToast('WhatsApp paylaşımı açıldı (link kopyalandı)');
}

// ---------- Audio Test Lab ----------
async function openAudioLab() {
  try {
    if (!state.inRoom && !audioEngine.rawMicStream) {
      showToast('AI ses motoru hazırlanıyor...', 1500);
      await audioEngine.startMicrophone();
      audioEngine.setProfile(state.profile);
      audioEngine.setAiOutgoing(true);
      audioEngine.setGateEnabled(true);
      audioEngine.setMode('vox');
      audioEngine.setMuted(false);
      state.labStandaloneMic = true;
      await refreshMicrophoneList();
    }
    state.labOpen = true;
    els.labModal.classList.remove('hidden');
  } catch (err) {
    const msg = err && err.name === 'NotAllowedError'
      ? 'Test için mikrofon izni gerekli.'
      : (err && err.message) || 'Mikrofon açılamadı.';
    showToast(msg, 4000);
  }
}

function closeAudioLab() {
  state.labOpen = false;
  els.labModal.classList.add('hidden');
  audioEngine.setSimulatedRideNoise(false);
  audioEngine.setLiveMonitorMode('off');
  els.labSimBtn.textContent = 'KAPALI';
  els.labSimBtn.classList.remove('muted-on');
  syncMonitorTabs('off');

  if (state.labStandaloneMic && !state.inRoom) {
    audioEngine.stopAll();
    state.labStandaloneMic = false;
  }
}

function syncMonitorTabs(activeMode) {
  for (const btn of els.labMonitorTabs.querySelectorAll('.monitor-tab')) {
    btn.classList.remove('active', 'active-raw');
    if (btn.dataset.mon === activeMode) {
      btn.classList.add(activeMode === 'raw' ? 'active-raw' : 'active');
    }
  }
}

// ---------- Event Listeners ----------

els.randomFreqBtn.addEventListener('click', () => {
  els.roomCodeInput.value = generateRandomFrequency();
  els.inviteBanner.classList.add('hidden');
});

els.lobbyProfileGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.profile-option');
  if (btn && btn.dataset.profile) syncProfileButtons(btn.dataset.profile);
});

els.cockpitProfilePills.addEventListener('click', (e) => {
  const btn = e.target.closest('.mini-pill');
  if (btn && btn.dataset.profile) {
    syncProfileButtons(btn.dataset.profile);
    showToast(`Kask profili: ${HELMET_PROFILES[btn.dataset.profile].shortLabel}`);
  }
});

els.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = els.riderNameInput.value.trim();
  const code = els.roomCodeInput.value.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '');
  const pin = els.roomPinInput.value.trim();
  if (!name) return showToast('Lütfen sürücü adınızı yazın.');
  if (!code) return showToast('Lütfen bir frekans veya kanal kodu girin.');
  enterCockpit({ name, roomCode: code, pin });
});

// Mode Tabs
els.modeTabs.addEventListener('click', (e) => {
  const tab = e.target.closest('.mode-tab');
  if (tab && tab.dataset.mode) setSpeakingMode(tab.dataset.mode);
});

// Giant Glove-Friendly Talk Pad (Pointer + Touch + Keyboard)
els.talkPad.addEventListener('pointerdown', (e) => {
  if (state.mode !== 'ptt') return;
  e.preventDefault();
  if (state.muted) {
    state.muted = false;
    audioEngine.setMuted(false);
  }
  try { els.talkPad.setPointerCapture(e.pointerId); } catch {}
  state.pttPressed = true;
  audioEngine.setPttPressed(true);
  haptic(25);
  updateTalkPadUI();
});

const releasePtt = () => {
  if (state.mode !== 'ptt' || !state.pttPressed) return;
  state.pttPressed = false;
  audioEngine.setPttPressed(false);
  haptic(12);
  updateTalkPadUI();
};

els.talkPad.addEventListener('pointerup', releasePtt);
els.talkPad.addEventListener('pointercancel', releasePtt);

els.talkPad.addEventListener('click', () => {
  if (state.mode === 'ptt') return;
  if (state.mode === 'vox') {
    toggleSelfMute();
  } else if (state.mode === 'tap') {
    if (state.muted) {
      state.muted = false;
      audioEngine.setMuted(false);
    }
    state.tapActive = !state.tapActive;
    audioEngine.setTapActive(state.tapActive);
    haptic(20);
    updateTalkPadUI();
  }
});

// Spacebar PTT shortcut on desktop / bluetooth keyboards
window.addEventListener('keydown', (e) => {
  if (!state.inRoom || state.mode !== 'ptt' || e.code !== 'Space' || e.repeat) return;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  e.preventDefault();
  if (state.muted) { state.muted = false; audioEngine.setMuted(false); }
  state.pttPressed = true;
  audioEngine.setPttPressed(true);
  updateTalkPadUI();
});

window.addEventListener('keyup', (e) => {
  if (!state.inRoom || state.mode !== 'ptt' || e.code !== 'Space') return;
  e.preventDefault();
  releasePtt();
});

// Bi-directional AI Toggles
els.toggleAiOut.addEventListener('click', () => {
  state.aiOutgoing = !state.aiOutgoing;
  audioEngine.setAiOutgoing(state.aiOutgoing);
  els.toggleAiOut.classList.toggle('on', state.aiOutgoing);
  els.aiOutState.textContent = state.aiOutgoing ? 'RNNoise v0.2 Aktif' : 'Kapalı (Ham Ses)';
  if (state.inRoom) webrtc.sendPeerState({ aiOutgoing: state.aiOutgoing });
  showToast(state.aiOutgoing ? 'Giden AI rüzgâr filtresi açıldı' : 'Giden AI filtresi kapatıldı');
});

els.toggleAiIn.addEventListener('click', () => {
  state.aiIncoming = !state.aiIncoming;
  audioEngine.setGlobalIncomingAi(state.aiIncoming);
  for (const p of state.peers.values()) p.localAi = state.aiIncoming;
  els.toggleAiIn.classList.toggle('on', state.aiIncoming);
  els.aiInState.textContent = state.aiIncoming ? 'Karşı Ses Temiz' : 'Kapalı (Ham Gelen)';
  renderRidersList();
  showToast(state.aiIncoming ? 'Gelen ses AI temizleme açıldı' : 'Gelen ses AI temizleme kapatıldı');
});

// Top Bar Actions
els.whatsappShareBtn.addEventListener('click', shareToWhatsApp);

els.wakelockBtn.addEventListener('click', async () => {
  if (state.wakeLockActive) {
    await wakeLock.release();
    showToast('Ekran kilidi serbest bırakıldı');
  } else {
    const ok = await wakeLock.acquire();
    showToast(ok ? 'Sürüş boyunca ekran açık kalacak' : 'Bu tarayıcı ekran kilidini desteklemiyor');
  }
});

els.leaveBtn.addEventListener('click', () => exitCockpit(true));

// Settings Modal
els.settingsBtn.addEventListener('click', async () => {
  await refreshMicrophoneList();
  els.inviteUrlPreview.textContent = getInviteUrl(state.roomCode);
  els.settingsModal.classList.remove('hidden');
});

els.closeSettingsBtn.addEventListener('click', () => els.settingsModal.classList.add('hidden'));
els.settingsModal.addEventListener('click', (e) => {
  if (e.target === els.settingsModal) els.settingsModal.classList.add('hidden');
});

els.micSelect.addEventListener('change', async () => {
  try {
    const stream = await audioEngine.startMicrophone(els.micSelect.value);
    webrtc.setLocalStream(stream);
    showToast('Mikrofon / interkom kaynağı güncellendi');
  } catch {
    showToast('Seçilen mikrofon başlatılamadı');
  }
});

els.vadSlider.addEventListener('input', () => {
  const pct = Number(els.vadSlider.value);
  els.vadValLabel.textContent = `%${pct}`;
  audioEngine.setVadThreshold(pct / 100);
});

els.masterVolSlider.addEventListener('input', () => {
  const pct = Number(els.masterVolSlider.value);
  els.masterVolLabel.textContent = `${pct}%`;
  audioEngine.setMasterVolume(pct / 100);
});

els.gateToggleBtn.addEventListener('click', () => {
  state.gateEnabled = !state.gateEnabled;
  audioEngine.setGateEnabled(state.gateEnabled);
  els.gateToggleBtn.textContent = state.gateEnabled ? 'AÇIK' : 'KAPALI';
  els.gateToggleBtn.classList.toggle('ai-on', state.gateEnabled);
});

els.beepToggleBtn.addEventListener('click', () => {
  state.rogerBeep = !state.rogerBeep;
  audioEngine.rogerBeep = state.rogerBeep;
  els.beepToggleBtn.textContent = state.rogerBeep ? 'AÇIK' : 'KAPALI';
  els.beepToggleBtn.classList.toggle('ai-on', state.rogerBeep);
  localStorage.setItem('motoses_beep', state.rogerBeep ? '1' : '0');
});

els.copyLinkBtn.addEventListener('click', async () => {
  const url = getInviteUrl(state.roomCode);
  try {
    await navigator.clipboard.writeText(url);
    showToast('Davet linki kopyalandı');
  } catch {
    showToast(url, 4000);
  }
});

// Lab Modal Listeners
els.openLabLobbyBtn.addEventListener('click', openAudioLab);
els.openLabCockpitBtn.addEventListener('click', openAudioLab);
els.closeLabBtn.addEventListener('click', closeAudioLab);
els.labModal.addEventListener('click', (e) => {
  if (e.target === els.labModal) closeAudioLab();
});

els.labSimBtn.addEventListener('click', () => {
  const next = !audioEngine.simNoiseActive;
  audioEngine.setSimulatedRideNoise(next);
  els.labSimBtn.textContent = next ? 'AKTİF (90 km/h)' : 'KAPALI';
  els.labSimBtn.classList.toggle('muted-on', next);
  if (next) showToast('Rüzgâr & motor gürültüsü simülasyonu aktif — şimdi konuşup test et!');
});

els.labRecordBtn.addEventListener('click', async () => {
  if (audioEngine.labRecording) return;
  els.labRecordBtn.disabled = true;
  els.labProgressWrap.classList.remove('hidden');
  els.labAbResults.classList.add('hidden');
  els.labProgressFill.style.width = '0%';

  try {
    const { rawUrl, aiUrl } = await audioEngine.recordABComparison(5000, (pct, remSec) => {
      els.labProgressFill.style.width = `${pct}%`;
      els.labRecordBtn.textContent = `Konuşun... (${remSec.toFixed(1)} sn)`;
    });

    els.labAudioRaw.src = rawUrl;
    els.labAudioAi.src = aiUrl;
    els.labAbResults.classList.remove('hidden');
    showToast('Kayıt tamamlandı! Ham ses ile AI Net Sesi karşılaştır.');
  } catch (err) {
    showToast((err && err.message) || 'Kayıt yapılamadı.', 3500);
  } finally {
    els.labRecordBtn.disabled = false;
    els.labRecordBtn.textContent = '5 Sn Karşılaştırmalı Kayıt Başlat';
  }
});

els.labMonitorTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('.monitor-tab');
  if (!btn || !btn.dataset.mon) return;
  audioEngine.setLiveMonitorMode(btn.dataset.mon);
  syncMonitorTabs(btn.dataset.mon);
});

// ---------- Initial Boot & Invite Link Detection ----------

async function initApp() {
  // Restore saved preferences
  const savedName = localStorage.getItem('motoses_name') || '';
  const savedProfile = localStorage.getItem('motoses_profile') || 'standard';
  const savedBeep = localStorage.getItem('motoses_beep');

  if (savedName) els.riderNameInput.value = savedName;
  if (HELMET_PROFILES[savedProfile]) syncProfileButtons(savedProfile);
  if (savedBeep === '0') {
    state.rogerBeep = false;
    audioEngine.rogerBeep = false;
    els.beepToggleBtn.textContent = 'KAPALI';
    els.beepToggleBtn.classList.remove('ai-on');
  }

  // Detect invite room from URL (/kanal/438.250 or ?kanal=438.250)
  let inviteCode = '';
  const pathMatch = location.pathname.match(/^\/kanal\/([^/]+)/i);
  if (pathMatch) {
    inviteCode = decodeURIComponent(pathMatch[1]);
  } else {
    const qs = new URLSearchParams(location.search);
    inviteCode = qs.get('kanal') || qs.get('room') || '';
  }

  if (inviteCode) {
    const normalized = inviteCode.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 24);
    els.roomCodeInput.value = normalized;
    els.inviteBanner.classList.remove('hidden');
    els.inviteBannerTitle.textContent = `${normalized} Davet Kanalı Hazır`;
    els.inviteBannerSub.textContent = 'Sürücü adını yazıp tek dokunuşla gruba bağlan.';
    try {
      const res = await fetch(`./api/room/${encodeURIComponent(normalized)}`);
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const info = await res.json();
        if (info.exists && info.peerCount > 0) {
          els.inviteBannerTitle.textContent = `${info.code} Kanalı Aktif · ${info.peerCount} Sürücü Hatta`;
          els.inviteBannerSub.textContent = info.leaderName
            ? `Sürüş Lideri: ${info.leaderName}${info.requiresPin ? ' · Şifre gerekli' : ''}`
            : 'Katılmak için sürücü adını yazıp bağlan';
        }
      }
    } catch {}
  } else {
    const savedRoom = localStorage.getItem('motoses_room');
    els.roomCodeInput.value = savedRoom || generateRandomFrequency();
  }

  // Preload RNNoise v0.2 WASM quietly in background so joining is instantaneous
  audioEngine.preloadWasm().catch(() => {});
}

initApp();
