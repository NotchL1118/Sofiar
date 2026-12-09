// VRMA has no standard loop flag. Sofia stores playback intent in animation.extras.loop.
export const loopingMotions = new Set(['idle', 'think', 'crossed_arms', 'drowsy', 'peek'])
export const atelierMotions = [...loopingMotions, 'wave', 'stretch', 'sigh', 'flinch', 'nod',
  'shake_head', 'tilt_head', 'headpat_enjoy', 'shy_fidget', 'cheer']
export const seconds = {
  idle: 6, think: 7.2, crossed_arms: 5.4, drowsy: 6.4, wave: 2.8, stretch: 4, sigh: 3, flinch: 1.2,
  peek: 5.6, nod: 1.5, shake_head: 1.8, tilt_head: 2.2, headpat_enjoy: 2.2, shy_fidget: 2.6, cheer: 2.2,
}
