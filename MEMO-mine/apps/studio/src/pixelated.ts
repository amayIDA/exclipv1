import * as T from 'three';
/* "Pixelated": a look for the splat renderer itself (not a filter on the finished image).
   - every splat is drawn as a flat, screen-aligned square snapped to a pixel grid, instead of a soft Gaussian disc
   - toward the edges of the view the scene breaks up: most splats there vanish, the survivors become larger loose
     square flecks that slowly drift outward and fade, so the picture dissolves into pixels
   - a dark teal-green grade (desaturated, crushed blacks, cyan-green shadows, warm lights kept warm)
   Vignette and film grain are a DOM overlay (see makePixelOverlay). Switched by the pixelMode uniform, so turning it
   on/off needs no reload and applies to every splat layer drawn by the same SparkRenderer. */

const V_ANCHOR_UNIFORMS = 'uniform float focalAdjustment;';
const V_ANCHOR_OFFSET = 'vec2 pixelOffset = position.x * eigenVec1 * scale1 + position.y * eigenVec2 * scale2;';
const V_ANCHOR_NDC = 'vec3 ndc = vec3(ndcCenter.xy + ndcOffset, ndcCenter.z);';
const F_ANCHOR_IN = 'flat in float adjustedStdDev;';
const F_ANCHOR_DISC = 'float z2 = dot(vSplatUv, vSplatUv);\n    if (z2 > (adjustedStdDev * adjustedStdDev)) {\n        discard;\n    }';

/** Adjustable from the Player (Pixelated panel). grid: pixel size in CSS px; density: share of splats kept (lower lets
    single squares show); rim: where the edge breakup starts (0 = from the centre, 1 = only at the very edge); grow:
    square size relative to the splat; fleck: how much bigger the loose edge flecks get; speed: fleck drift speed;
    grade: strength of the teal colour grade; vignette, grain: overlay strength. */
export const PIXEL_DEFAULTS = {grid: 6, density: .7, rim: .4, grow: 1.05, fleck: 1, speed: 1, grade: 1, vignette: 1, grain: 1};
export type PixelTune = typeof PIXEL_DEFAULTS;
export const PIXEL_CONTROLS: {key: keyof PixelTune; label: string; min: number; max: number; step: number; fmt: (v: number) => string}[] = [
  {key: 'grid', label: 'Pixel size', min: 2, max: 20, step: 1, fmt: v => `${v} px`},
  {key: 'density', label: 'Density', min: .05, max: 1, step: .01, fmt: v => `${Math.round(v * 100)}%`},
  {key: 'grow', label: 'Square size', min: .5, max: 3, step: .05, fmt: v => `${v.toFixed(2)}×`},
  {key: 'rim', label: 'Edge breakup starts', min: 0, max: .95, step: .01, fmt: v => v < .05 ? 'centre' : `${Math.round(v * 100)}% out`},
  {key: 'fleck', label: 'Fleck size', min: 0, max: 3, step: .05, fmt: v => `${v.toFixed(2)}×`},
  {key: 'speed', label: 'Drift speed', min: 0, max: 4, step: .05, fmt: v => v === 0 ? 'still' : `${v.toFixed(2)}×`},
  {key: 'grade', label: 'Teal grade', min: 0, max: 1, step: .01, fmt: v => `${Math.round(v * 100)}%`},
  {key: 'vignette', label: 'Vignette', min: 0, max: 1.5, step: .01, fmt: v => `${Math.round(v * 100)}%`},
  {key: 'grain', label: 'Film grain', min: 0, max: 3, step: .05, fmt: v => `${Math.round(v * 100)}%`},
];

export function patchPixelated(material: T.ShaderMaterial): boolean {
  let v = material.vertexShader, f = material.fragmentShader;
  if (![V_ANCHOR_UNIFORMS, V_ANCHOR_OFFSET, V_ANCHOR_NDC].every(a => v.includes(a)) || ![F_ANCHOR_IN, F_ANCHOR_DISC].every(a => f.includes(a))) {
    console.warn('Pixelated: this Spark version has different shaders; effect unavailable'); return false;
  }
  v = v.replace('out vec2 vSplatUv;', 'out vec2 vSplatUv;\nout float vPix;\nout float vHash;')
   .replace(V_ANCHOR_UNIFORMS, `${V_ANCHOR_UNIFORMS}\nuniform float pixelMode;\nuniform float pixelGrid;\nuniform float pixelClock;\nuniform float pixelDrop;\nuniform float pixelRim;\nuniform float pixelGrow;\nuniform float pixelFleck;\nuniform float pixelSpeed;`)
   .replace('vSplatUv = position.xy * adjustedStdDev;', 'vSplatUv = position.xy * adjustedStdDev;\n    vPix = 0.0;\n    vHash = 0.0;')
   .replace(V_ANCHOR_OFFSET, `${V_ANCHOR_OFFSET}
    float pxDissolve = 0.0;
    if (pixelMode > 0.5) {
        float h = fract(sin(float(splatIndex) * 12.9898 + 78.233) * 43758.5453);
        vec3 c0 = clipCenter.xyz / clipCenter.w;
        float edge = max(abs(c0.x), abs(c0.y));
        pxDissolve = smoothstep(pixelRim, 1.0, edge);                   // 0 in the middle, 1 at the border
        float keep = (1.0 - pixelDrop) * pow(1.0 - pxDissolve, 4.0) + 0.004 * pxDissolve;   // SHARP stacks dozens of splats per pixel:
        if (h > keep) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }                    // thin hard toward the rim so it really breaks up
        float sig = sqrt(max(scale1 * scale2, 0.0)) / adjustedStdDev;    // splat size (std dev, px)
        float half_ = max(0.5 * pixelGrid, pixelGrow * sig);
        half_ = ceil(half_ / (0.5 * pixelGrid)) * (0.5 * pixelGrid);    // whole grid cells
        half_ *= 1.0 + pxDissolve * pixelFleck * (0.6 + 1.6 * fract(h * 7.31));                      // survivors in the rim become loose flecks
        pixelOffset = position.xy * min(half_, maxPixelRadius);
        vPix = 1.0 + pxDissolve;
        vHash = h;
    }`)
   .replace(V_ANCHOR_NDC, `vec2 pxCenter = ndcCenter.xy;
    if (pixelMode > 0.5) {
        float h2 = fract(sin(float(splatIndex) * 4.1414 + 1.7) * 23421.631);
        float life = fract(pixelClock * pixelSpeed * (0.04 + 0.08 * h2) + h2);            // flecks drift outward, then start over
        pxCenter += normalize(ndcCenter.xy + 1e-4) * pxDissolve * life * 0.22 + vec2(0.0, -0.05) * pxDissolve * life;
        vec2 px = (pxCenter * 0.5 + 0.5) * scaledRenderSize;                 // snap to the pixel grid
        px = (floor(px / pixelGrid) + 0.5) * pixelGrid;
        pxCenter = px / scaledRenderSize * 2.0 - 1.0;
        vPix += 4.0 * life * pxDissolve;                                     // carry the fade-out to the fragment
    }
    vec3 ndc = vec3(pxCenter + ndcOffset, ndcCenter.z);`);
  f = f.replace(F_ANCHOR_IN, `${F_ANCHOR_IN}\nin float vPix;\nin float vHash;\nuniform float pixelMode;\nuniform float pixelGrade;`)
   .replace(F_ANCHOR_DISC, `float z2 = dot(vSplatUv, vSplatUv);
    if (vPix > 0.5) {
        float dis = clamp(vPix - 1.0, 0.0, 1.0);                             // edge dissolve (vertex)
        float life = max(vPix - 1.0 - dis, 0.0) / 4.0;
        z2 = 0.0;                                                            // flat square, no Gaussian falloff
        vec3 c0 = rgba.rgb, c = c0;
        float lum = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(c, lum * vec3(0.70, 1.0, 0.88), 0.42);                     // teal-green, desaturated
        c = pow(max(c, vec3(0.0)), vec3(1.38)) * 1.18;                       // crush the blacks, keep the lights
        c += vec3(0.0, 0.035, 0.04) * (1.0 - smoothstep(0.0, 0.5, lum));     // cyan-green lift in the shadows
        c = mix(c, c * vec3(1.12, 1.02, 0.86), smoothstep(0.55, 0.95, lum)); // warm highlights stay warm
        c *= 1.0 - 0.15 * dis;
        rgba.rgb = mix(c0 * (1.0 - 0.15 * dis), c, pixelGrade);
        rgba.a = min(rgba.a, 1.0) * mix(0.95, 0.8, dis) * (1.0 - smoothstep(0.55, 1.0, life) * dis);
    } else if (z2 > (adjustedStdDev * adjustedStdDev)) {
        discard;
    }`);
  material.vertexShader = v; material.fragmentShader = f;
  Object.assign(material.uniforms, {pixelMode: {value: 0}, pixelGrid: {value: 4}, pixelClock: {value: 0}, pixelDrop: {value: 1 - PIXEL_DEFAULTS.density}, pixelRim: {value: PIXEL_DEFAULTS.rim}, pixelGrow: {value: PIXEL_DEFAULTS.grow},
    pixelFleck: {value: 1}, pixelSpeed: {value: 1}, pixelGrade: {value: 1}});
  material.needsUpdate = true;
  return true;
}

/** Vignette + moving film grain over the canvas, shown only while Pixelated is on. */
export function makePixelOverlay(host: HTMLElement) {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;transition:opacity .6s;' +
    'background:radial-gradient(ellipse at 50% 50%,rgba(0,0,0,0) 35%,rgba(2,8,7,.55) 78%,rgba(0,4,3,.85) 100%)';
  const grain = document.createElement('div');
  grain.style.cssText = "position:absolute;inset:-50%;opacity:.13;mix-blend-mode:overlay;animation:memo-grain .5s steps(4) infinite;" +
    "background-image:url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.95' numOctaves='2' stitchTiles='stitch'/></filter><rect width='180' height='180' filter='url(%23n)'/></svg>\")";
  if (!document.getElementById('memo-grain-kf')) {
    const st = document.createElement('style'); st.id = 'memo-grain-kf';
    st.textContent = '@keyframes memo-grain{0%{transform:translate(0,0)}25%{transform:translate(-6%,4%)}50%{transform:translate(5%,-3%)}75%{transform:translate(-3%,-6%)}100%{transform:translate(0,0)}}';
    document.head.appendChild(st);
  }
  const vig = document.createElement('div'); vig.style.cssText = 'position:absolute;inset:0;background:inherit';
  ov.style.background = 'none'; vig.style.background = 'radial-gradient(ellipse at 50% 50%,rgba(0,0,0,0) 35%,rgba(2,8,7,.55) 78%,rgba(0,4,3,.85) 100%)';
  ov.appendChild(vig); ov.appendChild(grain); host.appendChild(ov);
  let last = '';
  return {set: (on: boolean, vignette = 1, grainAmt = 1) => {
      const k = `${on}|${vignette}|${grainAmt}`; if (k === last) return; last = k;
      ov.style.opacity = on ? '1' : '0'; vig.style.opacity = String(Math.min(1, vignette)); vig.style.transform = `scale(${vignette > 1 ? 1 - (vignette - 1) * .3 : 1})`;
      grain.style.opacity = String(.13 * grainAmt); },
    dispose: () => ov.remove()};
}
