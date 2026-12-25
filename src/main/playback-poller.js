'use strict';

const { POLL_LIMITS } = require('../shared/constants');

function calculateNextDelay({ state, baseIntervalMs, consecutiveErrors }) {
  const safeBase = Math.max(POLL_LIMITS.min, Math.min(POLL_LIMITS.max, Number(baseIntervalMs) || POLL_LIMITS.default));

  if (state && state.retryAfterMs > 0) {
    return Math.min(POLL_LIMITS.maxBackoffMs, Math.max(safeBase, state.retryAfterMs));
  }

  if (consecutiveErrors > 0) {
    const backoff = safeBase * Math.pow(2, Math.min(consecutiveErrors, 4));
    return Math.min(POLL_LIMITS.maxBackoffMs, Math.round(backoff));
  }

  if (state && state.hasTrack && state.isPlaying) {
    return safeBase;
  }

  if (state && state.hasTrack && !state.isPlaying) {
    return Math.max(safeBase, POLL_LIMITS.pausedMs);
  }

  return Math.max(safeBase, POLL_LIMITS.idleMs);
}

class PlaybackPoller {
  constructor({ fetchState, getIntervalMs, onUpdate }) {
    this.fetchState = fetchState;
    this.getIntervalMs = getIntervalMs;
    this.onUpdate = onUpdate;
    this.running = false;
    this.timer = null;
    this.inFlight = false;
    this.consecutiveErrors = 0;
  }

  start() {
    if (this.running) {
      return;
    }
    this.running = true;
    this._tick();
  }

  stop() {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  triggerNow() {
    if (!this.running) {
      return;
    }
    this.consecutiveErrors = 0;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.inFlight) {
      this._tick();
    } else {
      this.timer = setTimeout(() => this._tick(), 150);
    }
  }

  async _tick() {
    if (!this.running || this.inFlight) {
      return;
    }
    this.inFlight = true;
    let state = null;
    try {
      state = await this.fetchState();
      if (state && state.error) {
        this.consecutiveErrors += 1;
      } else {
        this.consecutiveErrors = 0;
      }
      this.onUpdate(state);
    } catch {
      this.consecutiveErrors += 1;
    } finally {
      this.inFlight = false;
      if (this.running) {
        const delay = calculateNextDelay({
          state,
          baseIntervalMs: this.getIntervalMs(),
          consecutiveErrors: this.consecutiveErrors,
        });
        this.timer = setTimeout(() => this._tick(), delay);
      }
    }
  }
}

module.exports = {
  PlaybackPoller,
  calculateNextDelay,
};
