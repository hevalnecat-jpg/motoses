/**
 * MotoSes Phase 2 — 4-Stage Motorcycle GNSS Filter (`MotoGpsFilter`)
 *
 * Specifically engineered for smartphone GPS on motorcycles (iPhone Safari & Android Chrome):
 * 1. Accuracy Gate: Rejects coarse cellular/Wi-Fi jumps once satellite GNSS lock is established,
 *    and snaps cleanly when cold-start accuracy improves sharply.
 * 2. Kinematic Multipath Spike Gate: Rejects impossible single-sample GPS jumps (canyons, bridges,
 *    tall buildings) while automatically re-acquiring after 3 consistent samples (tunnel exit).
 * 3. 2D Local Tangent Plane (ENU) Constant-Velocity Kalman Filter ([east, north, vEast, vNorth]):
 *    Smooths noisy 1 Hz mobile fixes using physical motorcycle acceleration covariance.
 * 4. Zero-Velocity Update (ZUPT) Stationary Clamp: Eliminates "spiderweb" meter drift at red lights.
 * 5. Short-Horizon Velocity Extrapolation (`predictAt`): Eliminates false distance oscillation
 *    caused by asynchronous 1 Hz packet arrival times at highway speeds.
 */

import {
  isValidCoord,
  geodesicDistance,
  geodesicBearing,
  latLonToEnu,
  enuToLatLon
} from './geodesy.js';

const MAX_MOTO_SPEED_MPS = 68; // ~245 km/h physical ceiling for outlier detection
const ACCEL_NOISE_SIGMA = 2.6; // m/s^2 motorcycle acceleration process noise
const OUTLIER_RELOCK_COUNT = 3; // Consecutive consistent fixes required to confirm post-tunnel jump

export class MotoGpsFilter {
  constructor(options = {}) {
    this.sigmaAccel = options.sigmaAccel ?? ACCEL_NOISE_SIGMA;
    this.maxAccuracyM = options.maxAccuracyM ?? 140;
    this.provisionalMaxAccuracyM = options.provisionalMaxAccuracyM ?? 600;
    this.reset();
  }

  reset() {
    this.initialized = false;
    this.refLat = 0;
    this.refLon = 0;

    // State vector x = [e, n, ve, vn] in local ENU meters & m/s
    this.x = [0, 0, 0, 0];
    // 4x4 covariance matrix P (row-major 16 floats)
    this.P = new Float64Array(16);

    this.lastTs = 0;
    this.lastAccuracy = 999;
    this.bestAccuracy = 999;
    this.headingDeg = 0;
    this.speedMps = 0;

    // Stationary anchor for ZUPT anti-wander at stops
    this.stationaryAnchor = null;

    // Multipath spike rejection & tunnel recovery buffer
    this.outlierBuffer = [];

    // Diagnostic counters
    this.stats = {
      acceptedSamples: 0,
      rejectedSpikes: 0,
      rejectedLowAccuracy: 0,
      tunnelRelocks: 0
    };
  }

  /**
   * Ingest a raw GNSS sample and return smoothed state snapshot.
   * @param {Object} sample
   * @param {number} sample.lat
   * @param {number} sample.lon
   * @param {number} [sample.accuracy=12] - 1-sigma horizontal accuracy in meters
   * @param {number|null} [sample.speed=null] - Doppler speed in m/s if available
   * @param {number|null} [sample.heading=null] - Course in degrees [0,360) if available
   * @param {number} [sample.ts=Date.now()] - Epoch timestamp in ms
   */
  pushSample(sample) {
    if (!sample || !isValidCoord(sample.lat, sample.lon)) {
      return this.getCurrentState();
    }

    const lat = sample.lat;
    const lon = sample.lon;
    const accuracy = Number.isFinite(sample.accuracy) && sample.accuracy > 0 ? sample.accuracy : 12;
    const ts = Number.isFinite(sample.ts) && sample.ts > 0 ? sample.ts : Date.now();
    const rawSpeed =
      typeof sample.speed === 'number' && Number.isFinite(sample.speed) && sample.speed >= 0
        ? sample.speed
        : null;
    const rawHeading =
      typeof sample.heading === 'number' && Number.isFinite(sample.heading) && sample.heading >= 0
        ? ((sample.heading % 360) + 360) % 360
        : null;

    // ---------- 1. Cold-Start Initialization ----------
    if (!this.initialized) {
      if (accuracy > this.provisionalMaxAccuracyM) {
        this.stats.rejectedLowAccuracy++;
        return null;
      }
      this._initAt(lat, lon, accuracy, rawSpeed, rawHeading, ts);
      this.stats.acceptedSamples++;
      return this.getCurrentState({ spikeRejected: false, rawLat: lat, rawLon: lon });
    }

    const dtRaw = (ts - this.lastTs) / 1000;
    if (dtRaw <= 0.02) {
      // Duplicate timestamp frame
      return this.getCurrentState({ spikeRejected: false, rawLat: lat, rawLon: lon });
    }
    const dt = Math.min(dtRaw, 30);

    // ---------- 2. Accuracy Gate ----------
    // If we already had a crisp GNSS satellite fix (<= 30 m), ignore sudden cellular fallback (> 140 m)
    // unless satellite signal has been absent for over 12 seconds.
    const dynamicAccLimit = Math.max(this.maxAccuracyM, this.bestAccuracy * 4.5);
    if (this.bestAccuracy <= 30 && accuracy > dynamicAccLimit && dtRaw < 12) {
      this.stats.rejectedLowAccuracy++;
      return this.getCurrentState({
        spikeRejected: true,
        rejectionReason: 'low-accuracy',
        rawLat: lat,
        rawLon: lon
      });
    }

    // Cold-start snap: if initial fix was coarse Wi-Fi (> 80 m) and satellite lock (< 25 m) just arrived
    if (this.lastAccuracy > 80 && accuracy < 25 && this.stats.acceptedSamples <= 3) {
      this._initAt(lat, lon, accuracy, rawSpeed, rawHeading, ts);
      this.stats.acceptedSamples++;
      return this.getCurrentState({ spikeRejected: false, rawLat: lat, rawLon: lon });
    }

    // Recenter local tangent plane if rider has traveled > 8 km from reference origin
    const curLatLon = enuToLatLon(this.x[0], this.x[1], this.refLat, this.refLon);
    if (geodesicDistance(curLatLon.lat, curLatLon.lon, this.refLat, this.refLon) > 8000) {
      this.refLat = curLatLon.lat;
      this.refLon = curLatLon.lon;
      this.x[0] = 0;
      this.x[1] = 0;
    }

    // ---------- 3. Kinematic Plausibility / Multipath Spike Gate ----------
    const stepDistM = geodesicDistance(curLatLon.lat, curLatLon.lon, lat, lon);
    const impliedSpeedMps = stepDistM / Math.max(0.25, dtRaw);
    const uncertaintyAllowanceMps = (1.65 * (accuracy + this.lastAccuracy)) / Math.max(0.8, dtRaw);
    const maxPlausibleSpeed = MAX_MOTO_SPEED_MPS + uncertaintyAllowanceMps;

    const isKinematicSpike =
      stepDistM > Math.max(35, 2.2 * accuracy) && impliedSpeedMps > maxPlausibleSpeed;

    if (isKinematicSpike) {
      this.outlierBuffer.push({ lat, lon, accuracy, rawSpeed, rawHeading, ts });

      // Check if OUTLIER_RELOCK_COUNT consecutive samples agree with each other (post-tunnel exit!)
      if (this.outlierBuffer.length >= OUTLIER_RELOCK_COUNT) {
        const prevOutlier = this.outlierBuffer[this.outlierBuffer.length - 2];
        const prevToCurrDist = geodesicDistance(prevOutlier.lat, prevOutlier.lon, lat, lon);
        const prevToCurrDt = Math.max(0.25, (ts - prevOutlier.ts) / 1000);
        if (prevToCurrDist / prevToCurrDt <= MAX_MOTO_SPEED_MPS * 1.25) {
          // Confirmed genuine relocation (e.g., exited long highway tunnel)
          this._initAt(lat, lon, accuracy, rawSpeed, rawHeading, ts);
          this.stats.tunnelRelocks++;
          this.stats.acceptedSamples++;
          return this.getCurrentState({ spikeRejected: false, rawLat: lat, rawLon: lon });
        }
      }

      this.stats.rejectedSpikes++;
      return this.getCurrentState({
        spikeRejected: true,
        rejectionReason: 'multipath-spike',
        rawLat: lat,
        rawLon: lon
      });
    }

    // Valid kinematic measurement -> clear outlier buffer
    this.outlierBuffer.length = 0;

    // ---------- 4. Stationary Zero-Velocity Clamp (ZUPT) ----------
    const estCurrentSpeed = rawSpeed !== null ? rawSpeed : Math.hypot(this.x[2], this.x[3]);
    if (estCurrentSpeed < 0.85) {
      if (!this.stationaryAnchor) {
        this.stationaryAnchor = { lat: curLatLon.lat, lon: curLatLon.lon };
      }
      const driftFromAnchor = geodesicDistance(
        this.stationaryAnchor.lat,
        this.stationaryAnchor.lon,
        lat,
        lon
      );
      const deadbandM = Math.max(4.5, accuracy * 0.75);

      if (driftFromAnchor < deadbandM && (rawSpeed === null || rawSpeed < 0.85)) {
        // Clamp velocity to zero and gently pull anchor by tiny 6% to prevent frozen offset
        const measEnu = latLonToEnu(lat, lon, this.refLat, this.refLon);
        this.x[0] = this.x[0] * 0.94 + measEnu.east * 0.06;
        this.x[1] = this.x[1] * 0.94 + measEnu.north * 0.06;
        this.x[2] = 0;
        this.x[3] = 0;
        this.speedMps = 0;
        this.lastTs = ts;
        this.lastAccuracy = accuracy;
        this.bestAccuracy = Math.min(this.bestAccuracy, accuracy);
        this.stats.acceptedSamples++;
        return this.getCurrentState({ spikeRejected: false, rawLat: lat, rawLon: lon });
      }
    }
    this.stationaryAnchor = null;

    // ---------- 5. 2D ENU Constant-Velocity Kalman Predict + Update ----------
    this._kalmanPredict(dt);

    const measEnu = latLonToEnu(lat, lon, this.refLat, this.refLon);
    const sigmaMeas = Math.max(2.2, accuracy * 0.65);
    this._kalmanUpdatePosition(measEnu.east, measEnu.north, sigmaMeas * sigmaMeas);

    // Blend native GNSS Doppler velocity when provided by iOS/Android chipset
    if (rawSpeed !== null) {
      let courseRad = null;
      if (rawHeading !== null && rawSpeed >= 1.2) {
        courseRad = rawHeading * (Math.PI / 180);
      } else if (Math.hypot(this.x[2], this.x[3]) > 0.8) {
        courseRad = Math.atan2(this.x[2], this.x[3]);
      }
      if (courseRad !== null) {
        const dopplerVe = rawSpeed * Math.sin(courseRad);
        const dopplerVn = rawSpeed * Math.cos(courseRad);
        this.x[2] = this.x[2] * 0.55 + dopplerVe * 0.45;
        this.x[3] = this.x[3] * 0.55 + dopplerVn * 0.45;
      }
    }

    const filteredSpeed = Math.hypot(this.x[2], this.x[3]);
    this.speedMps = filteredSpeed < 0.45 ? 0 : filteredSpeed;

    if (this.speedMps >= 1.0) {
      if (rawHeading !== null && rawSpeed !== null && rawSpeed >= 1.5) {
        this.headingDeg = rawHeading;
      } else {
        this.headingDeg = ((Math.atan2(this.x[2], this.x[3]) * 180) / Math.PI + 360) % 360;
      }
    } else if (stepDistM >= 3.0) {
      this.headingDeg = geodesicBearing(curLatLon.lat, curLatLon.lon, lat, lon);
    }

    this.lastTs = ts;
    this.lastAccuracy = accuracy;
    this.bestAccuracy = Math.min(this.bestAccuracy, accuracy);
    this.stats.acceptedSamples++;

    return this.getCurrentState({ spikeRejected: false, rawLat: lat, rawLon: lon });
  }

  /**
   * Extrapolates rider's filtered state forward to `targetTs` (clamped <= 2.2s)
   * so asynchronous 1 Hz packets from multiple riders align to the exact same instant!
   */
  predictAt(targetTs = Date.now()) {
    if (!this.initialized) return null;
    const elapsedSec = Math.max(0, (targetTs - this.lastTs) / 1000);
    // Within normal 1 Hz GNSS cadence (<= 1.35s), project at full velocity for zero async skew;
    // beyond 1.35s, taper smoothly up to a 2.5s ceiling so lost riders never drift endlessly.
    let effectiveDt = 0;
    if (elapsedSec <= 1.35) {
      effectiveDt = elapsedSec;
    } else {
      const extra = Math.min(2.5, elapsedSec - 1.35);
      effectiveDt = 1.35 + extra * Math.exp(-0.55 * extra);
    }

    const predEast = this.x[0] + this.x[2] * effectiveDt;
    const predNorth = this.x[1] + this.x[3] * effectiveDt;
    const { lat, lon } = enuToLatLon(predEast, predNorth, this.refLat, this.refLon);

    return {
      lat,
      lon,
      speedMps: elapsedSec > 8 ? 0 : this.speedMps,
      speedKmh: elapsedSec > 8 ? 0 : Math.round(this.speedMps * 3.6),
      headingDeg: this.headingDeg,
      accuracy: Math.round(this.lastAccuracy),
      quality: this._qualityLabel(this.lastAccuracy),
      sampleTs: this.lastTs,
      ageMs: Math.max(0, targetTs - this.lastTs)
    };
  }

  getCurrentState(extra = {}) {
    if (!this.initialized) return null;
    const { lat, lon } = enuToLatLon(this.x[0], this.x[1], this.refLat, this.refLon);
    return {
      lat,
      lon,
      ve: this.x[2],
      vn: this.x[3],
      speedMps: this.speedMps,
      speedKmh: Math.round(this.speedMps * 3.6),
      headingDeg: this.headingDeg,
      accuracy: Math.round(this.lastAccuracy),
      quality: this._qualityLabel(this.lastAccuracy),
      ts: this.lastTs,
      stats: { ...this.stats },
      ...extra
    };
  }

  _qualityLabel(acc) {
    if (acc <= 12) return 'high'; // Hassas Uydu
    if (acc <= 35) return 'medium'; // İyi
    return 'low'; // Zayıf Sinyal
  }

  _initAt(lat, lon, accuracy, rawSpeed, rawHeading, ts) {
    this.initialized = true;
    this.refLat = lat;
    this.refLon = lon;
    const initSpeed = rawSpeed !== null ? rawSpeed : 0;
    const initHeading = rawHeading !== null ? rawHeading : 0;
    const rad = initHeading * (Math.PI / 180);

    this.x[0] = 0;
    this.x[1] = 0;
    this.x[2] = initSpeed * Math.sin(rad);
    this.x[3] = initSpeed * Math.cos(rad);

    const posVar = Math.max(9, accuracy * accuracy);
    const velVar = 25;
    this.P.fill(0);
    this.P[0] = posVar; // P(0,0)
    this.P[5] = posVar; // P(1,1)
    this.P[10] = velVar; // P(2,2)
    this.P[15] = velVar; // P(3,3)

    this.lastTs = ts;
    this.lastAccuracy = accuracy;
    this.bestAccuracy = Math.min(this.bestAccuracy, accuracy);
    this.speedMps = initSpeed;
    this.headingDeg = initHeading;
    this.stationaryAnchor = initSpeed < 0.8 ? { lat, lon } : null;
    this.outlierBuffer.length = 0;
  }

  _kalmanPredict(dt) {
    // State transition x = F * x
    this.x[0] += this.x[2] * dt;
    this.x[1] += this.x[3] * dt;

    // Covariance P = F * P * F^T + Q
    // Since x_east/v_east (indices 0,2) and x_north/v_north (indices 1,3) are decoupled 1D kinematics:
    const q = this.sigmaAccel * this.sigmaAccel;
    const dt2 = dt * dt;
    const dt3 = (dt2 * dt) / 2;
    const dt4 = (dt2 * dt2) / 4;

    // East block (0, 2)
    const p00 = this.P[0];
    const p02 = this.P[2];
    const p20 = this.P[8];
    const p22 = this.P[10];
    this.P[0] = p00 + dt * (p20 + p02) + dt2 * p22 + dt4 * q;
    this.P[2] = p02 + dt * p22 + dt3 * q;
    this.P[8] = p20 + dt * p22 + dt3 * q;
    this.P[10] = p22 + dt2 * q;

    // North block (1, 3)
    const p11 = this.P[5];
    const p13 = this.P[7];
    const p31 = this.P[13];
    const p33 = this.P[15];
    this.P[5] = p11 + dt * (p31 + p13) + dt2 * p33 + dt4 * q;
    this.P[7] = p13 + dt * p33 + dt3 * q;
    this.P[13] = p31 + dt * p33 + dt3 * q;
    this.P[15] = p33 + dt2 * q;
  }

  _kalmanUpdatePosition(measEast, measNorth, rVar) {
    // East update (indices 0, 2)
    const yE = measEast - this.x[0];
    const sE = this.P[0] + rVar;
    const k0E = this.P[0] / sE;
    const k2E = this.P[8] / sE;

    this.x[0] += k0E * yE;
    this.x[2] += k2E * yE;

    const p00 = this.P[0];
    const p02 = this.P[2];
    const p20 = this.P[8];
    const p22 = this.P[10];
    this.P[0] = (1 - k0E) * p00;
    this.P[2] = (1 - k0E) * p02;
    this.P[8] = p20 - k2E * p00;
    this.P[10] = p22 - k2E * p02;

    // North update (indices 1, 3)
    const yN = measNorth - this.x[1];
    const sN = this.P[5] + rVar;
    const k1N = this.P[5] / sN;
    const k3N = this.P[13] / sN;

    this.x[1] += k1N * yN;
    this.x[3] += k3N * yN;

    const p11 = this.P[5];
    const p13 = this.P[7];
    const p31 = this.P[13];
    const p33 = this.P[15];
    this.P[5] = (1 - k1N) * p11;
    this.P[7] = (1 - k1N) * p13;
    this.P[13] = p31 - k3N * p11;
    this.P[15] = p33 - k3N * p13;
  }
}
