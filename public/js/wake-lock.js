/**
 * MotoSes Screen Wake Lock Manager
 * Keeps the smartphone screen awake while mounted on the motorcycle handlebar.
 * Supports modern Screen Wake Lock API (Chrome Android, Safari iOS 16.4+) with
 * automatic re-acquisition when returning to the tab.
 */

export class WakeLockManager {
  constructor(onStatusChange) {
    this.onStatusChange = onStatusChange;
    this.sentinel = null;
    this.desired = false;
    this.supported = 'wakeLock' in navigator;

    this._handleVisibility = () => {
      if (document.visibilityState === 'visible' && this.desired && !this.sentinel) {
        this.acquire();
      }
    };
    document.addEventListener('visibilitychange', this._handleVisibility);
  }

  async acquire() {
    this.desired = true;
    if (!this.supported) {
      this._notify(false, 'Tarayıcı desteklemiyor');
      return false;
    }
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.sentinel.addEventListener('release', () => {
        this.sentinel = null;
        if (this.desired && document.visibilityState === 'visible') {
          // Re-acquire quietly if OS temporarily dropped it
          setTimeout(() => {
            if (this.desired && !this.sentinel) this.acquire();
          }, 1000);
        } else {
          this._notify(false, 'Ekran kilidi serbest');
        }
      });
      this._notify(true, 'Ekran Açık');
      return true;
    } catch {
      this._notify(false, 'İzin bekleniyor');
      return false;
    }
  }

  async release() {
    this.desired = false;
    if (this.sentinel) {
      try {
        await this.sentinel.release();
      } catch {}
      this.sentinel = null;
    }
    this._notify(false, 'Ekran Kilitlenebilir');
  }

  _notify(active, label) {
    if (this.onStatusChange) {
      this.onStatusChange({ active, label, supported: this.supported });
    }
  }
}
