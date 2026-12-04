/**
 * MotoSes Phase 2 — Interactive Multi-Rider Convoy & GPS Spike Simulator (`ConvoySimulator`)
 *
 * Allows instant testing of all Phase 2 capabilities even while stationary at home:
 * - Scenic curved motorcycle road trajectory (anchored at user's real GPS if available, or İstanbul Sarıyer-Kilyos route)
 * - 5 virtual riders + Self (6-bike convoy) with realistic 100m / 150m / 240m / 360m / 600m formation
 * - Live scenarios:
 *   1. `normal`: Standard cruising formation (~82 km/h) with realistic ±3.5m GNSS noise
 *   2. `overtake`: Dynamic tail swap (farthest rider speeds up & overtakes; proves zero fixed "artçı" role!)
 *   3. `spike`: Fires a violent +135m multipath GPS jump spike to verify Kalman/Outlier rejection
 *   4. `stretch`: Last rider drops back > 1.25 km to trigger Convoy Split Warning on the Leader <-> Tail line
 */

import { enuToLatLon, geodesicBearing } from './geodesy.js';

const DEFAULT_ORIGIN = {
  lat: 41.1745, // İstanbul Sarıyer — Kuzey Ormanları / Kilyos virajlı sürüş rotası
  lon: 29.0385
};

const VIRTUAL_RIDERS = [
  { id: 'sim-r1', name: 'Burak · XMAX 250', baseLagM: 102 },
  { id: 'sim-r2', name: 'Emre · Tenere 700', baseLagM: 154 },
  { id: 'sim-r3', name: 'Zeynep · CB650R', baseLagM: 285 },
  { id: 'sim-r4', name: 'Can · MT-07', baseLagM: 420 },
  { id: 'sim-r5', name: 'Mert · Africa Twin', baseLagM: 615 }
];

export class ConvoySimulator {
  constructor(convoyEngine, options = {}) {
    this.engine = convoyEngine;
    this.onSpikeEvent = options.onSpikeEvent || null;
    this.active = false;
    this.scenario = 'normal';
    this.timer = null;

    this.originLat = DEFAULT_ORIGIN.lat;
    this.originLon = DEFAULT_ORIGIN.lon;
    this.driveSelfToo = true;

    this.leadDistM = 800; // Start 800m along curve so trailing riders at -600m are at +200m
    this.cruiseSpeedMps = 22.8; // ~82 km/h
    this.riderOffsetsM = new Map();
    this.pendingSpikeCount = 0;
    this.lastTickAt = 0;
  }

  /**
   * Parametric winding coastal/forest road in ENU meters relative to origin:
   * Gentle highway curves heading North-East so the Leader <-> Tail line and road geometry look authentic.
   */
  _pointAlongRoad(sMeters) {
    const east = sMeters * 0.68 + 42 * Math.sin(sMeters / 360);
    const north = sMeters * 0.73 + 36 * Math.cos(sMeters / 420);
    return enuToLatLon(east, north, this.originLat, this.originLon);
  }

  _roadPose(sMeters) {
    const p1 = this._pointAlongRoad(sMeters);
    const p2 = this._pointAlongRoad(sMeters + 4);
    const heading = geodesicBearing(p1.lat, p1.lon, p2.lat, p2.lon);
    return { lat: p1.lat, lon: p1.lon, heading };
  }

  start({ anchorLat, anchorLon, driveSelfToo = true } = {}) {
    if (this.active) this.stop();
    this.active = true;
    this.scenario = 'normal';
    this.driveSelfToo = driveSelfToo;

    if (typeof anchorLat === 'number' && typeof anchorLon === 'number') {
      this.originLat = anchorLat;
      this.originLon = anchorLon;
    } else {
      this.originLat = DEFAULT_ORIGIN.lat;
      this.originLon = DEFAULT_ORIGIN.lon;
    }

    this.leadDistM = 950;
    this.riderOffsetsM.clear();

    const baseJoin = Date.now() - 60000;
    // Ensure Self is earliest leader when driving self in standalone demo
    if (this.driveSelfToo) {
      const selfEntry = this.engine.riders.get(this.engine.selfId);
      if (selfEntry) {
        selfEntry.joinedAt = baseJoin - 10000;
        selfEntry.trackingActive = true;
      }
      this.engine.setLeaderId(this.engine.selfId);
    }

    VIRTUAL_RIDERS.forEach((vr, idx) => {
      this.riderOffsetsM.set(vr.id, vr.baseLagM);
      this.engine.upsertRider({
        id: vr.id,
        name: vr.name,
        isSelf: false,
        isSimulated: true,
        joinedAt: baseJoin + idx * 1000,
        trackingActive: true
      });
    });

    this.lastTickAt = Date.now();
    // Warm up 2 quick frames so Kalman filters settle immediately
    this._step(0.5, false);
    this._step(0.5, false);

    this.timer = setInterval(() => {
      const now = Date.now();
      const dt = Math.min(2.0, Math.max(0.2, (now - this.lastTickAt) / 1000));
      this.lastTickAt = now;
      this._step(dt, true);
    }, 900);
  }

  setScenario(scenario) {
    this.scenario = scenario;
    if (scenario === 'spike') {
      this.pendingSpikeCount = 2; // Inject 2 consecutive violent multipath frames (<3, so Kalman rejects both!)
      this._step(0.4, true);
    }
  }

  triggerManualSpike() {
    this.pendingSpikeCount = 2;
    this._step(0.35, true);
  }

  stop() {
    this.active = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.engine.clearSimulatedRiders();
  }

  _step(dt, addRealisticNoise = true) {
    if (!this.active) return;
    const now = Date.now();
    this.leadDistM += this.cruiseSpeedMps * dt;

    // 1. Update Self along road if Self doesn't have an external real hardware GPS feed
    if (this.driveSelfToo) {
      const selfPose = this._roadPose(this.leadDistM);
      const jitterE = addRealisticNoise ? (Math.random() - 0.5) * 2.4 : 0;
      const jitterN = addRealisticNoise ? (Math.random() - 0.5) * 2.4 : 0;
      const noisySelf = enuToLatLon(jitterE, jitterN, selfPose.lat, selfPose.lon);
      this.engine.ingestGps(this.engine.selfId, {
        lat: noisySelf.lat,
        lon: noisySelf.lon,
        accuracy: 5,
        speed: this.cruiseSpeedMps,
        heading: selfPose.heading,
        ts: now
      });
    }

    // Determine reference point if Self is real-world hardware GPS
    const leaderSnap = this.engine.riders.get(this.engine.leaderId);
    const useExternalLeader = !this.driveSelfToo && leaderSnap && leaderSnap.lastFiltered;

    // 2. Evolve virtual riders' target lags according to active scenario
    for (const vr of VIRTUAL_RIDERS) {
      let targetLag = vr.baseLagM;
      if (this.scenario === 'overtake') {
        // Mert (normally 600m tail) accelerates up to 210m, while Can (380m) drops back to 630m -> dynamic tail swap!
        if (vr.id === 'sim-r5') targetLag = 210;
        if (vr.id === 'sim-r4') targetLag = 635;
      } else if (this.scenario === 'stretch') {
        // Tail rider falls far behind (> 1.32 km) triggering Convoy Split Warning
        if (vr.id === 'sim-r5') targetLag = 1340;
        if (vr.id === 'sim-r4') targetLag = 680;
      }

      const prevLag = this.riderOffsetsM.get(vr.id) ?? vr.baseLagM;
      const maxDelta = 16 * dt; // Smooth physical acceleration/deceleration
      const diff = targetLag - prevLag;
      const nextLag =
        Math.abs(diff) <= maxDelta ? targetLag : prevLag + Math.sign(diff) * maxDelta;
      this.riderOffsetsM.set(vr.id, nextLag);

      const relSpeed = this.cruiseSpeedMps - (nextLag - prevLag) / Math.max(0.2, dt);

      let lat;
      let lon;
      let heading;

      if (useExternalLeader) {
        // Place behind real-world leader along opposite of leader's heading
        const lState = leaderSnap.lastFiltered;
        const backRad = (((lState.headingDeg || 45) + 180) % 360) * (Math.PI / 180);
        const lateralWiggle = Math.sin(this.leadDistM / 90 + nextLag) * 6;
        const p = enuToLatLon(
          Math.sin(backRad) * nextLag + lateralWiggle,
          Math.cos(backRad) * nextLag,
          lState.lat,
          lState.lon
        );
        lat = p.lat;
        lon = p.lon;
        heading = lState.headingDeg || 45;
      } else {
        const pose = this._roadPose(this.leadDistM - nextLag);
        lat = pose.lat;
        lon = pose.lon;
        heading = pose.heading;
      }

      // Add realistic ±3m GNSS noise
      let noiseE = addRealisticNoise ? (Math.random() - 0.5) * 3.2 : 0;
      let noiseN = addRealisticNoise ? (Math.random() - 0.5) * 3.2 : 0;
      let accuracy = 6 + Math.random() * 3;
      let injectedSpike = false;

      // Inject violent +135m multipath jump on Can (sim-r4) when spike test is active
      if (vr.id === 'sim-r4' && this.pendingSpikeCount > 0) {
        noiseE += 105;
        noiseN -= 92;
        injectedSpike = true;
        this.pendingSpikeCount--;
        if (this.pendingSpikeCount === 0 && this.scenario === 'spike') {
          this.scenario = 'normal';
        }
      }

      const samplePos = enuToLatLon(noiseE, noiseN, lat, lon);
      const res = this.engine.ingestGps(vr.id, {
        lat: samplePos.lat,
        lon: samplePos.lon,
        accuracy,
        speed: Math.max(0, relSpeed),
        heading,
        ts: now
      });

      if (injectedSpike && this.onSpikeEvent) {
        this.onSpikeEvent({
          riderId: vr.id,
          riderName: vr.name,
          rawLat: samplePos.lat,
          rawLon: samplePos.lon,
          filteredLat: res ? res.lat : lat,
          filteredLon: res ? res.lon : lon,
          rejected: Boolean(res && res.spikeRejected)
        });
      }
    }
  }
}
