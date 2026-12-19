// Sensor wiring for the on-device detector (SPEC §8b): GPS + devicemotion → DetectorCore.
import { DetectorCore, type DetectorEvent, type Fix } from './detectorCore';

export interface LiveReadings {
  speedKmh: number | null;
  accelMs2: number;
  rotDegS: number;
  accM: number | null;
  heading: number | null;
  lat: number | null;
  lon: number | null;
  gpsError: string | null;
  motionGranted: boolean | null;
}

function haversine(a: [number, number], b: [number, number]) {
  const R = 6371008.8, r = Math.PI / 180;
  const dLa = (b[0] - a[0]) * r, dLo = (b[1] - a[1]) * r;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Must be called from a user gesture (iOS 13+ requires it for DeviceMotionEvent). */
export async function requestMotionPermission(): Promise<boolean> {
  const DME = (window as any).DeviceMotionEvent;
  if (DME && typeof DME.requestPermission === 'function') {
    try { return (await DME.requestPermission()) === 'granted'; } catch { return false; }
  }
  return typeof DME !== 'undefined';
}

export class SensorDetector {
  core: DetectorCore;
  live: LiveReadings = { speedKmh: null, accelMs2: 0, rotDegS: 0, accM: null, heading: null, lat: null, lon: null, gpsError: null, motionGranted: null };
  private watchId: number | null = null;
  private last: Fix | null = null;
  private gHP = { x: 0, y: 0, z: 0 };
  private onFixCb: ((f: Fix) => void) | null = null;

  constructor(onEvent: (e: DetectorEvent) => void, onFix?: (f: Fix) => void) {
    this.core = new DetectorCore(onEvent);
    this.onFixCb = onFix ?? null;
  }

  start(motionGranted: boolean) {
    this.live.motionGranted = motionGranted;
    if ('geolocation' in navigator) {
      this.watchId = navigator.geolocation.watchPosition(
        (p) => this.handleFix(p),
        (e) => { this.live.gpsError = e.message || 'GPS error'; },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
      );
    } else this.live.gpsError = 'Geolocation not available';
    if (motionGranted) window.addEventListener('devicemotion', this.handleMotion);
  }

  stop() {
    if (this.watchId !== null) navigator.geolocation.clearWatch(this.watchId);
    window.removeEventListener('devicemotion', this.handleMotion);
  }

  private handleFix(p: GeolocationPosition) {
    const t = p.timestamp || Date.now();
    const { latitude: lat, longitude: lon, accuracy, speed, heading } = p.coords;
    let kmh: number;
    if (speed !== null && !Number.isNaN(speed)) kmh = speed * 3.6;
    else if (this.last && t > this.last.t) kmh = (haversine([this.last.lat, this.last.lon], [lat, lon]) / ((t - this.last.t) / 1000)) * 3.6;
    else kmh = 0;
    const f: Fix = { t, speedKmh: kmh, accM: accuracy, heading: heading ?? null, lat, lon };
    this.last = f;
    Object.assign(this.live, { speedKmh: kmh, accM: accuracy, heading: heading ?? null, lat, lon, gpsError: null });
    this.core.pushFix(f);
    this.onFixCb?.(f);
  }

  private handleMotion = (e: DeviceMotionEvent) => {
    const t = Date.now();
    let mag = 0;
    if (e.acceleration && e.acceleration.x !== null) {
      const a = e.acceleration;
      mag = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
    } else if (e.accelerationIncludingGravity) {
      // crude high-pass to remove gravity
      const g = e.accelerationIncludingGravity, k = 0.9;
      this.gHP = { x: k * this.gHP.x + (1 - k) * (g.x ?? 0), y: k * this.gHP.y + (1 - k) * (g.y ?? 0), z: k * this.gHP.z + (1 - k) * (g.z ?? 0) };
      mag = Math.hypot((g.x ?? 0) - this.gHP.x, (g.y ?? 0) - this.gHP.y, (g.z ?? 0) - this.gHP.z);
    }
    const r = e.rotationRate;
    const rot = r ? Math.hypot(r.alpha ?? 0, r.beta ?? 0, r.gamma ?? 0) : 0;
    this.core.pushMotion({ t, accelMs2: mag, rotDegS: rot });
    this.live.accelMs2 = this.core.smoothedAccel(t);
    this.live.rotDegS = rot;
  };
}
