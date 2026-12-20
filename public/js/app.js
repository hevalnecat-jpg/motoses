import { MotoAudioEngine, HELMET_PROFILES } from './audio-engine.js';
import { MotoWebRTCManager } from './webrtc-manager.js';
import { WakeLockManager } from './wake-lock.js';
import {
  ConvoyEngine,
  ConvoyMapView,
  ConvoySimulator
} from './convoy/index.js';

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
  lobbyTrackingGrid: document.getElementById('lobby-tracking-grid'),
  joinBtn: document.getElementById('join-btn'),
  joinBtnText: document.getElementById('join-btn-text'),
  openLabLobbyBtn: document.getElementById('open-lab-lobby-btn'),
  startConvoyDemoBtn: document.getElementById('start-convoy-demo-btn'),

  // Cockpit Top Bar & Switcher
  connDot: document.getElementById('conn-dot'),
  cockpitFreq: document.getElementById('cockpit-freq'),
  connStatusText: document.getElementById('conn-status-text'),
  riderCountText: document.getElementById('rider-count-text'),
  pingText: document.getElementById('ping-text'),
  whatsappShareBtn: document.getElementById('whatsapp-share-btn'),
  wakelockBtn: document.getElementById('wakelock-btn'),
  settingsBtn: document.getElementById('settings-btn'),
  leaveBtn: document.getElementById('leave-btn'),

  cockpitMainTabs: document.getElementById('cockpit-main-tabs'),
  tabBtnVoice: document.getElementById('tab-btn-voice'),
  tabBtnConvoy: document.getElementById('tab-btn-convoy'),
  tabConvoyPill: document.getElementById('tab-convoy-pill'),
  voicePane: document.getElementById('voice-pane'),
  convoyPane: document.getElementById('convoy-pane'),

  // Voice Pane: Active Speaker & Telemetry
  activeSpeakerName: document.getElementById('active-speaker-name'),
  voiceMeterBars: document.getElementById('voice-meter-bars'),
  metricVad: document.getElementById('metric-vad'),
  metricReduction: document.getElementById('metric-reduction'),
  metricGate: document.getElementById('metric-gate'),

  // Voice Pane: Mode & Talk Pad
  modeTabs: document.getElementById('mode-tabs'),
  talkPad: document.getElementById('talk-pad'),
  talkPadTitle: document.getElementById('talk-pad-title'),
  talkPadSub: document.getElementById('talk-pad-sub'),

  // Voice Pane: Quick Convoy Bar
  vcqDot: document.getElementById('vcq-dot'),
  vcqTitle: document.getElementById('vcq-title'),
  vcqSub: document.getElementById('vcq-sub'),
  vcqToggleBtn: document.getElementById('vcq-toggle-btn'),
  vcqOpenMapBtn: document.getElementById('vcq-open-map-btn'),

  // Voice Pane: AI & Profile Controls
  toggleAiOut: document.getElementById('toggle-ai-out'),
  aiOutState: document.getElementById('ai-out-state'),
  toggleAiIn: document.getElementById('toggle-ai-in'),
  aiInState: document.getElementById('ai-in-state'),
  cockpitProfilePills: document.getElementById('cockpit-profile-pills'),
  openLabCockpitBtn: document.getElementById('open-lab-cockpit-btn'),
  ridersList: document.getElementById('riders-list'),

  // Convoy Pane: Voice Mini-Bar & Master Active/Passive Switch
  mvbSpeakerName: document.getElementById('mvb-speaker-name'),
  mvbTalkBtn: document.getElementById('mvb-talk-btn'),
  mvbTalkLabel: document.getElementById('mvb-talk-label'),
  trackingMasterToggle: document.getElementById('tracking-master-toggle'),
  masterToggleTitle: document.getElementById('master-toggle-title'),
  masterToggleSub: document.getElementById('master-toggle-sub'),

  // Convoy Pane: KPI Strip
  kpiLeaderName: document.getElementById('kpi-leader-name'),
  kpiLeaderSub: document.getElementById('kpi-leader-sub'),
  kpiTailName: document.getElementById('kpi-tail-name'),
  kpiTailSub: document.getElementById('kpi-tail-sub'),
  kpiSpanDist: document.getElementById('kpi-span-dist'),
  kpiSpanStatus: document.getElementById('kpi-span-status'),

  // Convoy Pane: Map & Controls
  convoyMapCard: document.getElementById('convoy-map-card'),
  convoyMapCanvas: document.getElementById('convoy-map-canvas'),
  mapCamPills: document.getElementById('map-cam-pills'),
  mapThemePills: document.getElementById('map-theme-pills'),
  cockpitSimToggleBtn: document.getElementById('cockpit-sim-toggle-btn'),
  mapFullscreenBtn: document.getElementById('map-fullscreen-btn'),
  mapFullscreenLabel: document.getElementById('map-fullscreen-label'),
  mapZoomInBtn: document.getElementById('map-zoom-in-btn'),
  mapZoomOutBtn: document.getElementById('map-zoom-out-btn'),
  mapPassiveBanner: document.getElementById('map-passive-banner'),
  bannerActivateBtn: document.getElementById('banner-activate-btn'),

  // Convoy Pane: Simulator, 1D Axis & Sorted Distance List
  simControlCard: document.getElementById('sim-control-card'),
  simStopBtn: document.getElementById('sim-stop-btn'),
  simScenarioGrid: document.getElementById('sim-scenario-grid'),
  axisCardBadge: document.getElementById('axis-card-badge'),
  linearAxisContainer: document.getElementById('linear-axis-container'),
  filterStatPill: document.getElementById('filter-stat-pill'),
  distanceList: document.getElementById('distance-list'),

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

// ---------- Unified Application State ----------
const state = {
  inRoom: false,
  cockpitTab: 'voice', // 'voice' | 'convoy'
  labOpen: false,
  labStandaloneMic: false,
  micAvailable: false,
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
  aiIncoming: false,
  gateEnabled: true,
  rogerBeep: true,
  wakeLockActive: false,

  // Phase 2 Convoy State
  trackingActive: true,
  mapTheme: 'night', // 'night' | 'day'
  hasHardwareGpsFix: false,
  geoPermissionError: '',
  watchId: null,
  lastGpsBroadcastAt: 0,
  mapFullscreen: false,
  convoyUiTimer: null,

  peers: new Map()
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

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function compactCallsign(name, isSelf = false) {
  const base = String(name || 'Sürücü').split('·')[0].trim();
  return isSelf ? `${base} (Sen)` : base;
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

// ---------- Core Engines (Audio + WakeLock + Convoy + WebRTC) ----------

const wakeLock = new WakeLockManager(({ active }) => {
  state.wakeLockActive = active;
  els.wakelockBtn.classList.toggle('wakelock-on', active);
  els.wakelockBtn.title = active ? 'Ekran Açık Tutuluyor' : 'Ekranı Açık Tut';
});

let mapView = null;

const convoyEngine = new ConvoyEngine({
  onChange(snapshot) {
    if (state.inRoom) {
      renderConvoyUI(snapshot);
    }
  }
});

const convoySimulator = new ConvoySimulator(convoyEngine, {
  onSpikeEvent(ev) {
    if (mapView && ev.rejected) {
      mapView.flashRejectedSpike(ev);
      showToast(`GPS sıçraması (+135 m) filtrelendi · ${ev.riderName}`, 2600);
    }
  }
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

    convoyEngine.setSelfIdentity({
      id: msg.selfId,
      name: state.selfName,
      joinedAt: Date.now(),
      trackingActive: state.trackingActive
    });

    const initialLeaderId =
      msg.leaderId || (msg.isLeader ? msg.selfId : msg.peers?.find((p) => p.isLeader)?.id) || msg.selfId;
    if (!convoySimulator.active) {
      convoyEngine.setLeaderId(initialLeaderId);
    }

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

      convoyEngine.upsertRider({
        id: p.id,
        name: p.name,
        isSelf: false,
        joinedAt: p.joinedAt,
        trackingActive: p.trackingActive !== false
      });

      if (p.lastGps && p.trackingActive !== false) {
        convoyEngine.ingestGps(p.id, p.lastGps);
      }
    }

    els.cockpitFreq.textContent = state.roomCode;
    els.inviteUrlPreview.textContent = getInviteUrl(state.roomCode);
    updateRiderCount();
    renderRidersList();
    updateActiveSpeakerUI();
    renderConvoyUI(convoyEngine.getSnapshot());
    audioEngine.playBeep('join');

    try {
      const basePath = location.pathname.replace(/\/kanal\/[^/]+$/i, '/');
      history.replaceState(null, '', `${basePath}?kanal=${encodeURIComponent(state.roomCode)}`);
    } catch {}
  },

  onLeaderSync(leaderId, leaderName) {
    state.isLeader = leaderId === state.selfId;
    for (const peer of state.peers.values()) {
      peer.isLeader = peer.id === leaderId;
    }
    if (!convoySimulator.active) {
      convoyEngine.setLeaderId(leaderId);
      if (leaderName) {
        showToast(`Yeni Sürüş Lideri: ${leaderName}`);
      }
    }
    renderRidersList();
  },

  onPeerJoined(peer, leaderId) {
    state.peers.set(peer.id, {
      ...peer,
      localMuted: false,
      localVolume: 1.0,
      localAi: state.aiIncoming,
      localSpeaking: false,
      connState: 'connecting',
      level: 0
    });

    convoyEngine.upsertRider({
      id: peer.id,
      name: peer.name,
      isSelf: false,
      joinedAt: peer.joinedAt,
      trackingActive: peer.trackingActive !== false
    });
    if (leaderId && !convoySimulator.active) {
      convoyEngine.setLeaderId(leaderId);
    }

    updateRiderCount();
    renderRidersList();
    audioEngine.playBeep('join');
    showToast(`${peer.name} kanala katıldı`);
  },

  onPeerLeft(peerId, newLeaderId) {
    const leaving = state.peers.get(peerId);
    audioEngine.detachRemotePeer(peerId);
    state.peers.delete(peerId);
    convoyEngine.removeRider(peerId);

    if (newLeaderId) {
      if (newLeaderId === state.selfId) {
        state.isLeader = true;
        showToast('Sürüş liderliği sana geçti');
      } else {
        const nl = state.peers.get(newLeaderId);
        if (nl) nl.isLeader = true;
      }
      if (!convoySimulator.active) {
        convoyEngine.setLeaderId(newLeaderId);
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
    if (typeof msg.aiOutgoing === 'boolean') {
      peer.aiOutgoing = msg.aiOutgoing;
      audioEngine.setPeerSenderClean(msg.peerId, msg.aiOutgoing);
    }
    updateActiveSpeakerUI();
    renderRidersList();
  },

  onPeerGps(pkt) {
    convoyEngine.upsertRider({
      id: pkt.peerId,
      name: pkt.name,
      isSelf: false,
      trackingActive: true
    });
    convoyEngine.ingestGps(pkt.peerId, {
      lat: pkt.lat,
      lon: pkt.lon,
      accuracy: pkt.accuracy,
      speed: pkt.speed,
      heading: pkt.heading,
      ts: pkt.ts
    });
  },

  onPeerTracking(peerId, trackingActive) {
    const peer = state.peers.get(peerId);
    convoyEngine.setRiderTrackingActive(peerId, trackingActive);
    if (peer) {
      showToast(
        trackingActive
          ? `${peer.name} harita konumunu açtı`
          : `${peer.name} harita konumunu pasif yaptı`
      );
    }
  },

  onRequestGpsSync() {
    if (!state.trackingActive) return;
    const selfEntry = convoyEngine.riders.get(convoyEngine.selfId);
    if (selfEntry && selfEntry.lastFiltered) {
      webrtc.sendConvoyGps(selfEntry.lastFiltered);
    }
  },

  async onRemoteStream(peerId, stream) {
    try {
      await audioEngine.attachRemotePeer(peerId, stream);
      const peer = state.peers.get(peerId);
      if (peer) {
        audioEngine.setPeerSenderClean(peerId, peer.aiOutgoing !== false);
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

// ---------- Phase 2 Hardware GNSS Watcher (iPhone Safari & Android Chrome) ----------

function startHardwareGpsWatch() {
  stopHardwareGpsWatch();
  state.geoPermissionError = '';

  if (!('geolocation' in navigator)) {
    state.geoPermissionError = 'Tarayıcı GPS desteklemiyor';
    renderConvoyUI(convoyEngine.getSnapshot());
    return;
  }

  try {
    state.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!state.trackingActive) return;
        state.hasHardwareGpsFix = true;
        state.geoPermissionError = '';

        if (convoySimulator.active && convoySimulator.driveSelfToo) {
          return;
        }

        const c = pos.coords;
        const filtered = convoyEngine.ingestGps(convoyEngine.selfId, {
          lat: c.latitude,
          lon: c.longitude,
          accuracy: c.accuracy,
          speed: c.speed,
          heading: c.heading,
          ts: pos.timestamp || Date.now()
        });

        const now = Date.now();
        if (filtered && state.inRoom && now - state.lastGpsBroadcastAt >= 850) {
          state.lastGpsBroadcastAt = now;
          webrtc.sendConvoyGps(filtered);
        }
      },
      (err) => {
        if (err.code === 1) {
          state.geoPermissionError = 'Konum izni kapalı (Tarayıcıdan izin verin)';
          if (!convoySimulator.active) {
            // Gracefully pause location tracking without interrupting voice intercom
            state.trackingActive = false;
            convoyEngine.setRiderTrackingActive(convoyEngine.selfId, false);
            if (state.inRoom) webrtc.sendConvoyTracking(false);
            showToast('Konum izni kapalı · Konvoy takibi Pasif moda alındı', 3400);
          }
        } else if (err.code === 2) {
          state.geoPermissionError = 'Uydu sinyali aranıyor...';
        } else {
          state.geoPermissionError = 'GPS yanıtı bekleniyor...';
        }
        renderConvoyUI(convoyEngine.getSnapshot());
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1000,
        timeout: 12000
      }
    );
  } catch {
    state.geoPermissionError = 'GPS başlatılamadı';
  }
}

function stopHardwareGpsWatch() {
  if (state.watchId !== null && 'geolocation' in navigator) {
    try {
      navigator.geolocation.clearWatch(state.watchId);
    } catch {}
    state.watchId = null;
  }
  state.hasHardwareGpsFix = false;
}

function setSelfTrackingActive(nextActive, announce = true) {
  state.trackingActive = Boolean(nextActive);
  localStorage.setItem('motoses_tracking', state.trackingActive ? '1' : '0');
  syncLobbyTrackingButtons(state.trackingActive);
  haptic(22);

  if (state.trackingActive) {
    convoyEngine.setRiderTrackingActive(convoyEngine.selfId, true);
    if (convoySimulator.active) {
      convoySimulator.driveSelfToo = true;
      convoySimulator._step(0.2, false);
    } else if (state.inRoom) {
      startHardwareGpsWatch();
    }
    if (state.inRoom) {
      webrtc.sendConvoyTracking(true);
    }
    if (announce) showToast('Konvoy konum takibi AKTİF edildi');
  } else {
    stopHardwareGpsWatch();
    if (convoySimulator.active) {
      convoySimulator.driveSelfToo = false;
    }
    convoyEngine.setRiderTrackingActive(convoyEngine.selfId, false);
    if (state.inRoom) {
      webrtc.sendConvoyTracking(false);
    }
    if (announce) showToast('Konvoy konum takibi PASİF · GPS durduruldu');
  }

  renderConvoyUI(convoyEngine.getSnapshot());
  renderRidersList();
}

function syncLobbyTrackingButtons(isActive) {
  for (const btn of els.lobbyTrackingGrid.querySelectorAll('[data-tracking]')) {
    btn.classList.toggle('active', (btn.dataset.tracking === 'active') === isActive);
  }
}

// ---------- Cockpit Tab Switching (Telsiz <-> Konvoy Haritası) ----------

function switchCockpitTab(tabId) {
  state.cockpitTab = tabId === 'convoy' ? 'convoy' : 'voice';
  const isMap = state.cockpitTab === 'convoy';

  els.tabBtnVoice.classList.toggle('active', !isMap);
  els.tabBtnVoice.setAttribute('aria-selected', String(!isMap));
  els.tabBtnConvoy.classList.toggle('active', isMap);
  els.tabBtnConvoy.setAttribute('aria-selected', String(isMap));

  els.voicePane.classList.toggle('hidden', isMap);
  els.convoyPane.classList.toggle('hidden', !isMap);

  if (isMap) {
    ensureMapInitialized();
    setTimeout(() => {
      if (mapView) {
        mapView.invalidateSize();
        const snap = convoyEngine.getSnapshot();
        mapView.renderSnapshot(snap);
        mapView.setCameraMode(mapView.cameraMode, true);
      }
    }, 60);
  }
}

function ensureMapInitialized() {
  if (mapView) return;
  mapView = new ConvoyMapView(els.convoyMapCanvas, {
    theme: state.mapTheme,
    onCameraModeChange(mode) {
      for (const btn of els.mapCamPills.querySelectorAll('.map-hud-btn')) {
        btn.classList.toggle('active', btn.dataset.cam === mode);
      }
    },
    onRiderSelect(riderId) {
      mapView.focusRider(riderId);
    }
  });
}

function setMapTheme(theme, announce = true) {
  const next = theme === 'day' ? 'day' : 'night';
  state.mapTheme = next;
  localStorage.setItem('motoses_map_theme', next);

  const isDay = next === 'day';
  els.convoyMapCard.classList.toggle('map-day', isDay);

  if (els.mapThemePills) {
    for (const btn of els.mapThemePills.querySelectorAll('[data-map-theme]')) {
      const active = btn.dataset.mapTheme === next;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', String(active));
    }
  }

  if (mapView) {
    mapView.setTheme(next);
  }

  if (announce) {
    haptic(16);
    showToast(isDay ? 'Gündüz haritası aktif (güneş ışığı modu)' : 'Gece haritası aktif (karanlık mod)');
  }
}

// ---------- UI Rendering (Voice + Convoy) ----------

function updateRiderCount() {
  const simExtra = convoySimulator.active ? 5 : 0;
  const total = state.peers.size + 1 + simExtra;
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
  els.mvbSpeakerName.classList.remove('active-self', 'active-remote');

  let text = '';
  let cls = '';
  if (talkingNames.length === 0) {
    text = state.muted ? 'Mikrofonun Kapalı · Dinliyor' : 'Kanal Sessiz · Dinliyor';
  } else if (state.transmitting && !state.muted && talkingNames.length === 1) {
    text = talkingNames[0];
    cls = 'active-self';
  } else {
    text = talkingNames.join(' · ');
    cls = 'active-remote';
  }

  els.activeSpeakerName.textContent = text;
  els.mvbSpeakerName.textContent = text;
  if (cls) {
    els.activeSpeakerName.classList.add(cls);
    els.mvbSpeakerName.classList.add(cls);
  }
}

function updateTalkPadUI() {
  els.talkPad.classList.remove('transmitting', 'muted');
  els.mvbTalkBtn.classList.remove('transmitting', 'muted');

  if (!state.micAvailable) {
    els.talkPad.classList.add('muted');
    els.talkPadTitle.textContent = 'DİNLEYİCİ MODU';
    els.talkPadSub.textContent = 'Mikrofon izni yok · Gelen ses ve konvoy haritası aktif';
    els.mvbTalkBtn.classList.add('muted');
    els.mvbTalkLabel.textContent = 'Dinleyici';
    return;
  }

  if (state.muted) {
    els.talkPad.classList.add('muted');
    els.talkPadTitle.textContent = 'MİKROFON KAPALI';
    els.talkPadSub.textContent = 'Mikrofonu tekrar açmak için dokun';
    els.mvbTalkBtn.classList.add('muted');
    els.mvbTalkLabel.textContent = 'Kapalı';
    return;
  }

  if (state.mode === 'ptt') {
    if (state.pttPressed || state.transmitting) {
      els.talkPad.classList.add('transmitting');
      els.talkPadTitle.textContent = 'KONUŞULUYOR · NET SES';
      els.talkPadSub.textContent = 'Bırakınca yayın kapanır (AI filtre aktif)';
      els.mvbTalkBtn.classList.add('transmitting');
      els.mvbTalkLabel.textContent = 'Yayında';
    } else {
      els.talkPadTitle.textContent = 'BASILI TUT VE KONUŞ';
      els.talkPadSub.textContent = 'Eldivenle basılı tut · Rüzgâr otomatik filtrelenir';
      els.mvbTalkLabel.textContent = 'Bas-Konuş';
    }
  } else if (state.mode === 'tap') {
    if (state.tapActive) {
      els.talkPad.classList.add('transmitting');
      els.talkPadTitle.textContent = 'YAYIN AÇIK · KONUŞ';
      els.talkPadSub.textContent = 'Susunca otomatik kapanır veya kapatmak için dokun';
      els.mvbTalkBtn.classList.add('transmitting');
      els.mvbTalkLabel.textContent = 'Yayında';
    } else {
      els.talkPadTitle.textContent = 'KONUŞMAK İÇİN DOKUN';
      els.talkPadSub.textContent = 'Bir kez bas konuş, susunca kendiliğinden kapanır';
      els.mvbTalkLabel.textContent = 'Konuş';
    }
  } else {
    if (state.transmitting) {
      els.talkPad.classList.add('transmitting');
      els.talkPadTitle.textContent = 'YAYINDA · NET SES GİDİYOR';
      els.talkPadSub.textContent = 'İnsan sesi algılandı · Susturmak için dokun';
      els.mvbTalkBtn.classList.add('transmitting');
      els.mvbTalkLabel.textContent = 'Yayında';
    } else {
      els.talkPadTitle.textContent = 'DİNLİYOR · RÜZGÂR SESSİZ';
      els.talkPadSub.textContent = 'Konuştuğunda otomatik iletir · Susturmak için dokun';
      els.mvbTalkLabel.textContent = 'Mik. Açık';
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

function getRiderDistanceBadgeHtml(riderId, snapshot) {
  if (!snapshot) return '';
  const active = snapshot.allActiveRiders.find((r) => r.id === riderId);
  if (active) {
    if (active.isLeader) return '<span class="badge-dist">0 m</span>';
    if (active.isTail) return `<span class="badge-dist tail">En Geride · ${escapeHtml(active.distanceText)}</span>`;
    return `<span class="badge-dist">${active.rank}. · ${escapeHtml(active.distanceText)}</span>`;
  }
  const pas = snapshot.passiveRiders.find((r) => r.id === riderId);
  if (pas) return '<span class="badge-dist passive">Konum Pasif</span>';
  return '';
}

function renderRidersList(snapshot = convoyEngine.getSnapshot()) {
  els.ridersList.innerHTML = '';

  // 1. Self Rider Card
  const selfCard = document.createElement('div');
  selfCard.className = `rider-card self ${state.transmitting && !state.muted ? 'speaking' : ''}`;
  const profLabel = (HELMET_PROFILES[state.profile] || HELMET_PROFILES.standard).shortLabel;
  const selfDistBadge = getRiderDistanceBadgeHtml(convoyEngine.selfId, snapshot);

  selfCard.innerHTML = `
    <div class="rider-top">
      <div class="rider-identity">
        <div class="rider-avatar">${initialsOf(state.selfName)}</div>
        <div>
          <div class="rider-name-line">
            <span>${escapeHtml(state.selfName)}</span>
            <span class="badge-self">Sen</span>
            ${state.isLeader ? '<span class="badge-leader">Lider</span>' : ''}
            ${selfDistBadge}
          </div>
          <div class="rider-status">${!state.micAvailable ? 'Dinleyici modu' : state.muted ? 'Mikrofon kapalı' : (state.transmitting ? 'Konuşuyor · Net ses iletiliyor' : `Hazır · ${profLabel}`)}</div>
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
      Grupta henüz başka gerçek sürücü yok.<br />
      Yukarıdaki <strong>WhatsApp</strong> butonuna basıp davet linkini grubunuza gönderin veya <strong>Konvoy Haritası</strong> sekmesinden 6 sürücülü canlı testi açın.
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
    const peerDistBadge = getRiderDistanceBadgeHtml(peer.id, snapshot);

    card.innerHTML = `
      <div class="rider-top">
        <div class="rider-identity">
          <div class="rider-avatar">${initialsOf(peer.name)}</div>
          <div style="min-width:0">
            <div class="rider-name-line">
              <span>${escapeHtml(peer.name)}</span>
              ${peer.isLeader ? '<span class="badge-leader">Lider</span>' : ''}
              ${peerDistBadge}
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

function renderConvoyUI(snapshot) {
  if (!state.inRoom || !snapshot) return;

  const isAct = state.trackingActive;

  // 1. Update Tab Pill & Voice-Pane Quick Convoy Bar
  els.vcqDot.classList.toggle('passive', !isAct);
  els.vcqToggleBtn.textContent = isAct ? 'Aktif' : 'Pasif';
  els.vcqToggleBtn.classList.toggle('ai-on', isAct);

  if (!isAct) {
    els.tabConvoyPill.textContent = 'PASİF';
    els.tabConvoyPill.className = 'tab-convoy-pill passive';
    els.vcqTitle.textContent = 'Konvoy Konumu: Pasif';
    els.vcqSub.textContent = 'GPS paylaşımın kapalı · Tek tuşla açabilirsin';
  } else if (snapshot.convoyLine) {
    els.tabConvoyPill.textContent = snapshot.convoyLine.spanText;
    els.tabConvoyPill.className = `tab-convoy-pill ${snapshot.convoyLine.spanStatus === 'compact' ? '' : snapshot.convoyLine.spanStatus}`;
    els.vcqTitle.textContent = `Lider ↔ En Geri: ${snapshot.convoyLine.spanText}`;
    els.vcqSub.textContent = `${snapshot.convoyLine.spanStatusLabel} · En geride: ${compactCallsign(snapshot.tailRider.name, snapshot.tailRider.isSelf)}`;
  } else {
    els.tabConvoyPill.textContent = 'AKTİF';
    els.tabConvoyPill.className = 'tab-convoy-pill';
    els.vcqTitle.textContent = 'Konvoy Konumu: Aktif';
    els.vcqSub.textContent = `${snapshot.activeCount} aktif konumlu sürücü`;
  }

  // 2. Master Toggle Bar inside Convoy Pane
  els.trackingMasterToggle.classList.toggle('active', isAct);
  els.trackingMasterToggle.classList.toggle('passive', !isAct);
  els.trackingMasterToggle.setAttribute('aria-pressed', String(isAct));
  els.mapPassiveBanner.classList.toggle('hidden', isAct);
  els.convoyMapCard.classList.toggle('has-passive-banner', !isAct);

  if (!isAct) {
    els.masterToggleTitle.textContent = 'KONUM TAKİBİ: PASİF';
    els.masterToggleSub.textContent = 'GPS kapalı · Konumun paylaşılmıyor · Açmak için dokun';
  } else {
    els.masterToggleTitle.textContent = 'KONUM TAKİBİ: AKTİF';
    const selfActive = snapshot.allActiveRiders.find((r) => r.isSelf);
    if (selfActive) {
      const srcTag =
        convoySimulator.active && convoySimulator.driveSelfToo
          ? 'Simülasyon'
          : `GNSS ±${selfActive.accuracy} m`;
      els.masterToggleSub.textContent = `${srcTag} · ${selfActive.speedKmh} km/s · Pasif yapmak için dokun`;
    } else if (state.geoPermissionError) {
      els.masterToggleSub.textContent = state.geoPermissionError;
    } else {
      els.masterToggleSub.textContent = 'Yüksek hassasiyetli uydu konumu alınıyor...';
    }
  }

  // 3. KPI Strip
  if (snapshot.leader) {
    els.kpiLeaderName.textContent = compactCallsign(snapshot.leader.name, snapshot.leader.isSelf);
    els.kpiLeaderSub.textContent = snapshot.leader.isActingLeader
      ? `Vekil · ${snapshot.leader.speedKmh} km/s`
      : `0 m · ${snapshot.leader.speedKmh} km/s`;
  } else {
    els.kpiLeaderName.textContent = 'Bekleniyor';
    els.kpiLeaderSub.textContent = 'Aktif GPS yok';
  }

  if (snapshot.tailRider && snapshot.convoyLine) {
    els.kpiTailName.textContent = compactCallsign(snapshot.tailRider.name, snapshot.tailRider.isSelf);
    els.kpiTailSub.textContent = `${snapshot.tailRider.rank}. sıra · ${snapshot.tailRider.speedKmh} km/s`;
    els.kpiSpanDist.textContent = snapshot.convoyLine.spanText;
    els.kpiSpanStatus.textContent = snapshot.convoyLine.spanStatusLabel;
    els.kpiSpanStatus.className = `kpi-sub status-${snapshot.convoyLine.spanStatus}`;
  } else {
    els.kpiTailName.textContent = '—';
    els.kpiTailSub.textContent = 'En az 2 sürücü';
    els.kpiSpanDist.textContent = '0 m';
    els.kpiSpanStatus.textContent = snapshot.leader ? 'Lider tek başına' : 'Konum bekleniyor';
    els.kpiSpanStatus.className = 'kpi-sub status-compact';
  }

  // 4. Update Map if initialized
  if (mapView && state.cockpitTab === 'convoy') {
    mapView.renderSnapshot(snapshot);
  }

  // 5. Update 1D Linear Axis & Sorted Distance List
  renderLinearAxis(snapshot);
  renderDistanceList(snapshot);

  let totalRejected = 0;
  for (const r of snapshot.allActiveRiders) totalRejected += r.rejectedSpikes || 0;
  els.filterStatPill.textContent =
    totalRejected > 0
      ? `Kalman Filtre · ${totalRejected} GPS sıçraması engellendi`
      : 'Kalman Filtre Aktif';
}

function renderLinearAxis(snapshot) {
  const line = snapshot.convoyLine;
  if (!line || !snapshot.leader || !snapshot.tailRider) {
    els.axisCardBadge.textContent = '0 m';
    els.axisCardBadge.className = 'axis-card-badge';
    els.linearAxisContainer.innerHTML =
      '<div class="linear-axis-empty">Sürüş Lideri ↔ En Gerideki Kişi hattı için en az 2 aktif sürücü gerekli.</div>';
    return;
  }

  els.axisCardBadge.textContent = `${line.spanText} · ${line.spanStatusLabel}`;
  els.axisCardBadge.className = `axis-card-badge ${line.spanStatus === 'compact' ? '' : line.spanStatus}`;

  const nodesHtml = [
    `
    <div class="linear-axis-node leader" style="left: 0%" data-focus-id="${escapeHtml(snapshot.leader.id)}" title="${escapeHtml(snapshot.leader.name)}">
      <div class="linear-node-dot">L</div>
      <div class="linear-node-dist">0 m</div>
    </div>
    `
  ];

  for (const pt of line.axisPoints) {
    const pct = pt.isTail ? 100 : Math.max(10, Math.min(90, Math.round(pt.ratio * 100)));
    const cls = pt.isTail ? 'tail' : 'member';
    nodesHtml.push(`
      <div class="linear-axis-node ${cls}" style="left: ${pct}%" data-focus-id="${escapeHtml(pt.id)}" title="${escapeHtml(pt.name)} · ${escapeHtml(pt.distanceText)}">
        <div class="linear-node-dot">${pt.rank}</div>
        <div class="linear-node-dist">${escapeHtml(pt.distanceText)}</div>
      </div>
    `);
  }

  els.linearAxisContainer.innerHTML = `
    <div class="linear-axis-track-wrap">
      <div class="linear-axis-rail"></div>
      ${nodesHtml.join('')}
    </div>
  `;

  for (const nodeEl of els.linearAxisContainer.querySelectorAll('[data-focus-id]')) {
    nodeEl.addEventListener('click', () => {
      const id = nodeEl.getAttribute('data-focus-id');
      if (mapView && id) mapView.focusRider(id);
    });
  }
}

function renderDistanceList(snapshot) {
  els.distanceList.innerHTML = '';
  const amNominalLeader = convoyEngine.leaderId === convoyEngine.selfId;

  if (snapshot.leader) {
    const l = snapshot.leader;
    const row = document.createElement('div');
    row.className = 'convoy-rider-row is-leader';
    row.innerHTML = `
      <div class="rider-row-left">
        <div class="rider-rank-badge">L</div>
        <div class="rider-row-info">
          <div class="rider-row-title">
            <span>${escapeHtml(l.name)}</span>
            <span class="role-tag leader">${l.isActingLeader ? 'Vekil Lider' : 'Sürüş Lideri'}</span>
            ${l.isSelf ? '<span class="role-tag self">Sen</span>' : ''}
          </div>
          <div class="rider-row-meta">Referans Noktası · ${l.speedKmh} km/s · ±${l.accuracy} m</div>
        </div>
      </div>
      <div class="rider-row-right">
        <div class="distance-readout">0 m</div>
      </div>
    `;
    row.addEventListener('click', () => mapView && mapView.focusRider(l.id));
    els.distanceList.appendChild(row);
  }

  for (const p of snapshot.participants) {
    const row = document.createElement('div');
    row.className = `convoy-rider-row ${p.isTail ? 'is-tail' : ''}`;
    const canPromote = amNominalLeader && !p.isSelf && !p.isSimulated;

    row.innerHTML = `
      <div class="rider-row-left">
        <div class="rider-rank-badge">${p.rank}</div>
        <div class="rider-row-info">
          <div class="rider-row-title">
            <span>${escapeHtml(p.participantLabel)}: ${escapeHtml(p.name)}</span>
            ${p.isTail ? '<span class="role-tag tail">En Geride</span>' : ''}
            ${p.isSelf ? '<span class="role-tag self">Sen</span>' : ''}
          </div>
          <div class="rider-row-meta">${p.speedKmh} km/s · GNSS ±${p.accuracy} m${p.rejectedSpikes > 0 ? ` · ${p.rejectedSpikes} sıçrama süzüldü` : ''}</div>
        </div>
      </div>
      <div class="rider-row-right">
        ${canPromote ? `<button type="button" class="promote-leader-btn" data-promote="${escapeHtml(p.id)}">Lider Yap</button>` : ''}
        <div class="distance-readout">${escapeHtml(p.distanceText)}</div>
      </div>
    `;

    const promoteBtn = row.querySelector('[data-promote]');
    if (promoteBtn) {
      promoteBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        convoyEngine.setLeaderId(p.id);
        webrtc.assignLeader(p.id, p.name);
        showToast(`${p.name} Sürüş Lideri yapıldı`);
      });
    }

    row.addEventListener('click', () => mapView && mapView.focusRider(p.id));
    els.distanceList.appendChild(row);
  }

  for (const w of snapshot.waitingRiders) {
    const row = document.createElement('div');
    row.className = 'convoy-rider-row is-passive';
    row.innerHTML = `
      <div class="rider-row-left">
        <div class="rider-rank-badge">…</div>
        <div class="rider-row-info">
          <div class="rider-row-title">
            <span>${escapeHtml(w.name)}</span>
            ${w.isSelf ? '<span class="role-tag self">Sen</span>' : ''}
          </div>
          <div class="rider-row-meta">${w.isSelf && state.geoPermissionError ? escapeHtml(state.geoPermissionError) : 'GPS uydu kilidi bekleniyor...'}</div>
        </div>
      </div>
      <div class="rider-row-right">
        <span class="role-tag passive">Aranıyor</span>
      </div>
    `;
    els.distanceList.appendChild(row);
  }

  for (const pas of snapshot.passiveRiders) {
    const row = document.createElement('div');
    row.className = 'convoy-rider-row is-passive';
    row.innerHTML = `
      <div class="rider-row-left">
        <div class="rider-rank-badge">–</div>
        <div class="rider-row-info">
          <div class="rider-row-title">
            <span>${escapeHtml(pas.name)}</span>
            ${pas.isSelf ? '<span class="role-tag self">Sen</span>' : ''}
            <span class="role-tag passive">Konum Pasif</span>
          </div>
          <div class="rider-row-meta">Harita konum paylaşımı kapalı</div>
        </div>
      </div>
      <div class="rider-row-right">
        <span class="role-tag passive">PASİF</span>
      </div>
    `;
    els.distanceList.appendChild(row);
  }
}

// ---------- Room Lifecycle & Actions ----------

function toggleSelfMute() {
  if (!state.micAvailable) {
    showToast('Mikrofon izni kapalı · Ayarlardan mikrofon seçebilirsiniz');
    return;
  }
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

async function enterCockpit({ name, roomCode, pin, initialTab = 'voice', autoStartConvoySim = false }) {
  els.joinBtn.disabled = true;
  els.joinBtnText.textContent = 'Kokpit Başlatılıyor...';

  try {
    state.selfName = name;
    state.roomCode = roomCode;
    localStorage.setItem('motoses_name', name);
    localStorage.setItem('motoses_room', roomCode);

    // 1. Start microphone + RNNoise v0.2 outgoing pipeline (with graceful listener fallback)
    let processedStream = null;
    try {
      processedStream = await audioEngine.startMicrophone();
      audioEngine.setProfile(state.profile);
      audioEngine.setAiOutgoing(state.aiOutgoing);
      audioEngine.setGateEnabled(state.gateEnabled);
      audioEngine.setMode(state.mode);
      audioEngine.setMuted(false);
      state.micAvailable = true;
      state.muted = false;
      state.labStandaloneMic = false;
      await refreshMicrophoneList();
    } catch (micErr) {
      console.warn('[MotoSes] Microphone unavailable, entering listener + convoy mode:', micErr);
      state.micAvailable = false;
      state.muted = true;
      if (!autoStartConvoySim) {
        showToast('Mikrofon izni yok · Dinleyici ve Konvoy Haritası modu aktif', 3600);
      }
    }

    // 2. Initialize Convoy Engine & Cockpit UI
    state.inRoom = true;
    convoyEngine.clearAll();
    convoyEngine.setSelfIdentity({
      id: 'self-local',
      name,
      joinedAt: Date.now(),
      trackingActive: state.trackingActive
    });

    els.lobbyView.classList.add('hidden');
    els.cockpitView.classList.remove('hidden');
    els.cockpitFreq.textContent = roomCode;
    els.inviteUrlPreview.textContent = getInviteUrl(roomCode);

    switchCockpitTab(initialTab);
    updateTalkPadUI();
    renderRidersList();

    wakeLock.acquire();

    // 3. Connect unified signaling + mesh WebRTC
    await webrtc.connectAndJoin({
      roomCode,
      name,
      pin,
      profile: state.profile,
      aiOutgoing: state.aiOutgoing,
      muted: state.muted,
      trackingActive: state.trackingActive,
      localStream: processedStream
    });

    // 4. Start Convoy Simulator OR Hardware GNSS Watcher
    if (autoStartConvoySim) {
      enableConvoySimulation();
    } else if (state.trackingActive) {
      startHardwareGpsWatch();
    }

    if (state.convoyUiTimer) clearInterval(state.convoyUiTimer);
    state.convoyUiTimer = setInterval(() => {
      if (state.inRoom) {
        const snap = convoyEngine.getSnapshot();
        renderConvoyUI(snap);
        if (state.cockpitTab === 'voice') renderRidersList(snap);
      }
    }, 1000);
  } catch (err) {
    console.error('[MotoSes] Join error:', err);
    showToast((err && err.message) || 'Kanala bağlanılamadı.', 4000);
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

  if (state.convoyUiTimer) {
    clearInterval(state.convoyUiTimer);
    state.convoyUiTimer = null;
  }
  disableConvoySimulation(false);
  stopHardwareGpsWatch();
  convoyEngine.clearAll();

  if (state.mapFullscreen) {
    toggleMapFullscreen(false);
  }

  webrtc.leave();
  audioEngine.stopAll();
  wakeLock.release();

  els.cockpitView.classList.add('hidden');
  els.lobbyView.classList.remove('hidden');
  els.pingText.classList.add('hidden');
  updateMeterBars(0, 'idle');

  if (showNotice) showToast('Kanaldan ayrıldınız');
}

function enableConvoySimulation() {
  ensureMapInitialized();
  const selfEntry = convoyEngine.riders.get(convoyEngine.selfId);
  const hasReal = state.hasHardwareGpsFix && selfEntry && selfEntry.lastFiltered;

  state.trackingActive = true;
  syncLobbyTrackingButtons(true);
  convoyEngine.setRiderTrackingActive(convoyEngine.selfId, true);

  convoySimulator.start({
    anchorLat: hasReal ? selfEntry.lastFiltered.lat : undefined,
    anchorLon: hasReal ? selfEntry.lastFiltered.lon : undefined,
    driveSelfToo: !hasReal
  });

  els.simControlCard.classList.remove('hidden');
  els.cockpitSimToggleBtn.classList.add('sim-on');
  for (const b of els.simScenarioGrid.querySelectorAll('.sim-btn')) {
    b.classList.toggle('active', b.dataset.scenario === 'normal');
  }

  updateRiderCount();
  const snap = convoyEngine.getSnapshot();
  renderConvoyUI(snap);
  if (mapView) mapView.setCameraMode('convoy', true);
  showToast('6 sürücülü konvoy harita simülasyonu başlatıldı');
}

function disableConvoySimulation(restartRealGps = true) {
  if (!convoySimulator.active) return;
  convoySimulator.stop();
  els.simControlCard.classList.add('hidden');
  els.cockpitSimToggleBtn.classList.remove('sim-on');
  updateRiderCount();

  if (restartRealGps && state.inRoom && state.trackingActive) {
    convoyEngine.riders.get(convoyEngine.selfId)?.filter.reset();
    startHardwareGpsWatch();
  }
  if (state.inRoom) {
    renderConvoyUI(convoyEngine.getSnapshot());
    renderRidersList();
  }
}

function toggleMapFullscreen(forceVal) {
  state.mapFullscreen = typeof forceVal === 'boolean' ? forceVal : !state.mapFullscreen;
  els.convoyMapCard.classList.toggle('fullscreen', state.mapFullscreen);
  els.mapFullscreenLabel.textContent = state.mapFullscreen ? 'Küçült' : 'Tam Ekran';
  setTimeout(() => {
    if (mapView) {
      mapView.invalidateSize();
      if (state.inRoom) mapView.setCameraMode(mapView.cameraMode, true);
    }
  }, 80);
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

function shareToWhatsApp() {
  const url = getInviteUrl(state.roomCode);
  const text = `MotoSes Grup Telsizi & Canlı Konvoy Haritası\nFrekans: ${state.roomCode}${state.requiresPin ? ' (Şifreli)' : ''}\nKurulumsuz · AI rüzgâr filtreli ses + canlı konvoy konumu:\n${url}`;
  const waUrl = `https://wa.me/?text=${encodeURIComponent(text)}`;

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

els.lobbyTrackingGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tracking]');
  if (!btn) return;
  const active = btn.dataset.tracking === 'active';
  state.trackingActive = active;
  localStorage.setItem('motoses_tracking', active ? '1' : '0');
  syncLobbyTrackingButtons(active);
  haptic(15);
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
  enterCockpit({ name, roomCode: code, pin, initialTab: 'voice', autoStartConvoySim: false });
});

els.startConvoyDemoBtn.addEventListener('click', () => {
  const name = els.riderNameInput.value.trim() || 'Ahmet · XMAX 250';
  const code = (els.roomCodeInput.value.trim() || '438.250').toUpperCase().replace(/[^A-Z0-9._-]/g, '');
  const pin = els.roomPinInput.value.trim();
  els.riderNameInput.value = name;
  state.trackingActive = true;
  syncLobbyTrackingButtons(true);
  enterCockpit({
    name,
    roomCode: code || '438.250',
    pin,
    initialTab: 'convoy',
    autoStartConvoySim: true
  });
});

// Cockpit Primary Switcher
els.cockpitMainTabs.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-cockpit-tab]');
  if (!tab) return;
  haptic(15);
  switchCockpitTab(tab.dataset.cockpitTab);
});

els.vcqToggleBtn.addEventListener('click', () => {
  setSelfTrackingActive(!state.trackingActive, true);
});

els.vcqOpenMapBtn.addEventListener('click', () => {
  haptic(15);
  switchCockpitTab('convoy');
});

// Mode Tabs
els.modeTabs.addEventListener('click', (e) => {
  const tab = e.target.closest('.mode-tab');
  if (tab && tab.dataset.mode) setSpeakingMode(tab.dataset.mode);
});

// Shared PTT / Talk Helpers for both Giant Talk Pad & Map Mini-Bar Talk Button
function handleTalkPointerDown(e, targetEl) {
  if (!state.micAvailable || state.mode !== 'ptt') return;
  e.preventDefault();
  if (state.muted) {
    state.muted = false;
    audioEngine.setMuted(false);
  }
  try { targetEl.setPointerCapture(e.pointerId); } catch {}
  state.pttPressed = true;
  audioEngine.setPttPressed(true);
  haptic(25);
  updateTalkPadUI();
}

const releasePtt = () => {
  if (state.mode !== 'ptt' || !state.pttPressed) return;
  state.pttPressed = false;
  audioEngine.setPttPressed(false);
  haptic(12);
  updateTalkPadUI();
};

function handleTalkClick() {
  if (!state.micAvailable) {
    showToast('Mikrofon izni kapalı · Ayarlardan mikrofon seçebilirsiniz');
    return;
  }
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
}

els.talkPad.addEventListener('pointerdown', (e) => handleTalkPointerDown(e, els.talkPad));
els.talkPad.addEventListener('pointerup', releasePtt);
els.talkPad.addEventListener('pointercancel', releasePtt);
els.talkPad.addEventListener('click', handleTalkClick);

els.mvbTalkBtn.addEventListener('pointerdown', (e) => handleTalkPointerDown(e, els.mvbTalkBtn));
els.mvbTalkBtn.addEventListener('pointerup', releasePtt);
els.mvbTalkBtn.addEventListener('pointercancel', releasePtt);
els.mvbTalkBtn.addEventListener('click', handleTalkClick);

// Spacebar PTT shortcut
window.addEventListener('keydown', (e) => {
  if (!state.inRoom || !state.micAvailable || state.mode !== 'ptt' || e.code !== 'Space' || e.repeat) return;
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
  els.aiInState.textContent = state.aiIncoming ? 'Ekstra Filtre Açık' : 'Otomatik (Doğal)';
  renderRidersList();
  showToast(state.aiIncoming ? 'Gelen sese ekstra AI temizleme açıldı' : 'Gelen ses doğal otomatik moda alındı');
});

// Phase 2 Convoy Controls
els.trackingMasterToggle.addEventListener('click', () => {
  setSelfTrackingActive(!state.trackingActive, true);
});

els.bannerActivateBtn.addEventListener('click', () => {
  setSelfTrackingActive(true, true);
});

els.cockpitSimToggleBtn.addEventListener('click', () => {
  if (convoySimulator.active) {
    disableConvoySimulation(true);
    showToast('Test konvoyu kapatıldı');
  } else {
    enableConvoySimulation();
  }
});

els.simStopBtn.addEventListener('click', () => {
  disableConvoySimulation(true);
  showToast('Test konvoyu kapatıldı');
});

els.simScenarioGrid.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-scenario]');
  if (!btn || !convoySimulator.active) return;
  const sc = btn.dataset.scenario;
  haptic(20);
  if (sc === 'spike') {
    convoySimulator.triggerManualSpike();
    return;
  }
  convoySimulator.setScenario(sc);
  for (const b of els.simScenarioGrid.querySelectorAll('.sim-btn')) {
    b.classList.toggle('active', b.dataset.scenario === sc);
  }
  if (sc === 'overtake') {
    showToast('Sollama başladı: Mert hızlanıyor, En Gerideki Kişi dinamik değişecek!');
  } else if (sc === 'stretch') {
    showToast('Son sürücü geride kalıyor: Kopma uyarısı test ediliyor');
  } else {
    showToast('Standart konvoy dizilimine dönülüyor');
  }
});

els.mapCamPills.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-cam]');
  if (!btn || !mapView) return;
  haptic(15);
  mapView.setCameraMode(btn.dataset.cam, true);
});

if (els.mapThemePills) {
  els.mapThemePills.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-map-theme]');
    if (!btn || btn.dataset.mapTheme === state.mapTheme) return;
    setMapTheme(btn.dataset.mapTheme, true);
  });
}

els.mapFullscreenBtn.addEventListener('click', () => toggleMapFullscreen());
els.mapZoomInBtn.addEventListener('click', () => mapView && mapView.zoomIn());
els.mapZoomOutBtn.addEventListener('click', () => mapView && mapView.zoomOut());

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
    state.micAvailable = true;
    state.muted = false;
    webrtc.setLocalStream(stream);
    updateTalkPadUI();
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
  const savedName = localStorage.getItem('motoses_name') || '';
  const savedProfile = localStorage.getItem('motoses_profile') || 'standard';
  const savedBeep = localStorage.getItem('motoses_beep');
  const savedTracking = localStorage.getItem('motoses_tracking');
  const savedMapTheme = localStorage.getItem('motoses_map_theme');

  if (savedName) els.riderNameInput.value = savedName;
  if (HELMET_PROFILES[savedProfile]) syncProfileButtons(savedProfile);
  if (savedBeep === '0') {
    state.rogerBeep = false;
    audioEngine.rogerBeep = false;
    els.beepToggleBtn.textContent = 'KAPALI';
    els.beepToggleBtn.classList.remove('ai-on');
  }
  if (savedTracking === '0') {
    state.trackingActive = false;
    syncLobbyTrackingButtons(false);
  }
  if (savedMapTheme === 'day' || savedMapTheme === 'night') {
    setMapTheme(savedMapTheme, false);
  }

  let inviteCode = '';
  const pathMatch = location.pathname.match(/\/kanal\/([^/]+)/i);
  const qs = new URLSearchParams(location.search);
  if (pathMatch) {
    inviteCode = decodeURIComponent(pathMatch[1]);
  } else {
    inviteCode = qs.get('kanal') || qs.get('room') || '';
  }

  if (inviteCode) {
    const normalized = inviteCode.trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(0, 24);
    els.roomCodeInput.value = normalized;
    els.inviteBanner.classList.remove('hidden');
    els.inviteBannerTitle.textContent = `${normalized} Davet Kanalı Hazır`;
    els.inviteBannerSub.textContent = 'Sürücü adını yazıp tek dokunuşla hem telsize hem konvoy haritasına bağlan.';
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

  audioEngine.preloadWasm().catch(() => {});

  if (qs.get('konvoy_demo') === '1') {
    const demoName = savedName || 'Ahmet · XMAX 250';
    els.riderNameInput.value = demoName;
    enterCockpit({
      name: demoName,
      roomCode: els.roomCodeInput.value || '438.250',
      pin: '',
      initialTab: 'convoy',
      autoStartConvoySim: true
    });
  }
}

initApp();
