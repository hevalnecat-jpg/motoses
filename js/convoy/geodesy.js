/**
 * MotoSes Phase 2 — High-Precision WGS-84 Geodesy & Convoy Geometry
 * - Iterative Vincenty inverse geodesic distance (< 0.5 mm precision on WGS-84 ellipsoid)
 * - Automatic Haversine fallback for coincident or near-antipodal points
 * - Exact local tangent plane (East-North-Up meters) conversions via WGS-84 curvature radii
 * - Segment projection for plotting intermediate riders along the Leader <-> Tail axis
 */

const WGS84_A = 6378137.0; // Semi-major axis (m)
const WGS84_F = 1 / 298.257223563; // Flattening
const WGS84_B = (1 - WGS84_F) * WGS84_A; // Semi-minor axis (m)
const WGS84_E2 = WGS84_F * (2 - WGS84_F); // First eccentricity squared

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function isValidCoord(lat, lon) {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Spherical Haversine fallback (used only if Vincenty fails to converge near antipodes)
 */
export function haversineDistance(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const rLat1 = lat1 * DEG_TO_RAD;
  const rLat2 = lat2 * DEG_TO_RAD;

  const sinDLat = Math.sin(dLat * 0.5);
  const sinDLon = Math.sin(dLon * 0.5);
  const h = sinDLat * sinDLat + Math.cos(rLat1) * Math.cos(rLat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(Math.max(0, h)), Math.sqrt(Math.max(0, 1 - h)));
  return 6371008.8 * c;
}

/**
 * High-precision WGS-84 Ellipsoidal Geodesic Distance (Vincenty Inverse)
 * Returns distance in meters.
 */
export function geodesicDistance(lat1, lon1, lat2, lon2) {
  if (!isValidCoord(lat1, lon1) || !isValidCoord(lat2, lon2)) return 0;
  if (lat1 === lat2 && lon1 === lon2) return 0;

  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const L = (lon2 - lon1) * DEG_TO_RAD;

  const U1 = Math.atan((1 - WGS84_F) * Math.tan(phi1));
  const U2 = Math.atan((1 - WGS84_F) * Math.tan(phi2));
  const sinU1 = Math.sin(U1);
  const cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2);
  const cosU2 = Math.cos(U2);

  let lambda = L;
  let prevLambda = 0;
  let iterLimit = 100;

  let cosSqAlpha = 0;
  let sinSigma = 0;
  let cos2SigmaM = 0;
  let cosSigma = 0;
  let sigma = 0;

  do {
    const sinLambda = Math.sin(lambda);
    const cosLambda = Math.cos(lambda);
    const t1 = cosU2 * sinLambda;
    const t2 = cosU1 * sinU2 - sinU1 * cosU2 * cosLambda;
    sinSigma = Math.sqrt(t1 * t1 + t2 * t2);

    if (sinSigma === 0) return 0; // Coincident points

    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    const sinAlpha = (cosU1 * cosU2 * sinLambda) / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;

    cos2SigmaM = cosSqAlpha !== 0 ? cosSigma - (2 * sinU1 * sinU2) / cosSqAlpha : 0;
    const C = (WGS84_F / 16) * cosSqAlpha * (4 + WGS84_F * (4 - 3 * cosSqAlpha));
    prevLambda = lambda;
    lambda =
      L +
      (1 - C) *
        WGS84_F *
        sinAlpha *
        (sigma + C * sinSigma * (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM)));
  } while (Math.abs(lambda - prevLambda) > 1e-12 && --iterLimit > 0);

  if (iterLimit === 0) {
    return haversineDistance(lat1, lon1, lat2, lon2);
  }

  const uSq = (cosSqAlpha * (WGS84_A * WGS84_A - WGS84_B * WGS84_B)) / (WGS84_B * WGS84_B);
  const A = 1 + (uSq / 16384) * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = (uSq / 1024) * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma =
    B *
    sinSigma *
    (cos2SigmaM +
      (B / 4) *
        (cosSigma * (-1 + 2 * cos2SigmaM * cos2SigmaM) -
          (B / 6) *
            cos2SigmaM *
            (-3 + 4 * sinSigma * sinSigma) *
            (-3 + 4 * cos2SigmaM * cos2SigmaM)));

  const dist = WGS84_B * A * (sigma - deltaSigma);
  return Number.isFinite(dist) && dist >= 0 ? dist : haversineDistance(lat1, lon1, lat2, lon2);
}

/**
 * Forward azimuth (bearing) from point 1 to point 2 in degrees [0, 360)
 */
export function geodesicBearing(lat1, lon1, lat2, lon2) {
  if (!isValidCoord(lat1, lon1) || !isValidCoord(lat2, lon2)) return 0;
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;

  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

/**
 * Curvature radii (Meridional M, Prime-Vertical N) at reference latitude
 */
function curvatureRadii(refLatDeg) {
  const phi = refLatDeg * DEG_TO_RAD;
  const sinPhi = Math.sin(phi);
  const denom = Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const N = WGS84_A / denom;
  const M = (WGS84_A * (1 - WGS84_E2)) / (denom * denom * denom);
  return { M, N, cosPhi: Math.cos(phi) };
}

/**
 * Convert (lat, lon) to local East-North meters relative to (refLat, refLon)
 */
export function latLonToEnu(lat, lon, refLat, refLon) {
  const { M, N, cosPhi } = curvatureRadii(refLat);
  const dLat = (lat - refLat) * DEG_TO_RAD;
  const dLon = (lon - refLon) * DEG_TO_RAD;
  return {
    east: dLon * N * cosPhi,
    north: dLat * M
  };
}

/**
 * Convert local East-North meters back to (lat, lon) relative to (refLat, refLon)
 */
export function enuToLatLon(east, north, refLat, refLon) {
  const { M, N, cosPhi } = curvatureRadii(refLat);
  const safeCos = Math.max(1e-6, Math.abs(cosPhi));
  const lat = refLat + (north / M) * RAD_TO_DEG;
  const lon = refLon + (east / (N * safeCos)) * RAD_TO_DEG;
  return {
    lat: Math.max(-89.9999, Math.min(89.9999, lat)),
    lon: ((((lon + 180) % 360) + 360) % 360) - 180
  };
}

/**
 * Project participant point P onto segment A (Leader) -> B (Tail Rider) in local ENU space
 */
export function projectPointOnSegment(pLat, pLon, aLat, aLon, bLat, bLon) {
  const bEnu = latLonToEnu(bLat, bLon, aLat, aLon);
  const pEnu = latLonToEnu(pLat, pLon, aLat, aLon);

  const segLenSq = bEnu.east * bEnu.east + bEnu.north * bEnu.north;
  if (segLenSq < 1e-3) {
    return {
      projLat: aLat,
      projLon: aLon,
      t: 0,
      crossTrackM: Math.hypot(pEnu.east, pEnu.north),
      alongTrackM: 0
    };
  }

  const rawT = (pEnu.east * bEnu.east + pEnu.north * bEnu.north) / segLenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const projEast = t * bEnu.east;
  const projNorth = t * bEnu.north;
  const { lat: projLat, lon: projLon } = enuToLatLon(projEast, projNorth, aLat, aLon);

  const crossTrackM = Math.hypot(pEnu.east - projEast, pEnu.north - projNorth);
  const alongTrackM = rawT * Math.sqrt(segLenSq);

  return {
    projLat,
    projLon,
    t,
    rawT,
    crossTrackM,
    alongTrackM
  };
}

/**
 * Cockpit-friendly Turkish distance formatter
 * < 1000 m -> "100 m", "600 m"
 * >= 1000 m -> "1.24 km" (or "12.4 km" for >= 10 km)
 */
export function formatDistanceTr(meters) {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) {
    return `${Math.round(meters)} m`;
  }
  if (meters < 10000) {
    return `${(meters / 1000).toFixed(2)} km`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}
