/** Display-only zoom for spectator and cutaway cameras. Keep the requested
 * distance immutable, including when terrain forces a temporary close-up. */
export class OrbitDistanceFilter {
  sample(requested, now, anchor, id) {
    const elapsed = now - this.at;
    const snap = this.at === undefined || this.id !== id || elapsed > 500 ||
      Math.hypot(anchor.x - this.x, anchor.y - this.y, anchor.z - this.z) > 4;
    // An input event can run just before a frame with an earlier RAF timestamp.
    this.dt = snap ? 0 : Math.max(0, Math.min(70, elapsed));
    if (snap) {
      this.zoom = requested;
      this.clearance = null;
    } else {
      this.zoom += (requested - this.zoom) * -Math.expm1(-this.dt / 85);
      if (Math.abs(requested - this.zoom) < .001) this.zoom = requested;
    }
    this.id = id;
    this.at = snap ? now : Math.max(this.at, now);
    this.x = anchor.x; this.y = anchor.y; this.z = anchor.z;
    return this.zoom;
  }

  limit(allowed, requested) {
    if (allowed < requested && (this.clearance === null || allowed <= this.clearance)) {
      this.clearance = allowed;
    } else if (this.clearance !== null) {
      this.clearance += (allowed - this.clearance) * -Math.expm1(-this.dt / 180);
      if (this.clearance >= requested - .001) this.clearance = null;
    }
    return Math.min(allowed, this.clearance ?? requested);
  }
}
