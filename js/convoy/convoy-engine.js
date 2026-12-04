/**
 * MotoSes Phase 2 — Pure Convoy State & Geometry Engine (`ConvoyEngine`)
 *
 * Responsibilities:
 * - Manages Active / Passive location tracking states per rider
 * - Runs per-rider 4-stage GNSS Kalman & spike filtering (`MotoGpsFilter`)
 * - Synchronizes multi-rider positions to a common timestamp (`nowTs`) to eliminate async packet jitter
 * - Dynamically identifies Sürüş Lideri and En Gerideki Kişi (farthest active rider from Leader, zero fixed tail role)
 * - Computes exact WGS-84 Vincenty geodesic distances & projections along the Leader <-> Tail line
 */

import {
  geodesicDistance,
  geodesicBearing,
  projectPointOnSegment,
  formatDistanceTr,
  isValidCoord
} from './geodesy.js';
import { MotoGpsFilter } from './gps-filter.js';

const STALE_FIX_MS = 30000; // Mark GPS signal stale if no update for 30s

export class ConvoyEngine {
  constructor(options = {}) {
    this.onChange = options.onChange || null;
    this.selfId = options.selfId || 'self';
    this.leaderId = options.leaderId || this.selfId;

    // id -> RiderEntry
    this.riders = new Map();
  }

  setSelfIdentity({ id, name, joinedAt = Date.now(), trackingActive = true }) {
    const prevId = this.selfId;
    if (prevId && prevId !== id && this.riders.has(prevId)) {
      const existing = this.riders.get(prevId);
      this.riders.delete(prevId);
      existing.id = id;
      existing.isSelf = true;
      if (name) existing.name = name;
      this.riders.set(id, existing);
      if (this.leaderId === prevId) this.leaderId = id;
    }
    this.selfId = id;
    this.upsertRider({
      id,
      name: name || 'Sürücü',
      isSelf: true,
      joinedAt,
      trackingActive
    });
  }

  setLeaderId(leaderId) {
    if (!leaderId) return;
    this.leaderId = leaderId;
    this._emit();
  }

  upsertRider({
    id,
    name,
    isSelf = false,
     isSimulated = false,
    joinedAt = Date.now(),
    trackingActive = true
  }) {
    if (!id) return null;
    let entry = this.riders.get(id);
    if (!entry) {
      entry = {
        id,
        name: name || 'Sürücü',
        isSelf: Boolean(isSelf),
        isSimulated: Boolean(isSimulated),
        joinedAt: Number.isFinite(joinedAt) ? joinedAt : Date.now(),
        trackingActive: trackingActive !== false,
        filter: new MotoGpsFilter(),
        lastRawSample: null,
        lastFiltered: null,
        smoothDistM: null,
        lastPacketAt: Date.now()
      };
      this.riders.set(id, entry);
    } else {
      if (name) entry.name = name;
      if (typeof isSelf === 'boolean') entry.isSelf = isSelf;
      if (typeof isSimulated === 'boolean') entry.isSimulated = isSimulated;
      if (Number.isFinite(joinedAt) && joinedAt > 0) entry.joinedAt = joinedAt;
      if (typeof trackingActive === 'boolean' && entry.trackingActive !== trackingActive) {
        entry.trackingActive = trackingActive;
        if (!trackingActive) {
          entry.filter.reset();
          entry.lastRawSample = null;
          entry.lastFiltered = null;
          entry.smoothDistM = null;
        }
      }
      entry.lastPacketAt = Date.now();
    }
    this._emit();
    return entry;
  }

  setRiderTrackingActive(id, active) {
    const entry = this.riders.get(id);
    if (!entry) return;
    const next = Boolean(active);
    if (entry.trackingActive === next) return;
    entry.trackingActive = next;
    if (!next) {
      entry.filter.reset();
      entry.lastRawSample = null;
      entry.lastFiltered = null;
      entry.smoothDistM = null;
    }
    entry.lastPacketAt = Date.now();
    this._emit();
  }

  removeRider(id) {
    if (!this.riders.has(id)) return;
    this.riders.delete(id);
    if (this.leaderId === id) {
      this.leaderId = this._electDeterministicLeaderId();
    }
    this._emit();
  }

  clearSimulatedRiders() {
    let changed = false;
    for (const [id, entry] of [...this.riders.entries()]) {
      if (entry.isSimulated) {
        this.riders.delete(id);
        changed = true;
      }
    }
    if (changed) {
      if (!this.riders.has(this.leaderId)) {
        this.leaderId = this._electDeterministicLeaderId();
      }
      this._emit();
    }
  }

  clearAll() {
    this.riders.clear();
    this._emit();
  }

  /**
   * Ingest raw or remote GPS fix for rider `id`.
   * Returns filtered state snapshot (or null if rider is passive / invalid).
   */
  ingestGps(id, sample) {
    let entry = this.riders.get(id);
    if (!entry) {
      entry = this.upsertRider({
        id,
        name: sample?.name || 'Sürücü',
        trackingActive: true
      });
    }
    if (!entry.trackingActive) return null;
    if (!sample || !isValidCoord(sample.lat, sample.lon)) return null;

    const ts = Number.isFinite(sample.ts) && sample.ts > 0 ? sample.ts : Date.now();
    entry.lastRawSample = {
      lat: sample.lat,
      lon: sample.lon,
      accuracy: sample.accuracy ?? 12,
      speed: sample.speed ?? null,
      heading: sample.heading ?? null,
      ts
    };
    entry.lastPacketAt = Date.now();

    const filtered = entry.filter.pushSample(entry.lastRawSample);
    if (filtered) {
      entry.lastFiltered = filtered;
    }
    this._emit();
    return filtered;
  }

  _electDeterministicLeaderId() {
    let bestId = this.selfId;
    let bestTs = Number.MAX_SAFE_INTEGER;
    for (const [id, r] of this.riders.entries()) {
      const ts = r.joinedAt || Number.MAX_SAFE_INTEGER;
      if (ts < bestTs || (ts === bestTs && String(id) < String(bestId))) {
        bestTs = ts;
        bestId = id;
      }
    }
    return bestId;
  }

  /**
   * Computes a complete, time-synchronized convoy snapshot at `nowTs`.
   */
  getSnapshot(nowTs = Date.now()) {
    const activeWithFix = [];
    const activeWaitingFix = [];
    const passiveRiders = [];

    for (const entry of this.riders.values()) {
      const isNominalLeader = entry.id === this.leaderId;
      if (!entry.trackingActive) {
        passiveRiders.push({
          id: entry.id,
          name: entry.name,
          isSelf: entry.isSelf,
          isSimulated: entry.isSimulated,
          isNominalLeader,
          trackingActive: false,
          status: 'passive'
        });
        continue;
      }

      const pred = entry.filter.predictAt(nowTs);
      if (!pred || pred.ageMs > STALE_FIX_MS) {
        activeWaitingFix.push({
          id: entry.id,
          name: entry.name,
          isSelf: entry.isSelf,
          isSimulated: entry.isSimulated,
          isNominalLeader,
          trackingActive: true,
          status: pred ? 'stale' : 'waiting-gps'
        });
        continue;
      }

      activeWithFix.push({
        entry,
        id: entry.id,
        name: entry.name,
        isSelf: entry.isSelf,
        isSimulated: entry.isSimulated,
        isNominalLeader,
        joinedAt: entry.joinedAt,
        trackingActive: true,
        lat: pred.lat,
        lon: pred.lon,
        rawLat: entry.lastRawSample ? entry.lastRawSample.lat : pred.lat,
        rawLon: entry.lastRawSample ? entry.lastRawSample.lon : pred.lon,
        spikeRejected: Boolean(entry.lastFiltered && entry.lastFiltered.spikeRejected),
        rejectedSpikes: entry.filter.stats.rejectedSpikes,
        speedMps: pred.speedMps,
        speedKmh: pred.speedKmh,
        headingDeg: pred.headingDeg,
        accuracy: pred.accuracy,
        quality: pred.quality,
        ageMs: pred.ageMs
      });
    }

    // 1. Determine Active Ride Leader (anchor for all convoy distances)
    let leader = activeWithFix.find((r) => r.id === this.leaderId) || null;
    let nominalLeaderPassive = false;

    if (!leader && activeWithFix.length > 0) {
      nominalLeaderPassive = true;
      // Fallback deterministically to earliest-joined rider with an active GNSS fix
      leader = [...activeWithFix].sort((a, b) => {
        if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
        return String(a.id).localeCompare(String(b.id));
      })[0];
    }

    if (!leader) {
      return {
        timestamp: nowTs,
        totalCount: this.riders.size,
        activeCount: 0,
        nominalLeaderId: this.leaderId,
        nominalLeaderPassive: true,
        leader: null,
        tailRider: null,
        participants: [],
        allActiveRiders: [],
        waitingRiders: activeWaitingFix,
        passiveRiders,
        convoyLine: null
      };
    }

    leader.isLeader = true;
    leader.isActingLeader = nominalLeaderPassive;
    leader.isTail = false;
    leader.rank = 0;
    leader.roleLabel = nominalLeaderPassive ? 'Vekil Lider' : 'Sürüş Lideri';
    leader.distanceToLeaderM = 0;
    leader.distanceText = '0 m';
    leader.bearingFromLeaderDeg = 0;

    // 2. Compute exact WGS-84 ellipsoidal distance from Sürüş Lideri to every active participant
    const others = activeWithFix.filter((r) => r.id !== leader.id);

    for (const r of others) {
      const exactM = geodesicDistance(leader.lat, leader.lon, r.lat, r.lon);
      // Light display smoothing on top of Kalman filter to avoid 0.5m integer rounding flicker
      if (r.entry.smoothDistM === null || Math.abs(exactM - r.entry.smoothDistM) > 40) {
        r.entry.smoothDistM = exactM;
      } else {
        r.entry.smoothDistM = r.entry.smoothDistM * 0.45 + exactM * 0.55;
      }

      r.exactDistanceM = exactM;
      r.distanceToLeaderM = r.entry.smoothDistM;
      r.distanceText = formatDistanceTr(r.distanceToLeaderM);
      r.bearingFromLeaderDeg = geodesicBearing(leader.lat, leader.lon, r.lat, r.lon);
      r.isLeader = false;
      r.isActingLeader = false;
      r.isTail = false;
    }

    // 3. Sort participants by distance to Sürüş Lideri (1. Katılımcı: closest -> N. Katılımcı: En Gerideki)
    others.sort((a, b) => {
      if (Math.abs(a.distanceToLeaderM - b.distanceToLeaderM) > 0.01) {
        return a.distanceToLeaderM - b.distanceToLeaderM;
      }
      return String(a.id).localeCompare(String(b.id));
    });

    others.forEach((r, idx) => {
      r.rank = idx + 1;
      r.participantLabel = `${idx + 1}. Katılımcı`;
      r.roleLabel = `${idx + 1}. Katılımcı`;
    });

    // 4. Dynamically detect "En Gerideki Kişi" (zero fixed tail role — pure real-time farthest active participant)
    let tailRider = null;
    if (others.length > 0) {
      tailRider = others[others.length - 1];
      tailRider.isTail = true;
      tailRider.roleLabel = 'En Geride';
    }

    // 5. Build Leader <-> Tail Line & Project all participants onto the axis
    let convoyLine = null;
    if (tailRider) {
      const spanMeters = tailRider.distanceToLeaderM;
      let spanStatus = 'compact';
      let spanStatusLabel = 'Konvoy Toplu';
      if (spanMeters >= 1200) {
        spanStatus = 'warning';
        spanStatusLabel = 'Kopma Uyarısı';
      } else if (spanMeters >= 500) {
        spanStatus = 'stretched';
        spanStatusLabel = 'Konvoy Açılıyor';
      }

      const axisPoints = others.map((r) => {
        const proj = projectPointOnSegment(
          r.lat,
          r.lon,
          leader.lat,
          leader.lon,
          tailRider.lat,
          tailRider.lon
        );
        const ratio = spanMeters > 1 ? Math.min(1, Math.max(0, r.distanceToLeaderM / spanMeters)) : 1;
        return {
          id: r.id,
          name: r.name,
          rank: r.rank,
          isSelf: r.isSelf,
          isTail: r.isTail,
          lat: r.lat,
          lon: r.lon,
          projLat: proj.projLat,
          projLon: proj.projLon,
          crossTrackM: proj.crossTrackM,
          ratio,
          distanceM: r.distanceToLeaderM,
          distanceText: r.distanceText,
          speedKmh: r.speedKmh
        };
      });

      const midLat = (leader.lat + tailRider.lat) * 0.5;
      const midLon = (leader.lon + tailRider.lon) * 0.5;

      convoyLine = {
        leader: {
          id: leader.id,
          name: leader.name,
          lat: leader.lat,
          lon: leader.lon,
          speedKmh: leader.speedKmh
        },
        tail: {
          id: tailRider.id,
          name: tailRider.name,
          lat: tailRider.lat,
          lon: tailRider.lon,
          distanceM: tailRider.distanceToLeaderM,
          distanceText: tailRider.distanceText,
          speedKmh: tailRider.speedKmh
        },
        midLat,
        midLon,
        spanMeters,
        spanText: formatDistanceTr(spanMeters),
        bearingDeg: geodesicBearing(leader.lat, leader.lon, tailRider.lat, tailRider.lon),
        spanStatus,
        spanStatusLabel,
        axisPoints
      };
    }

    // Clean internal `entry` ref before exposing snapshot
    const strip = (r) => {
      const { entry: _omit, ...clean } = r;
      return clean;
    };

    const cleanLeader = strip(leader);
    const cleanParticipants = others.map(strip);
    const cleanTail = cleanParticipants.length > 0 ? cleanParticipants[cleanParticipants.length - 1] : null;

    return {
      timestamp: nowTs,
      totalCount: this.riders.size,
      activeCount: activeWithFix.length,
      nominalLeaderId: this.leaderId,
      nominalLeaderPassive,
      leader: cleanLeader,
      tailRider: cleanTail,
      participants: cleanParticipants,
      allActiveRiders: [cleanLeader, ...cleanParticipants],
      waitingRiders: activeWaitingFix,
      passiveRiders,
      convoyLine
    };
  }

  _emit() {
    if (this.onChange) {
      this.onChange(this.getSnapshot());
    }
  }
}
