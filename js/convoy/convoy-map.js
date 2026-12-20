/**
 * MotoSes Phase 2 — Tactical Dark Cockpit Map View (`ConvoyMapView`)
 *
 * Features:
 * - Leaflet 1.9.4 + CartoDB Dark Matter high-contrast night/sunlight cockpit tiles
 * - Smooth 60fps marker & polyline interpolation between 1 Hz GNSS updates
 * - Dynamic Sürüş Lideri <-> En Gerideki Kişi tactical line with live span badge
 * - Perpendicular projection ticks onto the Leader <-> Tail line for intermediate riders
 * - Custom glove-friendly SVG pins with directional heading cones & live distance pills
 * - Visual multipath spike rejection indicator for test/diagnostics
 */

import { projectPointOnSegment } from './geodesy.js';

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function shortRiderName(name) {
  const clean = String(name || 'Sürücü').trim();
  const firstPart = clean.split('·')[0].trim();
  return firstPart.length > 14 ? `${firstPart.slice(0, 13)}…` : firstPart;
}

export class ConvoyMapView {
  constructor(containerEl, options = {}) {
    this.container = containerEl;
    this.onCameraModeChange = options.onCameraModeChange || null;
    this.onRiderSelect = options.onRiderSelect || null;
    this.theme = options.theme === 'day' ? 'day' : 'night';

    this.map = null;
    this.cameraMode = 'convoy'; // 'convoy' | 'leader' | 'self' | 'free'
    this.programmaticMove = false;
    this.lastAutoFitAt = 0;

    // riderId -> { marker, accuracyCircle, curLat, curLon, targetLat, targetLon, lastSig, data }
    this.riderNodes = new Map();

    // Leader <-> Tail line layers
    this.axisHaloLine = null;
    this.axisMainLine = null;
    this.axisMidMarker = null;
    this.projectionLayerGroup = null;
    this.spikeGhostGroup = null;

    this.latestSnapshot = null;
    this.rafId = null;

    this._initMap();
  }

  setTheme(theme) {
    this.theme = theme === 'day' ? 'day' : 'night';
    if (this.latestSnapshot) {
      this._updateAxisDecorations(this.latestSnapshot);
    }
  }

  _initMap() {
    const L = globalThis.L;
    if (!L || !this.container) return;

    this.map = L.map(this.container, {
      zoomControl: false,
      attributionControl: true,
      preferCanvas: true,
      zoomSnap: 0.5,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 90
    }).setView([41.1745, 29.0385], 14);

    // Subtle attribution in bottom-right
    if (this.map.attributionControl) {
      this.map.attributionControl.setPrefix(false);
    }

    // Watermark-free OpenStreetMap street tiles (styled to dark cockpit mode via CSS tile-pane filter)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap'
    }).addTo(this.map);

    this.projectionLayerGroup = L.layerGroup().addTo(this.map);
    this.spikeGhostGroup = L.layerGroup().addTo(this.map);

    this.axisHaloLine = L.polyline([], {
      color: '#ff6b1a',
      weight: 10,
      opacity: 0.2,
      lineCap: 'round',
      interactive: false
    }).addTo(this.map);

    this.axisMainLine = L.polyline([], {
      color: '#ff6b1a',
      weight: 3.5,
      opacity: 0.95,
      dashArray: '10 7',
      lineCap: 'round',
      interactive: false
    }).addTo(this.map);

    // Detect manual user drag/zoom so we don't fight gloved fingers
    this.map.on('dragstart', () => {
      if (!this.programmaticMove && this.cameraMode !== 'free') {
        this._setCameraModeInternal('free');
      }
    });

    this.map.on('zoomstart', () => {
      if (!this.programmaticMove && this.cameraMode !== 'free') {
        // Keep mode if zoom was triggered by auto-fit
      }
    });

    this._startAnimationLoop();
  }

  _setCameraModeInternal(mode) {
    this.cameraMode = mode;
    if (this.onCameraModeChange) {
      this.onCameraModeChange(mode);
    }
  }

  setCameraMode(mode, immediate = true) {
    this._setCameraModeInternal(mode);
    if (immediate && this.latestSnapshot) {
      this.lastAutoFitAt = 0;
      this._applyCamera(this.latestSnapshot, true);
    }
  }

  focusRider(riderId) {
    if (!this.map) return;
    const node = this.riderNodes.get(riderId);
    if (!node) return;
    this._setCameraModeInternal('free');
    this.programmaticMove = true;
    this.map.flyTo([node.targetLat, node.targetLon], Math.max(this.map.getZoom(), 16), {
      duration: 0.55
    });
    setTimeout(() => {
      this.programmaticMove = false;
    }, 620);
  }

  zoomIn() {
    if (!this.map) return;
    this.programmaticMove = true;
    this.map.zoomIn(1);
    setTimeout(() => { this.programmaticMove = false; }, 350);
  }

  zoomOut() {
    if (!this.map) return;
    this.programmaticMove = true;
    this.map.zoomOut(1);
    setTimeout(() => { this.programmaticMove = false; }, 350);
  }

  invalidateSize() {
    if (this.map) {
      this.map.invalidateSize({ animate: false });
    }
  }

  /**
   * Visualizes a rejected GPS jump spike briefly on the map so testers see the filter in action
   */
  flashRejectedSpike({ rawLat, rawLon, filteredLat, filteredLon, riderName }) {
    const L = globalThis.L;
    if (!L || !this.map || !this.spikeGhostGroup) return;

    const line = L.polyline(
      [
        [filteredLat, filteredLon],
        [rawLat, rawLon]
      ],
      {
        color: '#ef4444',
        weight: 2,
        dashArray: '4 5',
        opacity: 0.75,
        interactive: false
      }
    ).addTo(this.spikeGhostGroup);

    const ghost = L.marker([rawLat, rawLon], {
      interactive: false,
      icon: L.divIcon({
        className: 'convoy-spike-ghost-wrap',
        html: `<div class="convoy-spike-ghost"><span>✕ GPS Sıçraması Filtrelendi (${escapeHtml(shortRiderName(riderName))})</span></div>`,
        iconSize: [190, 28],
        iconAnchor: [95, 14]
      })
    }).addTo(this.spikeGhostGroup);

    setTimeout(() => {
      try {
        this.spikeGhostGroup.removeLayer(line);
        this.spikeGhostGroup.removeLayer(ghost);
      } catch {}
    }, 3400);
  }

  renderSnapshot(snapshot) {
    const L = globalThis.L;
    if (!L || !this.map || !snapshot) return;
    this.latestSnapshot = snapshot;

    const activeIds = new Set();

    for (const rider of snapshot.allActiveRiders) {
      activeIds.add(rider.id);
      let node = this.riderNodes.get(rider.id);

      const sig = this._buildVisualSignature(rider);

      if (!node) {
        const marker = L.marker([rider.lat, rider.lon], {
          icon: this._createRiderDivIcon(rider),
          zIndexOffset: rider.isLeader ? 900 : rider.isTail ? 800 : rider.isSelf ? 700 : 400
        }).addTo(this.map);

        marker.on('click', () => {
          if (this.onRiderSelect) this.onRiderSelect(rider.id);
        });

        const accuracyCircle = L.circle([rider.lat, rider.lon], {
          radius: Math.max(4, rider.accuracy || 8),
          color: rider.isLeader ? '#ff6b1a' : rider.isTail ? '#ef4444' : '#10b981',
          weight: 1,
          opacity: 0.25,
          fillOpacity: 0.06,
          interactive: false
        }).addTo(this.map);

        node = {
          marker,
          accuracyCircle,
          curLat: rider.lat,
          curLon: rider.lon,
          targetLat: rider.lat,
          targetLon: rider.lon,
          lastSig: sig,
          data: rider
        };
        this.riderNodes.set(rider.id, node);
      } else {
        node.targetLat = rider.lat;
        node.targetLon = rider.lon;
        node.data = rider;

        // Snap immediately if teleported > 400m (e.g., simulation toggled on)
        if (
          Math.abs(node.curLat - rider.lat) > 0.004 ||
          Math.abs(node.curLon - rider.lon) > 0.004
        ) {
          node.curLat = rider.lat;
          node.curLon = rider.lon;
          node.marker.setLatLng([rider.lat, rider.lon]);
        }

        if (node.lastSig !== sig) {
          node.lastSig = sig;
          node.marker.setIcon(this._createRiderDivIcon(rider));
          node.marker.setZIndexOffset(
            rider.isLeader ? 900 : rider.isTail ? 800 : rider.isSelf ? 700 : 400
          );
        }

        node.accuracyCircle.setRadius(Math.max(4, rider.accuracy || 8));
        node.accuracyCircle.setStyle({
          color: rider.isLeader ? '#ff6b1a' : rider.isTail ? '#ef4444' : '#10b981'
        });
      }
    }

    // Remove riders who left or switched to PASİF
    for (const [id, node] of [...this.riderNodes.entries()]) {
      if (!activeIds.has(id)) {
        this.map.removeLayer(node.marker);
        this.map.removeLayer(node.accuracyCircle);
        this.riderNodes.delete(id);
      }
    }

    this._updateAxisDecorations(snapshot);
    this._applyCamera(snapshot, false);
  }

  _buildVisualSignature(r) {
    // Round heading to 5 deg & speed to 2 km/h so DOM icon only updates when meaningful
    const hBucket = Math.round((r.headingDeg || 0) / 5) * 5;
    return `${r.name}|${r.isLeader}|${r.isActingLeader}|${r.isTail}|${r.isSelf}|${r.rank}|${r.distanceText}|${r.speedKmh}|${hBucket}`;
  }

  _createRiderDivIcon(r) {
    const L = globalThis.L;
    let roleClass = 'member';
    let posClass = r.rank % 2 === 1 ? 'pos-left' : 'pos-right';
    let badgeText = `#${r.rank} · ${r.distanceText}`;
    let subText = `${shortRiderName(r.name)}${r.isSelf ? ' (Sen)' : ''}`;

    if (r.isLeader) {
      roleClass = 'leader';
      posClass = 'pos-top';
      badgeText = r.isActingLeader ? 'VEKİL LİDER' : 'LİDER · 0 m';
      subText = `${shortRiderName(r.name)}${r.isSelf ? ' (Sen)' : ''} · ${r.speedKmh} km/s`;
    } else if (r.isTail) {
      roleClass = 'tail';
      posClass = 'pos-bottom';
      badgeText = `EN GERİDE · ${r.distanceText}`;
      subText = `${shortRiderName(r.name)}${r.isSelf ? ' (Sen)' : ''} · ${r.speedKmh} km/s`;
    }

    const selfClass = r.isSelf ? 'is-self' : '';
    const showHeading = r.speedKmh >= 4;
    const rot = Math.round(r.headingDeg || 0);

    const html = `
      <div class="map-rider-pin ${roleClass} ${selfClass}">
        <div class="map-pin-callout ${posClass}">
          <span class="map-pin-role">${escapeHtml(badgeText)}</span>
          <span class="map-pin-name">${escapeHtml(subText)}</span>
        </div>
        <div class="map-pin-beacon-wrap">
          ${
            showHeading
              ? `<svg class="map-pin-heading" style="transform: rotate(${rot}deg)" width="38" height="38" viewBox="0 0 38 38" aria-hidden="true">
                  <path d="M19 2 L26 14 L19 11 L12 14 Z" fill="currentColor" />
                </svg>`
              : ''
          }
          <div class="map-pin-core">
            <span>${r.isLeader ? 'L' : r.rank}</span>
          </div>
        </div>
      </div>
    `;

    return L.divIcon({
      className: 'map-rider-div-icon',
      html,
      iconSize: [40, 40],
      iconAnchor: [20, 20]
    });
  }

  _updateAxisDecorations(snapshot) {
    const L = globalThis.L;
    if (!L || !this.map) return;

    const line = snapshot.convoyLine;
    if (!line) {
      this.axisHaloLine.setLatLngs([]);
      this.axisMainLine.setLatLngs([]);
      this.projectionLayerGroup.clearLayers();
      if (this.axisMidMarker) {
        this.map.removeLayer(this.axisMidMarker);
        this.axisMidMarker = null;
      }
      return;
    }

    const isDay = this.theme === 'day';
    let lineColor = isDay ? '#ea580c' : '#ff6b1a';
    if (line.spanStatus === 'warning') {
      lineColor = isDay ? '#dc2626' : '#ef4444';
    } else if (line.spanStatus === 'compact') {
      lineColor = isDay ? '#059669' : '#10b981';
    }

    this.axisHaloLine.setStyle({
      color: lineColor,
      weight: isDay ? 11 : 10,
      opacity: isDay ? 0.26 : 0.2
    });
    this.axisMainLine.setStyle({
      color: lineColor,
      weight: isDay ? 4 : 3.5,
      opacity: isDay ? 0.98 : 0.95
    });

    // Midpoint Span Badge on the Leader <-> En Gerideki line
    const midHtml = `
      <div class="map-axis-span-pill ${line.spanStatus}">
        <span class="axis-pill-title">HAT</span>
        <span class="axis-pill-val">${escapeHtml(line.spanText)}</span>
      </div>
    `;

    if (!this.axisMidMarker) {
      this.axisMidMarker = L.marker([line.midLat, line.midLon], {
        interactive: false,
        zIndexOffset: 620,
        icon: L.divIcon({
          className: 'map-axis-span-wrap',
          html: midHtml,
          iconSize: [96, 28],
          iconAnchor: [106, 14]
        })
      }).addTo(this.map);
    } else {
      this.axisMidMarker.setIcon(
        L.divIcon({
          className: 'map-axis-span-wrap',
          html: midHtml,
          iconSize: [96, 28],
          iconAnchor: [106, 14]
        })
      );
    }
  }

  _startAnimationLoop() {
    const step = () => {
      this._interpolateFrame();
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  _interpolateFrame() {
    const L = globalThis.L;
    if (!L || !this.map) return;

    const alpha = 0.18;
    for (const node of this.riderNodes.values()) {
      const dLat = node.targetLat - node.curLat;
      const dLon = node.targetLon - node.curLon;
      if (Math.abs(dLat) > 1e-7 || Math.abs(dLon) > 1e-7) {
        node.curLat += dLat * alpha;
        node.curLon += dLon * alpha;
        node.marker.setLatLng([node.curLat, node.curLon]);
        node.accuracyCircle.setLatLng([node.curLat, node.curLon]);
      }
    }

    // Keep Leader <-> En Gerideki line smoothly attached to interpolated pins
    const snap = this.latestSnapshot;
    if (snap && snap.convoyLine) {
      const leaderNode = this.riderNodes.get(snap.convoyLine.leader.id);
      const tailNode = this.riderNodes.get(snap.convoyLine.tail.id);
      if (leaderNode && tailNode) {
        const aLat = leaderNode.curLat;
        const aLon = leaderNode.curLon;
        const bLat = tailNode.curLat;
        const bLon = tailNode.curLon;

        const pts = [
          [aLat, aLon],
          [bLat, bLon]
        ];
        this.axisHaloLine.setLatLngs(pts);
        this.axisMainLine.setLatLngs(pts);

        if (this.axisMidMarker) {
          // Place span pill at 84% toward Tail on the open left side of the line
          this.axisMidMarker.setLatLng([aLat * 0.16 + bLat * 0.84, aLon * 0.16 + bLon * 0.84]);
        }

        // Update perpendicular projection connectors for intermediate riders
        const isDay = this.theme === 'day';
        const tickColor = isDay ? '#059669' : '#10b981';
        this.projectionLayerGroup.clearLayers();
        for (const p of snap.participants) {
          if (p.isTail) continue;
          const rNode = this.riderNodes.get(p.id);
          if (!rNode) continue;
          const proj = projectPointOnSegment(
            rNode.curLat,
            rNode.curLon,
            aLat,
            aLon,
            bLat,
            bLon
          );
          if (proj.crossTrackM > 3 && proj.crossTrackM < 1500) {
            L.polyline(
              [
                [rNode.curLat, rNode.curLon],
                [proj.projLat, proj.projLon]
              ],
              {
                color: tickColor,
                weight: isDay ? 2 : 1.5,
                opacity: isDay ? 0.62 : 0.45,
                dashArray: '3 4',
                interactive: false
              }
            ).addTo(this.projectionLayerGroup);
          }
          L.circleMarker([proj.projLat, proj.projLon], {
            radius: 3.5,
            color: isDay ? '#ffffff' : '#0b0d10',
            weight: 1.5,
            fillColor: tickColor,
            fillOpacity: 0.95,
            interactive: false
          }).addTo(this.projectionLayerGroup);
        }
      }
    }
  }

  _applyCamera(snapshot, force = false) {
    const L = globalThis.L;
    if (!L || !this.map || this.cameraMode === 'free') return;

    const now = Date.now();
    if (!force && now - this.lastAutoFitAt < 1800) return;

    const active = snapshot.allActiveRiders;
    if (!active || active.length === 0) return;

    this.lastAutoFitAt = now;
    this.programmaticMove = true;

    if (this.cameraMode === 'leader' && snapshot.leader) {
      this.map.panTo([snapshot.leader.lat, snapshot.leader.lon], { animate: true, duration: 0.5 });
    } else if (this.cameraMode === 'self') {
      const selfRider = active.find((r) => r.isSelf) || snapshot.leader;
      if (selfRider) {
        this.map.panTo([selfRider.lat, selfRider.lon], { animate: true, duration: 0.5 });
      }
    } else {
      // 'convoy' mode: frame Leader through En Gerideki + all active riders with HUD-safe padding
      if (active.length === 1) {
        this.map.setView([active[0].lat, active[0].lon], force ? 15.5 : Math.max(this.map.getZoom(), 15), {
          animate: true
        });
      } else {
        const bounds = L.latLngBounds(active.map((r) => [r.lat, r.lon]));
        this.map.fitBounds(bounds, {
          paddingTopLeft: [68, 92],
          paddingBottomRight: [68, 92],
          maxZoom: 16.5,
          animate: true,
          duration: 0.55
        });
      }
    }

    setTimeout(() => {
      this.programmaticMove = false;
    }, 650);
  }

  destroy() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.map) {
      this.map.remove();
      this.map = null;
    }
  }
}
