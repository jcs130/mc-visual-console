// Mineflayer forward is (-sin(yaw), -cos(yaw)). Renderer 0.1.96
// mirrors only Z, making two seats coincide across diagonal headings
// in the longitudinal projection. Keep its interpolated origin and Y.
export function patchBoatSeats(source) {
  let count = 0
  const patched = source.replace(/x:(\w+)\.x-Math\.sin\((\w+)\)\*(\w+),y:\1\.y\+\w+\("boat",\w+,\w+,\w+\),z:\1\.z[+-]Math\.cos\(\2\)\*\3/g, match => {
    count++
    return match.replace('.z+Math.cos', '.z-Math.cos')
  })
  if (count !== 1) throw new Error('Review renderer boat seat transform before building (' + count + ' matches)')
  return patched
}

// Renderer 0.1.96's B6() skips all non-player passengers (`!p?.playerObject`),
// causing companions/maids (e.g. Touhou Little Maid projected as allay/villager)
// to detach or disappear underneath the hull when boarding a boat. Seat all
// passengers and lift small non-player mobs out of the player-only -0.6 Y offset
// so they sit visibly inside the boat above boatWaterPatch.
export function patchBoatPassengers(source) {
  let guardCount = 0
  let layoutVar = ''
  let patched = source.replace(
    /if\(!(\w+)\?\.playerObject\|\|\1===(\w+)\.localPlayer&&(\w+)\((\w+)\)\)continue;/g,
    (_, p, n, g, l) => {
      guardCount++
      layoutVar = l
      return `if(!${p}||${p}===${n}.localPlayer&&${g}(${l}))continue;`
    },
  )
  if (guardCount !== 1 || !layoutVar) {
    throw new Error('Review renderer boat passenger guard before building (' + guardCount + ' matches)')
  }
  let seatCount = 0
  patched = patched.replace(
    /(\w+)\((\w+)\)&&\((\w+)\((\w+),\2,(\w+)\),(\w+)\.add\(\4\)\)/g,
    (match, fn, m, b, p, v, e) => {
      seatCount++
      return `${fn}(${m})&&(${p}.playerObject||${layoutVar}!=="boat"||((()=>{let _h=Number(${p}.originalEntity?.height);${m}={...${m},y:${m}.y+(!Number.isFinite(_h)||_h<1.2?.6:.25)}})()),${b}(${p},${m},${v}),${e}.add(${p}))`
    },
  )
  if (seatCount !== 1) {
    throw new Error('Review renderer boat passenger seat offset before building (' + seatCount + ' matches)')
  }
  return patched
}
