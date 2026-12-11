// VRMA has no standard loop flag. Sofia stores playback intent in animation.extras.loop.
export const loopingMotions = new Set(['idle', 'think', 'drowsy', 'peek'])
export const atelierMotions = [...loopingMotions, 'wave', 'sigh', 'flinch', 'nod',
  'shake_head', 'tilt_head', 'headpat_enjoy', 'shy_fidget', 'cheer']
export const seconds = {
  idle: 6, think: 7.2, drowsy: 6.4, wave: 3.4, sigh: 3, flinch: 2.8,
  peek: 5.6, nod: 1.5, shake_head: 1.8, tilt_head: 2.2, headpat_enjoy: 2.2, shy_fidget: 4.4, cheer: 3.2,
}
