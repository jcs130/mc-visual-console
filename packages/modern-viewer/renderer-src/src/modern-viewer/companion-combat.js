// Display only server-observed actions. Do not synthesize a hit from a swing,
// an ambient particle, a chat line or the proximity of a projectile.
const validUuid = s => typeof s === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
const point = p => p && [p.x, p.y, p.z].every(v => Number.isFinite(v) && Math.abs(v) < 3e7);
const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y, a.z-b.z);
const dimensionKey = d => typeof d === 'string' ? d.replace(/^minecraft:/, '') : null;

export function createCompanionCombat({ entity, dimension, swing, burst, clock = Date.now }) {
  const seen = new Map();
  function bind(ref) {
    if (!Number.isSafeInteger(ref?.entityId) || !validUuid(ref.uuid) || !point(ref.position)) return;
    const current = entity(ref.entityId);
    if (!current || current.isValid === false || current.id !== ref.entityId ||
        current.uuid?.toLowerCase() !== ref.uuid.toLowerCase()) return;
    const pos = current.pos ?? current.position;
    if (!point(pos) || distance(pos,ref.position) > 6) return;
    const height = Math.min(3,Math.max(.35,Number.isFinite(current.height) ? current.height : 1.6));
    return { current, pos: { x:pos.x, y:pos.y+height*.65, z:pos.z } };
  }
  function handle(event) {
    const castOnly = event?.action === 'cast' && event.effect === undefined && event.target == null;
    if (event?.kind !== 'combat' || event.source !== 'companion' ||
        !['cast','melee','ranged'].includes(event.action) || (!castOnly && event.effect !== 'hit' && !(event.action === 'cast' && event.effect === 'heal')) ||
        !validUuid(event.eventId) || !Number.isSafeInteger(event.occurredAt)) return false;
    const now = clock(), key = event.eventId.toLowerCase();
    const world = dimensionKey(event.world), expected = dimensionKey(dimension());
    if (!world || (expected && expected !== world) || (event.dimension && dimensionKey(event.dimension) !== world) ||
        now - event.occurredAt > 4000 || event.occurredAt - now > 2000 || seen.has(key)) return false;
    const source = bind(event.actor);
    if (!source || source.current.isSelf || source.current.bodyState?.canAct === false) return false;
    seen.set(key, now);
    if (seen.size > 192) seen.delete(seen.keys().next().value);
    swing({ id:source.current.id, uuid:event.actor.uuid.toLowerCase(), animation:'oneSwing', hand:'right' });
    const target = bind(event.target);
    const start = source.pos, end = target?.pos;
    const name = event.effect === 'heal' ? 'heal' : event.action === 'cast' ? 'enchant' : 'crit';
    burst({ name, position:start, count:event.action === 'cast' ? 12 : 4, speed:.33 });
    if (!end || distance(start,end) > 64) return true;
    // A small trail shares the existing depth-tested particle buffer. Do not
    // reveal a missing target or attach effects to a recycled network ID.
    const steps = event.action === 'melee' ? 0 : Math.min(16,Math.floor(distance(start,end)*2));
    for (let i=1;i<=steps;i++) {
      const t=i/(steps+1);
      burst({ name, position:{ x:start.x+(end.x-start.x)*t, y:start.y+(end.y-start.y)*t,
        z:start.z+(end.z-start.z)*t }, count:1, speed:.075, spread:{x:.03,y:.03,z:.03} });
    }
    burst({ name, position:end, count:10, speed:.42 });
    return true;
  }
  return { handle, clear:()=>seen.clear() };
}
