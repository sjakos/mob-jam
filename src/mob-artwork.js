export const mobMark = '<svg aria-hidden="true" viewBox="0 0 48 32" width="45" fill="currentColor"><path d="M0 30V12L12 2v28zm16 0V12L28 2v28zm16 0V12L44 2v28z"/></svg>';

// A stack of tilted rings forms the idle slate without playback or a network request.
export function signalArtwork() {
  return Array.from({ length: 68 }, (_, i) => {
    const t = i / 67;
    const x = 167 + 466 * t;
    const y = 225 - 57 * Math.sin(2 * Math.PI * t);
    const tilt = -34 + 78 * t;
    const radius = 106 + 32 * Math.cos(2 * Math.PI * t);
    return `<ellipse rx="68" ry="${radius}" transform="translate(${x} ${y}) rotate(${tilt})"/>`;
  }).join('');
}
