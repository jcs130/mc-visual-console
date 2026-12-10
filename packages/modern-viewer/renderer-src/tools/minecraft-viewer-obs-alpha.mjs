/** minecraft-renderer 0.1.96 hardcodes preserveDrawingBuffer:true and logarithmicDepthBuffer:true.
 * Opt in preserveDrawingBuffer only for photo captures and alpha only for OBS. */
export function patchObsRendererAlpha(source) {
  const anchor = 'preserveDrawingBuffer:!0,logarithmicDepthBuffer:!0';
  if (source.split(anchor).length !== 2) throw Error('OBS WebGL alpha 源码锚点已变化');
  return source.replace(anchor, 'preserveDrawingBuffer:!!this.config.preserveDrawingBuffer,alpha:!!this.config.obsOverlay,logarithmicDepthBuffer:!0');
}
