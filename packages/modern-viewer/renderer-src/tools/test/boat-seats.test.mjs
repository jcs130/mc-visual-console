import test from 'node:test'
import assert from 'node:assert/strict'
import { patchBoatSeats } from '../boat-seats.mjs'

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
