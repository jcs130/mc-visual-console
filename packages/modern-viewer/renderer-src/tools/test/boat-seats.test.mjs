import test from 'node:test'
import assert from 'node:assert/strict'
import { patchBoatSeats, patchBoatPassengers } from '../boat-seats.mjs'

test('seat offsets stay on the hull axis through cardinal and diagonal turns', () => {
  const input='({x:n.x-Math.sin(e)*l,y:n.y+k6("boat",i,s,o),z:n.z+Math.cos(e)*l})'
  const fixed=patchBoatSeats(input)
  assert.equal(patchBoatSeats(fixed),fixed)
  const seat=new Function('n','e','l','k6','i','s','o','return '+fixed)
  for(let yaw=0;yaw<2*Math.PI;yaw+=Math.PI/4){
    for(const offset of [0,.2,-.6]){
      const p=seat({x:10,y:64,z:20},yaw,offset,()=>-.4125)
      assert.ok(Math.abs(p.x-10+Math.sin(yaw)*offset)<1e-8)
      assert.ok(Math.abs(p.z-20+Math.cos(yaw)*offset)<1e-8)
      assert.equal(p.y,63.5875)
    }
  }
  assert.throws(()=>patchBoatSeats('unknown renderer'))
  assert.throws(()=>patchBoatSeats(input+input))
})

test('patchBoatPassengers seats non-player maids/companions and lifts small mobs above hull water patch', () => {
  const snippet = 'for(let[c,u]of s.entries()){let p=u===n.localPlayer?.originalEntity.id?n.localPlayer:n.entities[u];if(!p?.playerObject||p===n.localPlayer&&g6(l))continue;let m={x:10,y:63.5875,z:20};fn(m)&&(b6(p,m,v),e.add(p))}'
  const fixed = patchBoatPassengers(snippet)
  assert.ok(!fixed.includes('!p?.playerObject'))
  const placed = new Map()
  const run = new Function('s', 'n', 'g6', 'l', 'fn', 'b6', 'v', 'e', fixed)
  const player = { playerObject: {}, originalEntity: { id: 1, height: 1.8 } }
  const maidAllay = { originalEntity: { id: 2, height: 0.6 } }
  const maidVillager = { originalEntity: { id: 3, height: 1.95 } }
  const set = new Set()
  run(
    [1, 2, 3],
    { localPlayer: null, entities: { 1: player, 2: maidAllay, 3: maidVillager } },
    () => false,
    'boat',
    () => true,
    (ent, pos) => placed.set(ent.originalEntity.id, pos),
    '99',
    set,
  )
  assert.equal(set.size, 3)
  assert.equal(placed.get(1).y, 63.5875)
  assert.ok(Math.abs(placed.get(2).y - (63.5875 + 0.6)) < 1e-6)
  assert.ok(Math.abs(placed.get(3).y - (63.5875 + 0.25)) < 1e-6)
})
