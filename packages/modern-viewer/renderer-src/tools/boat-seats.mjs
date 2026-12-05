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
