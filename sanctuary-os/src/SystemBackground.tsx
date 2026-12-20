import { memo, useEffect, useRef, useState } from 'react';
import {
  applyDominantSystemBarColors,
  harmonizeBarColorWithTheme,
  useTheme,
  useThemePreview,
} from './ThemeContext';
import { isDesktop, isLinuxDesktop } from './utils/envUtils';
import {
  getSanctuaryPowerState,
  subscribeSanctuaryPowerState,
} from './utils/powerSleepEngine';

export function isRelevantGlassAttributeTarget(
  tgt: HTMLElement | null,
  attributeName: string | null,
  oldValue?: string | null
): boolean {
  if (!tgt) return false;
  const cl = tgt.classList;
  if (
    cl?.contains('sa-side-panel-window') ||
    cl?.contains('sa-side-panel-wrapper') ||
    cl?.contains('sa-mobile-glass-overlay') ||
    cl?.contains('sa-floating-glass-pill') ||
    cl?.contains('sa-mobile-drawer-wrapper') ||
    tgt.tagName === 'NAV' ||
    tgt.hasAttribute?.('data-sa-dock')
  ) {
    return true;
  }
  if (attributeName === 'class') {
    if (
      cl?.contains('sa-card-has-banner-img') ||
      Boolean(oldValue && oldValue.includes('sa-card-has-banner-img'))
    ) {
      return true;
    }
    if (cl?.contains('glass-panel')) {
      return true;
    }
    if (cl?.contains('glass-surface')) {
      if (
        tgt.closest?.('.glass-panel, nav.firefox-safe-glass') &&
        !tgt.closest?.('.sa-card-has-banner-img')
      ) {
        return false;
      }
      return true;
    }
  }
  return false;
}

export function storeOverlayBlitBitmap<T>(
  cache: Map<string, T>,
  key: string,
  bitmap: T,
  maxEntries = 4
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, bitmap);
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = cache.get(oldestKey) as any;
    cache.delete(oldestKey);
    if (evicted && typeof evicted.width === 'number' && typeof evicted.height === 'number') {
      evicted.width = 0;
      evicted.height = 0;
    }
  }
}

export const VERTEX_SHADER_BG = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);
out vec2 v_uv;
void main() {
  vec2 p = POS[gl_VertexID];
  v_uv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER_BG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_sharpTex;
out vec4 outColor;
void main() {
  outColor = vec4(texture(u_sharpTex, v_uv).rgb, 1.0);
}
`;

export const VERTEX_SHADER_GLASS = `#version 300 es
precision highp float;

const vec2 UNIT_QUAD[4] = vec2[4](
  vec2(0.0, 0.0),
  vec2(1.0, 0.0),
  vec2(0.0, 1.0),
  vec2(1.0, 1.0)
);

layout(location = 0) in vec4 a_rect; // x, y, w, h in CSS px
layout(location = 1) in vec4 a_clip; // clipLeft, clipTop, clipRight, clipBottom in CSS px
layout(location = 2) in vec4 a_meta; // radiusPx, glassKind (0=panel,1=chrome/drawer,2=surface), opacityScale, elevation

uniform vec2 u_viewport; // vw, vh in CSS px

out vec2 v_fragPx;
flat out vec4 v_rect;
flat out vec4 v_clip;
flat out vec4 v_meta;

void main() {
  vec2 unit = UNIT_QUAD[gl_VertexID];
  // Pad quad by 2px so anti-aliased SDF edges never clip
  vec2 posPx = (a_rect.xy - 2.0) + unit * (a_rect.zw + 4.0);
  v_fragPx = posPx;
  v_rect = a_rect;
  v_clip = a_clip;
  v_meta = a_meta;

  vec2 ndc = vec2(
    (posPx.x / u_viewport.x) * 2.0 - 1.0,
    1.0 - (posPx.y / u_viewport.y) * 2.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

export const SHADER_REV = 'webgl_glass_v61';

export const FRAGMENT_SHADER_GLASS = `#version 300 es
precision highp float;

in vec2 v_fragPx;
flat in vec4 v_rect;
flat in vec4 v_clip;
flat in vec4 v_meta;

uniform sampler2D u_sharpTex;
uniform sampler2D u_blurTex;
uniform vec2 u_viewport;
uniform vec3 u_tintRgb;
uniform vec3 u_accentRgb;
uniform float u_isLight;
uniform float u_specScale;
uniform float u_refractScale;
uniform float u_bezelScale;
uniform float u_shadowScale;
uniform float u_isPassthrough;
uniform vec2 u_mobileDockFade;

out vec4 outColor;

void main() {
  // 1. Scroll / container clip check
  if (
    v_fragPx.x < v_clip.x ||
    v_fragPx.y < v_clip.y ||
    v_fragPx.x > v_clip.z ||
    v_fragPx.y > v_clip.w
  ) {
    discard;
  }

  float glassKind = v_meta.y; // 0.0 = panel, 1.0 = sidebar/drawer/dock, 2.0 = nested surface
  float isSideDrawer = v_meta.w; // 2.0 = SidePanel drawer, 1.5 = Mobile Dock / Mobile Menu Overlay
  float isMobileOverlay = (isSideDrawer > 1.25 && isSideDrawer < 1.75) ? 1.0 : 0.0;
  if (isSideDrawer > 1.75 && v_fragPx.x > v_rect.x + v_rect.z) {
    discard;
  }

  // 2. Signed Distance Field (sdRoundedBox) & Analytical 2D Surface Normal
  vec4 effRect = (isSideDrawer > 1.75) ? vec4(v_rect.xy, v_rect.z + 96.0, v_rect.w) : v_rect;
  vec2 halfSize = effRect.zw * 0.5;
  vec2 center = effRect.xy + halfSize;
  vec2 rel = v_fragPx - center;
  vec2 panelHalfSize = v_rect.zw * 0.5;
  vec2 panelRel = v_fragPx - (v_rect.xy + panelHalfSize);
  float r = clamp(v_meta.x, 0.0, min(panelHalfSize.x, panelHalfSize.y));

  vec2 innerHalf = max(halfSize - vec2(r), vec2(0.0));
  vec2 q = abs(rel) - innerHalf;
  float outsideLen = length(max(q, 0.0));
  float insideDist = min(max(q.x, q.y), 0.0);
  float d = outsideLen + insideDist - r;

  if (d > 0.75) {
    discard;
  }

  float edgeAlpha = smoothstep(0.65, -0.65, d);
  float distFromEdge = max(0.0, -d);

  // 3. Sculpted 3D Crystal Edge Bevel (10-14px curved rim around a flat, see-through optical sheet)
  float minDim = min(panelHalfSize.x, panelHalfSize.y);
  float compactFactor = smoothstep(7.0, 18.0, minDim);
  float isLargeSlab = (isSideDrawer > 1.75 || (glassKind > 0.5 && glassKind < 1.5 && isMobileOverlay < 0.5 && minDim > 80.0)) ? 1.0 : 0.0;
  float rawBezel = (glassKind > 1.5)
    ? clamp(minDim * 0.24, 5.0, 8.0)
    : (isMobileOverlay > 0.5)
      ? clamp(minDim * 0.28, 8.0, 13.0)
      : (isLargeSlab > 0.5)
        ? clamp(minDim * 0.18, 11.0, 18.0)
        : clamp(minDim * 0.26, 8.0, 13.0);
  float bezelWidth = clamp(rawBezel * u_bezelScale, 4.0, max(4.5, minDim * 0.38));

  // Concentric corner contour: matches exact CSS radius r at outer edge (distFromEdge=0)
  float contourR = clamp(r + distFromEdge * 0.72, 0.0, min(halfSize.x, halfSize.y));
  vec2 innerContour = max(halfSize - vec2(contourR), vec2(0.0));
  vec2 qc = abs(rel) - innerContour;
  float qcOutLen = length(max(qc, 0.0));
  float qcInDist = min(max(qc.x, qc.y), 0.0);
  float meniscusDist = max(0.0, -(qcOutLen + qcInDist - contourR));

  // Outward unit normal vector around edges and rounded corners
  vec2 s = sign(rel);
  vec2 grad;
  if (qc.x > 0.0 && qc.y > 0.0) {
    grad = qc / max(qcOutLen, 0.0001);
  } else if (qc.x > qc.y) {
    grad = vec2(1.0, 0.0);
  } else {
    grad = vec2(0.0, 1.0);
  }
  vec2 normal2D = normalize(s * grad + vec2(0.00001));

  float normY = clamp((panelRel.y / max(1.0, panelHalfSize.y)) * 0.5 + 0.5, 0.0, 1.0);
  float normX = clamp((panelRel.x / max(1.0, panelHalfSize.x)) * 0.5 + 0.5, 0.0, 1.0);
  float diagCoord = clamp(normX * 0.44 + normY * 0.56, 0.0, 1.0);

  // Normalized position inside the curved perimeter meniscus (0 = flat interior, 1 = outer edge)
  float t = clamp(1.0 - meniscusDist / bezelWidth, 0.0, 1.0);
  float rimSlope = pow(t, 2.2);
  float outerLip = pow(t, 4.4);

  // 4. Real Snell's Law Edge Refraction & RGB Chromatic Dispersion (Background lines visibly bend through the glass edge)
  float refractAmp = ((glassKind > 1.5) ? 10.0 : (isMobileOverlay > 0.5 ? 16.0 : (isLargeSlab > 0.5 ? 24.0 : 18.0))) * (0.40 + 0.60 * compactFactor) * u_refractScale;
  vec2 lensOffsetPx = -normal2D * (rimSlope * refractAmp - outerLip * (refractAmp * 0.26));

  vec2 baseUV = v_fragPx / u_viewport;
  vec2 dispUV = lensOffsetPx / u_viewport;
  vec2 uvR = clamp(baseUV + dispUV * 1.09, 0.001, 0.999);
  vec2 uvG = clamp(baseUV + dispUV, 0.001, 0.999);
  vec2 uvB = clamp(baseUV + dispUV * 0.91, 0.001, 0.999);

  // Continuous see-through optical medium with RGB chromatic prism dispersion along the curved bevel
  vec3 blurCol = vec3(
    texture(u_blurTex, uvR).r,
    texture(u_blurTex, uvG).g,
    texture(u_blurTex, uvB).b
  );
  vec3 sharpCol = vec3(
    texture(u_sharpTex, uvR).r,
    texture(u_sharpTex, uvG).g,
    texture(u_sharpTex, uvB).b
  );

  // Gentle hotspot taming that preserves luminous see-through glass (like v57 Aurora) without muddy darkening
  float blurLum = dot(blurCol, vec3(0.299, 0.587, 0.114));
  vec3 opticalBlurCol;
  if (u_isLight > 0.5) {
    float troughLift = (glassKind > 1.5)
      ? smoothstep(0.70, 0.15, blurLum) * 0.12
      : smoothstep(0.75, 0.15, blurLum) * 0.20;
    opticalBlurCol = mix(blurCol, mix(blurCol, vec3(0.96, 0.97, 1.0), 0.72), troughLift);
  } else {
    float highlightAtten = (glassKind > 1.5)
      ? mix(1.0, 0.86, smoothstep(0.32, 0.92, blurLum))
      : mix(1.0, 0.76, smoothstep(0.28, 0.92, blurLum));
    opticalBlurCol = blurCol * highlightAtten;
  }

  // Smooth transition into crystal-clear edge refraction along the outer lip without creating an inner ring
  float rimClarity = smoothstep(0.55, 0.98, rimSlope) * 0.48 * (0.45 + 0.55 * compactFactor);
  vec3 refractedCol = mix(opticalBlurCol, sharpCol, rimClarity);

  // 5. Crystal-Clear See-Through Optical Glass (92-96% transparent backdrop + glossy surface sheen)
  float opScale = clamp(v_meta.z, 0.04, 0.60);
  vec3 crystalCol;

  if (u_isLight > 0.5) {
    float lightReadability = (isSideDrawer > 1.75)
      ? clamp(0.06 + opScale * 0.14, 0.06, 0.15)
      : (isMobileOverlay > 0.5)
        ? clamp(0.08 + opScale * 0.16, 0.07, 0.17)
        : (glassKind > 0.5 && glassKind < 1.5)
          ? clamp(0.05 + opScale * 0.11, 0.04, 0.12)
          : (glassKind > 1.5)
            ? clamp(0.02 + opScale * 0.06, 0.02, 0.07)
            : clamp(0.04 + opScale * 0.09, 0.03, 0.10);

    float bodyMix = lightReadability * (1.0 - rimSlope * 0.18);
    vec3 lightBodyTone = mix(vec3(0.98, 0.99, 1.0), u_tintRgb, 0.30);
    crystalCol = mix(refractedCol, lightBodyTone, clamp(bodyMix, 0.0, 0.15));

    // Crisp diagonal glass surface reflection across the top-left dome
    float glassReflection = pow(clamp(1.0 - diagCoord, 0.0, 1.0), 3.2) * (glassKind > 1.5 ? 0.07 : 0.11) * u_specScale;
    crystalCol = mix(crystalCol, vec3(1.0), clamp(glassReflection, 0.0, 0.16));
  } else {
    float darkReadability = (isSideDrawer > 1.75)
      ? clamp(0.10 + opScale * 0.18, 0.09, 0.22)
      : (isMobileOverlay > 0.5)
        ? clamp(0.12 + opScale * 0.20, 0.10, 0.24)
        : (glassKind > 0.5 && glassKind < 1.5)
          ? clamp(0.05 + opScale * 0.11, 0.04, 0.12)
          : (glassKind > 1.5)
            ? clamp(0.02 + opScale * 0.06, 0.02, 0.06)
            : clamp(0.04 + opScale * 0.09, 0.03, 0.10);

    float bodyMix = darkReadability * (1.0 - rimSlope * 0.18);
    crystalCol = mix(refractedCol, u_tintRgb, clamp(bodyMix, 0.0, 0.16));

    // Crisp diagonal glass surface reflection across the top-left dome
    float glassReflection = pow(clamp(1.0 - diagCoord, 0.0, 1.0), 3.2) * (glassKind > 1.5 ? 0.06 : 0.095) * u_specScale;
    crystalCol = mix(crystalCol, vec3(1.0), clamp(glassReflection, 0.0, 0.13));
  }

  // 6. Directional 3D Wet-Glass Meniscus Specular Catchlight (Gleams on top-left & bottom-right curves, never a 4-sided box)
  vec2 keyDir = normalize(vec2(-0.65, -0.76));    // Top-left key light
  vec2 bounceDir = normalize(vec2(0.65, 0.76));  // Bottom-right rim bounce
  float keyDot = max(0.0, dot(normal2D, keyDir));
  float bounceDot = max(0.0, dot(normal2D, bounceDir));
  float dirLight = pow(keyDot, 2.2) + 0.42 * pow(bounceDot, 2.5);

  // Smooth inner meniscus caustic line centered 1.8px inside the curved edge
  float wetCaustic = exp(-pow((distFromEdge - 1.8) / 1.35, 2.0))
    * dirLight
    * (u_isLight > 0.5 ? (glassKind > 1.5 ? 0.22 : 0.34) : (glassKind > 1.5 ? 0.24 : 0.38))
    * u_specScale;

  // Soft directional Fresnel glint along the curved bevel
  float bevelSheen = pow(rimSlope, 1.8)
    * dirLight
    * (u_isLight > 0.5 ? 0.12 : 0.14)
    * u_specScale;

  float totalSpecular = clamp(wetCaustic + bevelSheen, 0.0, u_isLight > 0.5 ? 0.44 : 0.48);
  vec3 specTint = mix(vec3(1.0), u_accentRgb, 0.10);
  vec3 finalRgb = mix(crystalCol, specTint, totalSpecular);

  float finalAlpha = edgeAlpha;
  if (u_isPassthrough > 0.5) {
    float baseAlpha = (isSideDrawer > 1.5)
      ? clamp(0.62 + opScale * 0.55, 0.58, 0.88)
      : (glassKind > 0.5 && glassKind < 1.5)
        ? clamp(0.38 + opScale * 0.65, 0.32, 0.78)
        : (glassKind > 1.5)
          ? clamp(0.18 + opScale * 0.45, 0.14, 0.52)
          : clamp(0.30 + opScale * 0.65, 0.24, 0.74);
    float rimAlphaBoost = rimSlope * 0.22 + totalSpecular * 0.75;
    finalAlpha = edgeAlpha * clamp(baseAlpha + rimAlphaBoost, 0.15, 0.96);
  }

  if (u_mobileDockFade.y < 50000.0 && isSideDrawer < 1.25) {
    float dockMask = 1.0 - smoothstep(u_mobileDockFade.x, u_mobileDockFade.y, v_fragPx.y);
    if (dockMask <= 0.001) {
      discard;
    }
    finalAlpha *= dockMask;
  }

  outColor = vec4(finalRgb, finalAlpha);
}
`;

interface CachedElementMeta {
  radiusPx: number;
  glassKind: number;
  scrollClipEl: HTMLElement | null;
  isOverlay: boolean;
  isSideDrawer: boolean;
  isMobileOverlay: boolean;
  pillOffsetX: number;
  pillOffsetY: number;
}

const MAX_INSTANCES = 360;
const FLOATS_PER_INSTANCE = 12;

export function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('LiquidGlass shader compile error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function createProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('LiquidGlass program link error:', gl.getProgramInfoLog(prog));
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export function parseHexNormalized(hexStr: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const clean = String(hexStr || '').trim().replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r / 255, g / 255, b / 255];
  } else if (clean.length >= 6) {
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r / 255, g / 255, b / 255];
  }
  return fallback;
}





export function parseUnitDec(val: any, fallbackDec: number): number {
  if (val === undefined || val === null || val === '') return fallbackDec;
  const s = String(val).trim();
  const n = parseFloat(s);
  if (isNaN(n)) return fallbackDec;
  if (s.endsWith('%')) return n / 100;
  return n > 2.5 ? n / 100 : n;
}

export function computeThemeShaderUniforms(t: any) {
  const rawOpacity = Math.max(0.04, Math.min(0.70, parseUnitDec(t?.glassOpacity, 0.14)));
  const specOpacity = parseUnitDec(t?.glassSpecular ?? t?.glassSpecularOpacity, 0.24);
  const specScale = Math.max(0.0, Math.min(2.4, specOpacity / 0.24));
  const refractScale = Math.max(0.0, Math.min(2.2, parseUnitDec(t?.glassRefraction, 1.0)));
  const bezelScale = Math.max(0.35, Math.min(2.0, parseUnitDec(t?.glassBezel, 1.0)));
  const shadowDec = parseUnitDec(t?.glassShadow, 0.42);
  const shadowScale = Math.max(0.0, Math.min(2.2, shadowDec / 0.42));

  const [bgR, bgG, bgB] = parseHexNormalized(t?.bg, [0.03, 0.04, 0.07]);
  const [sbR, sbG, sbB] = parseHexNormalized(t?.sidebar || t?.bg, [bgR, bgG, bgB]);
  const [txtR, txtG, txtB] = parseHexNormalized(t?.text, [0.97, 0.98, 1.0]);
  const [accR, accG, accB] = parseHexNormalized(t?.accent, [0.22, 0.74, 0.97]);
  const hasExplicitPanelTint = Boolean(t?.panelTint && String(t.panelTint).trim() !== '');
  const [ptR, ptG, ptB] = parseHexNormalized(t?.panelTint, [sbR, sbG, sbB]);

  const bgYiq = (bgR * 299 + bgG * 587 + bgB * 114) / 1000;
  const txtYiq = (txtR * 299 + txtG * 587 + txtB * 114) / 1000;
  const isLight = (bgYiq >= 0.50 || txtYiq < 0.45) ? 1.0 : 0.0;

  const tintRgb: [number, number, number] = isLight > 0.5
    ? [
        Math.min(1.0, ptR * 0.25 + sbR * 0.15 + 0.59),
        Math.min(1.0, ptG * 0.25 + sbG * 0.15 + 0.595),
        Math.min(1.0, ptB * 0.25 + sbB * 0.15 + 0.60),
      ]
    : hasExplicitPanelTint
      ? [
          Math.max(0.022, (bgR * 0.25 + ptR * 0.62 + accR * 0.13) * 0.90 + 0.012),
          Math.max(0.028, (bgG * 0.25 + ptG * 0.62 + accG * 0.13) * 0.90 + 0.016),
          Math.max(0.042, (bgB * 0.25 + ptB * 0.62 + accB * 0.13) * 0.90 + 0.026),
        ]
      : [
          Math.max(0.022, (bgR * 0.78 + accR * 0.14) * 0.85 + 0.014),
          Math.max(0.028, (bgG * 0.78 + accG * 0.14) * 0.85 + 0.020),
          Math.max(0.042, (bgB * 0.80 + accB * 0.14) * 0.85 + 0.034),
        ];

  const accentRgb: [number, number, number] = [accR, accG, accB];

  return {
    rawOpacity,
    specScale,
    refractScale,
    bezelScale,
    shadowScale,
    isLight,
    tintRgb,
    accentRgb,
  };
}

export const SystemBackground = memo(function SystemBackground() {
  const { currentTheme } = useTheme();
  const { previewThemeData } = useThemePreview();
  const effectiveRenderTheme = previewThemeData || currentTheme;
  const [webglReady, setWebglReady] = useState(() => isLinuxDesktop());
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeRef = useRef<any>(effectiveRenderTheme);
  themeRef.current = effectiveRenderTheme;

  const { ambientOrb = true, volumetricOrbs } = effectiveRenderTheme;

  useEffect(() => {
    if (isLinuxDesktop()) {
      if (!(window as any).__sanctuaryBootRevealed) {
        window.requestAnimationFrame(() => {
          (window as any).__sanctuaryRevealBootWindow?.();
        });
      }
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return;

    const bgProg = createProgram(gl, VERTEX_SHADER_BG, FRAGMENT_SHADER_BG);
    const glassProg = createProgram(gl, VERTEX_SHADER_GLASS, FRAGMENT_SHADER_GLASS);
    if (!bgProg || !glassProg) return;

    const bgVao = gl.createVertexArray();
    const glassVao = gl.createVertexArray();
    const instanceVbo = gl.createBuffer();
    const instanceData = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE);

    gl.bindVertexArray(glassVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, instanceData.byteLength, gl.DYNAMIC_DRAW);

    const stride = FLOATS_PER_INSTANCE * 4;
    // location 0: a_rect (vec4)
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(0, 1);
    // location 1: a_clip (vec4)
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(1, 1);
    // location 2: a_meta (vec4)
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 32);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);

    const createTex = () => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    };

    let sharpTex = createTex();
    let blurTex = createTex();
    const ownedTextures = new Set<WebGLTexture>();
    if (sharpTex) ownedTextures.add(sharpTex);
    if (blurTex) ownedTextures.add(blurTex);

    interface CachedWallpaperGpuEntry {
      sharp: WebGLTexture;
      blur: WebGLTexture;
      topHex: string;
      bottomHex: string;
    }
    const MAX_WALLPAPER_GPU_CACHE = 4;
    const wallpaperGpuCache = new Map<string, CachedWallpaperGpuEntry>();
    const MAX_DECODED_BITMAP_CACHE = 6;
    const decodedWallpaperBitmaps = new Map<string, ImageBitmap>();
    const inflightBitmapDecodes = new Set<string>();
    let prewarmQueueTimer = 0;

    let texturesReady = false;
    let notifiedWebglReady = false;
    let disposed = false;

    const bgUniformSharp = gl.getUniformLocation(bgProg, 'u_sharpTex');
    const glassUniformSharp = gl.getUniformLocation(glassProg, 'u_sharpTex');
    const glassUniformBlur = gl.getUniformLocation(glassProg, 'u_blurTex');
    const glassUniformViewport = gl.getUniformLocation(glassProg, 'u_viewport');
    const glassUniformTint = gl.getUniformLocation(glassProg, 'u_tintRgb');
    const glassUniformAccent = gl.getUniformLocation(glassProg, 'u_accentRgb');
    const glassUniformIsLight = gl.getUniformLocation(glassProg, 'u_isLight');
    const glassUniformSpecScale = gl.getUniformLocation(glassProg, 'u_specScale');
    const glassUniformRefractScale = gl.getUniformLocation(glassProg, 'u_refractScale');
    const glassUniformBezelScale = gl.getUniformLocation(glassProg, 'u_bezelScale');
    const glassUniformShadowScale = gl.getUniformLocation(glassProg, 'u_shadowScale');
    const glassUniformIsPassthrough = gl.getUniformLocation(glassProg, 'u_isPassthrough');
    const glassUniformMobileDockFade = gl.getUniformLocation(glassProg, 'u_mobileDockFade');

    let metaCache = new WeakMap<HTMLElement, CachedElementMeta>();
    const overlayCanvasMap = new WeakMap<HTMLElement, HTMLCanvasElement>();
    const MAX_OVERLAY_BLIT_CACHE = 4;
    const overlayBlitBitmapCache = new Map<string, HTMLCanvasElement>();
    let cachedLayer0: HTMLElement[] = [];
    let cachedOrphanLayer1: HTMLElement[] = [];
    let cachedCardChildren = new Map<HTMLElement, HTMLElement[]>();
    let cachedLayer2: HTMLElement[] = [];
    let cachedOverlayChildren = new Map<HTMLElement, HTMLElement[]>();
    let texGeneration = 0;
    let needsElementScan = true;
    let rafId = 0;
    let animEndTimestamp = 0;

    const findScrollClipParent = (el: HTMLElement): HTMLElement | null => {
      let cur = el.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        if (cur.id === 'sanctuary-main-scroll') {
          if (window.innerWidth < 768) {
            cur = cur.parentElement;
            continue;
          }
          return cur;
        }
        const cls = cur.className;
        if (typeof cls === 'string' && (cls.includes('overflow-y-auto') || cls.includes('overflow-x-auto') || cls.includes('custom-scrollbar'))) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    };

    const getElementMeta = (el: HTMLElement): CachedElementMeta => {
      let meta = metaCache.get(el);
      if (meta) return meta;

      const cl = el.classList;
      const isSidePanel = cl.contains('sa-side-panel-window');
      const isMobileOverlay = cl.contains('sa-mobile-glass-overlay');
      const hasInlineToolbarClass = cl.contains('sa-inline-md-toolbar');
      const hasFloatingPillClass = cl.contains('sa-floating-glass-pill');

      const fastClassRadius =
        !el.style.borderRadius && !el.style.borderTopLeftRadius
          ? cl.contains('rounded-3xl')
            ? 24
            : cl.contains('rounded-2xl')
              ? 16
              : cl.contains('rounded-xl')
                ? 12
                : cl.contains('rounded-lg')
                  ? 8
                  : cl.contains('rounded-md')
                    ? 6
                    : cl.contains('rounded-full')
                      ? 9999
                      : -1
          : -1;

      const needsComputedStyle =
        fastClassRadius < 0 || hasInlineToolbarClass || hasFloatingPillClass;
      const cs = needsComputedStyle ? window.getComputedStyle(el) : null;

      let rawRadius = fastClassRadius >= 0 ? fastClassRadius : 0;
      if (fastClassRadius < 0 && cs) {
        const tl = parseFloat(cs.borderTopLeftRadius || '0');
        const tr = parseFloat(cs.borderTopRightRadius || '0');
        const bl = parseFloat(cs.borderBottomLeftRadius || '0');
        const br = parseFloat(cs.borderBottomRightRadius || '0');
        rawRadius = Math.max(
          Number.isNaN(tl) ? 0 : tl,
          Number.isNaN(tr) ? 0 : tr,
          Number.isNaN(bl) ? 0 : bl,
          Number.isNaN(br) ? 0 : br
        );
      }

      const isStaticInlineToolbar =
        hasInlineToolbarClass && cs?.position === 'static';
      const isFloatingPill = !isStaticInlineToolbar && hasFloatingPillClass;
      const isSidebar = el.tagName === 'NAV' && cl.contains('firefox-safe-glass');
      const isSurface = cl.contains('glass-surface');

      const glassKind = (isSidebar || isSidePanel || isMobileOverlay) ? 1.0 : isSurface ? 2.0 : 0.0;
      const isOverlay = isSidePanel || isMobileOverlay || isFloatingPill;
      const scrollClipEl = (isSidebar || isSidePanel || isMobileOverlay || isFloatingPill) ? null : findScrollClipParent(el);

      let pillOffsetX = 0;
      let pillOffsetY = 0;
      if (!isSidePanel && isFloatingPill) {
        const checkNodes = [el, el.parentElement];
        for (let k = 0; k < checkNodes.length; k++) {
          const node = checkNodes[k];
          if (!node) continue;
          const tr = node === el && cs ? cs.transform : window.getComputedStyle(node).transform;
          if (tr && tr !== 'none') {
            const m = tr.match(/matrix\(([^)]+)\)/);
            if (m) {
              const parts = m[1].split(',');
              if (parts.length >= 6) {
                pillOffsetX += parseFloat(parts[4]) || 0;
                pillOffsetY += parseFloat(parts[5]) || 0;
              }
            }
          }
        }
      }

      meta = {
        radiusPx: rawRadius,
        glassKind,
        scrollClipEl,
        isOverlay,
        isSideDrawer: isSidePanel,
        isMobileOverlay: isMobileOverlay || isFloatingPill,
        pillOffsetX,
        pillOffsetY,
      };
      metaCache.set(el, meta);
      return meta;
    };

    // Flat O(N) class selector (avoiding slow CSS4 universal-descendant `:not(.glass-panel *, ...)` matching);
    // `scanGlassElements` performs a single fast upward `while (cur)` ancestor walk per matched node.
    const GLASS_SCAN_SELECTOR =
      'nav.firefox-safe-glass, .sa-side-panel-window, .sa-mobile-glass-overlay, .sa-floating-glass-pill, .glass-panel, .glass-surface';

    let staleCanvasesToRemove: HTMLCanvasElement[] = [];

    const scanGlassElements = () => {
      needsElementScan = false;
      staleCanvasesToRemove = [];

      // Collect any stale overlay canvases inside non-overlay elements (removed after DOM reads)
      const staleCanvases = document.querySelectorAll<HTMLCanvasElement>('canvas.sa-webgl-overlay-canvas');
      for (let i = 0; i < staleCanvases.length; i++) {
        const c = staleCanvases[i];
        const p = c.parentElement;
        const isStaticToolbar =
          Boolean(p?.classList.contains('sa-inline-md-toolbar')) &&
          window.getComputedStyle(p!).position === 'static';
        if (
          isStaticToolbar ||
          (!p?.classList.contains('sa-side-panel-window') &&
            !p?.classList.contains('sa-mobile-glass-overlay') &&
            !p?.classList.contains('sa-floating-glass-pill'))
        ) {
          staleCanvasesToRemove.push(c);
        }
      }

      const nodes = document.querySelectorAll<HTMLElement>(GLASS_SCAN_SELECTOR);

      const layer0: HTMLElement[] = []; // Main top-level cards & sidebar
      const orphanLayer1: HTMLElement[] = []; // Standalone surfaces on main page
      const cardChildren = new Map<HTMLElement, HTMLElement[]>(); // Surfaces/nested panels grouped by parent card
      const layer2: HTMLElement[] = []; // Full-height SidePanel drawers & Mobile/Floating Liquid Glass Overlays
      const overlayChildren = new Map<HTMLElement, HTMLElement[]>(); // Surfaces/cards grouped by parent SidePanel

      for (let i = 0; i < nodes.length; i++) {
        const el = nodes[i];
        if (
          el.classList.contains('portal-glass-modal') ||
          el.classList.contains('sa-dropdown-popover') ||
          el.classList.contains('sa-tooltip-glass') ||
          el.classList.contains('portal-glass-fix')
        ) {
          continue;
        }
        if (
          el.classList.contains('sa-inline-md-toolbar') &&
          window.getComputedStyle(el).position === 'static'
        ) {
          continue;
        }

        const isSelfOverlay =
          el.classList.contains('sa-side-panel-window') ||
          el.classList.contains('sa-mobile-glass-overlay') ||
          el.classList.contains('sa-floating-glass-pill');

        // Single upward ancestor pass instead of 4+ separate .closest() DOM walks per node
        let skip = false;
        let hasHostOverlay = false;
        let hostCard: HTMLElement | null = null;
        let hasBannerImg = el.classList.contains('sa-card-has-banner-img');

        let cur: HTMLElement | null = el.parentElement;
        while (cur) {
          if (cur.id === 'sa-tooltip-portal' || cur.hasAttribute('data-sandbox-preview-root')) {
            skip = true;
            break;
          }
          const cl = cur.classList;
          if (
            cl.contains('portal-glass-modal') ||
            cl.contains('sa-dropdown-popover') ||
            cl.contains('sa-tooltip-glass') ||
            cl.contains('portal-glass-fix')
          ) {
            skip = true;
            break;
          }
          if (!isSelfOverlay && !hasHostOverlay) {
            if (
              cl.contains('sa-side-panel-window') ||
              cl.contains('sa-mobile-glass-overlay') ||
              cl.contains('sa-floating-glass-pill')
            ) {
              hasHostOverlay = true;
              break;
            }
          }
          if (
            !isSelfOverlay &&
            !hostCard &&
            (cl.contains('glass-panel') || (cur.tagName === 'NAV' && cl.contains('firefox-safe-glass')))
          ) {
            hostCard = cur;
          }
          if (!hasBannerImg && cl.contains('sa-card-has-banner-img')) {
            hasBannerImg = true;
          }
          cur = cur.parentElement;
        }

        if (skip) continue;

        if (isSelfOverlay) {
          layer2.push(el);
          if (!overlayChildren.has(el)) overlayChildren.set(el, []);
          continue;
        }

        if (hasHostOverlay) {
          // Inside a SidePanel, Dropdown, Tooltip, or Mobile/Floating Liquid Glass Overlay, the container itself is the continuous 3D Liquid Glass slab;
          // internal components sit cleanly on top of that slab via CSS translucent glass fills instead of punching separate wallpaper lenses.
          continue;
        }

        if (hostCard) {
          // Nested surfaces inside a `.glass-panel` card are styled via CSS frosted fills on top of
          // the parent card's continuous WebGL2 Liquid Glass slab (and badges over an opaque `<img>`
          // banner sit at z-10 above the z-0 WebGL canvas, so drawing a z-0 WebGL lens behind an opaque `<img>` is invisible overdraw).
          continue;
        } else if (el.classList.contains('glass-surface')) {
          orphanLayer1.push(el);
        } else {
          layer0.push(el);
        }
      }

      cachedLayer0 = layer0;
      cachedOrphanLayer1 = orphanLayer1;
      cachedCardChildren = cardChildren;
      cachedLayer2 = layer2;
      cachedOverlayChildren = overlayChildren;
    };

    const ensureOverlayCanvas = (host: HTMLElement): HTMLCanvasElement => {
      let ov = overlayCanvasMap.get(host);
      if (ov && ov.parentElement === host) return ov;

      const existing = host.querySelectorAll<HTMLCanvasElement>(':scope > canvas.sa-webgl-overlay-canvas');
      if (existing.length > 0) {
        ov = existing[0];
        for (let k = 1; k < existing.length; k++) {
          existing[k].remove();
        }
      } else {
        ov = document.createElement('canvas');
        ov.className = 'sa-webgl-overlay-canvas';
        host.insertBefore(ov, host.firstChild);
      }

      const isSidePanel = host.classList.contains('sa-side-panel-window');
      const isMobileOverlay =
        host.classList.contains('sa-mobile-glass-overlay') ||
        host.classList.contains('sa-floating-glass-pill');
      // Inside SidePanel / MobileOverlay / FloatingPill, content sits at z-10+, so z-index: 0 sits cleanly behind content and 100% above main page.
      // Floating desktop SidePanels carry 4 rounded corners + 4 borders (and overflow-hidden clips flush mobile panels), so inset:-1px aligns 1:1 with the host border-box.
      ov.style.cssText = isSidePanel
        ? 'position:absolute;inset:-1px;width:calc(100% + 2px);height:calc(100% + 2px);pointer-events:none;z-index:0;border-radius:inherit;'
        : isMobileOverlay
          ? 'position:absolute;inset:0px;width:100%;height:100%;pointer-events:none;z-index:0;border-radius:inherit;'
          : 'position:absolute;inset:-1px;width:calc(100% + 2px);height:calc(100% + 2px);pointer-events:none;z-index:-1;border-radius:inherit;';
      overlayCanvasMap.set(host, ov);
      return ov;
    };

    function scheduleRender() {
      if (rafId === 0 && !disposed) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    }

    function triggerAnimWindow(ms = 420) {
      animEndTimestamp = Math.max(animEndTimestamp, performance.now() + ms);
      scheduleRender();
    }

    function renderFrame() {
      rafId = 0;
      if (disposed || !texturesReady) return;

      if (needsElementScan) {
        scanGlassElements();
      }

      const canvasRect = canvas!.getBoundingClientRect();
      const canvasOffsetX = canvasRect.left;
      const canvasOffsetY = canvasRect.top;
      const vw = Math.max(1, Math.round(canvasRect.width || window.innerWidth));
      const vh = Math.max(1, Math.round(canvasRect.height || window.innerHeight));
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const targetW = Math.round(vw * dpr);
      const targetH = Math.round(vh * dpr);

      // Collect visible glass rects using parent-first viewport culling BEFORE any DOM/canvas writes
      const t = (window as any).__sanctuaryPreviewTheme || themeRef.current || {};
      const canPassthrough =
        isDesktop() ||
        (typeof window !== 'undefined' && window.location.search.includes('lab_overlay=1'));
      const isTransparentPassthrough =
        canPassthrough &&
        !t.bgImage &&
        (t.bg === 'transparent' || Boolean(t.transparentWindow));

      const drawWallpaperPass = () => {
        gl!.viewport(0, 0, targetW, targetH);
        gl!.disable(gl!.BLEND);
        if (isTransparentPassthrough) {
          gl!.clearColor(0, 0, 0, 0);
          gl!.clear(gl!.COLOR_BUFFER_BIT);
          return;
        }
        gl!.useProgram(bgProg);
        gl!.activeTexture(gl!.TEXTURE0);
        gl!.bindTexture(gl!.TEXTURE_2D, sharpTex);
        gl!.uniform1i(bgUniformSharp, 0);
        gl!.bindVertexArray(bgVao);
        gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
      };

      const {
        rawOpacity,
        specScale,
        refractScale,
        bezelScale,
        shadowScale,
        isLight,
        tintRgb,
        accentRgb,
      } = computeThemeShaderUniforms(t);

      let count = 0;
      const activeOverlays: Array<{
        el: HTMLElement;
        rect: DOMRect;
        childSig: string;
        startIdx: number;
        instCount: number;
      }> = [];
      const clipCache = new Map<HTMLElement, DOMRect>();

      const pushElementInstance = (el: HTMLElement, needRect: boolean): DOMRect | boolean | null => {
        if (count >= MAX_INSTANCES) return null;
        if (!el.isConnected) {
          needsElementScan = true;
          return null;
        }
        if (
          el.classList.contains('opacity-0') ||
          el.classList.contains('invisible') ||
          el.style.visibility === 'hidden' ||
          el.style.display === 'none' ||
          el.style.opacity === '0' ||
          el.parentElement?.classList.contains('opacity-0') ||
          el.parentElement?.style.opacity === '0'
        ) {
          return null;
        }

        const meta = getElementMeta(el);
        const isSideSlidingOut =
          meta.isSideDrawer &&
          (el.classList.contains('sa-panel-slide-out-right') ||
            el.classList.contains('sa-panel-slide-out-left'));
        if (isSideSlidingOut && (overlayCanvasMap.get(el) as any)?.__lastBlitKey) {
          // Closing animation slides the already-painted occlusion canvas off-screen; avoid extra WebGL/readback work
          return null;
        }

        const rawRect = el.getBoundingClientRect();
        if (rawRect.width < 8 || rawRect.height < 8) return null;

        // For sliding SidePanel drawers and translating floating pills (TitleBar / SystemStatusBar),
        // lock the sampled WebGL region to the settled untransformed coordinate so CSS translate
        // animations never dirty ovCanvas or run mid-slide WebGL->2D GPU readbacks.
        const pillOffsetX = meta.pillOffsetX;
        const pillOffsetY = meta.pillOffsetY;
        const rectLeft = meta.isSideDrawer
          ? el.classList.contains('sa-panel-right')
            ? Math.max(0, vw - rawRect.width)
            : Math.max(0, el.offsetLeft - canvasOffsetX)
          : rawRect.left - pillOffsetX - canvasOffsetX;
        const rectTop = meta.isSideDrawer
          ? Math.max(0, el.offsetTop - canvasOffsetY)
          : rawRect.top - pillOffsetY - canvasOffsetY;
        const rectRight = rectLeft + rawRect.width;
        const rectBottom = rectTop + rawRect.height;
        if (!meta.isSideDrawer && (rectBottom <= 0 || rectTop >= vh || rectRight <= 0 || rectLeft >= vw)) {
          return null;
        }

        let clipL = 0;
        let clipT = 0;
        let clipR = vw;
        let clipB = vh;

        if (meta.scrollClipEl) {
          let cRect = clipCache.get(meta.scrollClipEl);
          if (!cRect) {
            cRect = meta.scrollClipEl.getBoundingClientRect();
            clipCache.set(meta.scrollClipEl, cRect);
          }
          clipL = Math.max(0, cRect.left - canvasOffsetX);
          clipT = Math.max(0, cRect.top - canvasOffsetY);
          clipR = Math.min(vw, cRect.right - canvasOffsetX);
          clipB = Math.min(vh, cRect.bottom - canvasOffsetY);
          if (rectBottom <= clipT || rectTop >= clipB || rectRight <= clipL || rectLeft >= clipR) {
            return null;
          }
        }

        const base = count * FLOATS_PER_INSTANCE;
        instanceData[base + 0] = rectLeft;
        instanceData[base + 1] = rectTop;
        instanceData[base + 2] = rawRect.width;
        instanceData[base + 3] = rawRect.height;

        instanceData[base + 4] = clipL;
        instanceData[base + 5] = clipT;
        instanceData[base + 6] = clipR;
        instanceData[base + 7] = clipB;

        instanceData[base + 8] = Math.min(meta.radiusPx, Math.min(rawRect.width, rawRect.height) * 0.5);
        instanceData[base + 9] = meta.glassKind;
        instanceData[base + 10] = rawOpacity;
        instanceData[base + 11] = meta.isSideDrawer ? 2.0 : (meta.isMobileOverlay ? 1.5 : (meta.glassKind > 1.5 ? 0.5 : 1.0));

        count++;
        return needRect ? new DOMRect(rectLeft, rectTop, rawRect.width, rawRect.height) : true;
      };

      // 1. Top-level cards & sidebar (off-screen cards are culled here along with all their children)
      for (let i = 0; i < cachedLayer0.length && count < MAX_INSTANCES; i++) {
        pushElementInstance(cachedLayer0[i], false);
      }

      // 2. Standalone top-level glass surfaces
      for (let i = 0; i < cachedOrphanLayer1.length && count < MAX_INSTANCES; i++) {
        pushElementInstance(cachedOrphanLayer1[i], false);
      }

      const mainPageCount = count;

      // 3. Floating overlays (TitleBar, SystemStatusBar, SidePanel) & their internal children
      let mobileDockRect: DOMRect | null = null;
      for (let i = 0; i < cachedLayer2.length && count < MAX_INSTANCES; i++) {
        const ovEl = cachedLayer2[i];
        const ovStartIdx = count;
        const ovRect = pushElementInstance(ovEl, true) as DOMRect | null;
        if (ovRect) {
          if (ovEl.classList.contains('sa-mobile-bottom-dock')) {
            mobileDockRect = ovRect;
          }
          let childSig = '';
          const children = cachedOverlayChildren.get(ovEl);
          if (children) {
            for (let j = 0; j < children.length && count < MAX_INSTANCES; j++) {
              const cRect = pushElementInstance(children[j], true) as DOMRect | null;
              if (cRect) {
                childSig += `${Math.round(cRect.left)},${Math.round(cRect.top)},${Math.round(cRect.width)},${Math.round(cRect.height)};`;
              }
            }
          }
          if (getElementMeta(ovEl).isOverlay) {
            activeOverlays.push({
              el: ovEl,
              rect: ovRect,
              childSig,
              startIdx: ovStartIdx,
              instCount: count - ovStartIdx,
            });
          }
        }
      }

      const drawGlassSlice = (startIdx: number, instCount: number, dockFadeStart = 99999.0, dockFadeEnd = 99999.0) => {
        if (instCount <= 0) return;
        gl!.enable(gl!.BLEND);
        gl!.blendFunc(gl!.SRC_ALPHA, gl!.ONE_MINUS_SRC_ALPHA);

        gl!.useProgram(glassProg);
        gl!.activeTexture(gl!.TEXTURE0);
        gl!.bindTexture(gl!.TEXTURE_2D, sharpTex);
        gl!.uniform1i(glassUniformSharp, 0);

        gl!.activeTexture(gl!.TEXTURE1);
        gl!.bindTexture(gl!.TEXTURE_2D, blurTex);
        gl!.uniform1i(glassUniformBlur, 1);

        gl!.uniform2f(glassUniformViewport, vw, vh);
        gl!.uniform3f(glassUniformTint, tintRgb[0], tintRgb[1], tintRgb[2]);
        gl!.uniform3f(glassUniformAccent, accentRgb[0], accentRgb[1], accentRgb[2]);
        gl!.uniform1f(glassUniformIsLight, isLight);
        gl!.uniform1f(glassUniformSpecScale, specScale);
        gl!.uniform1f(glassUniformRefractScale, refractScale);
        gl!.uniform1f(glassUniformBezelScale, bezelScale);
        gl!.uniform1f(glassUniformShadowScale, shadowScale);
        gl!.uniform1f(glassUniformIsPassthrough, isTransparentPassthrough ? 1.0 : 0.0);
        gl!.uniform2f(glassUniformMobileDockFade, dockFadeStart, dockFadeEnd);

        gl!.bindVertexArray(glassVao);
        gl!.bindBuffer(gl!.ARRAY_BUFFER, instanceVbo);
        gl!.bufferSubData(
          gl!.ARRAY_BUFFER,
          0,
          instanceData.subarray(startIdx * FLOATS_PER_INSTANCE, (startIdx + instCount) * FLOATS_PER_INSTANCE)
        );
        gl!.drawArraysInstanced(gl!.TRIANGLE_STRIP, 0, 4, instCount);
        gl!.bindVertexArray(null);
      };

      // Pre-read mobile dock underlay geometry before any DOM/canvas writes to prevent forced synchronous reflow
      const underlayCanvas =
        vw < 768
          ? (document.querySelector('canvas.sa-mobile-dock-underlay-canvas') as HTMLCanvasElement | null)
          : null;
      const underlayRect = underlayCanvas ? underlayCanvas.getBoundingClientRect() : null;

      // All DOM/layout reads are complete — now perform DOM/canvas writes safely without forced reflow
      if (staleCanvasesToRemove.length > 0) {
        for (let i = 0; i < staleCanvasesToRemove.length; i++) {
          staleCanvasesToRemove[i].remove();
        }
        staleCanvasesToRemove = [];
      }

      if (canvas!.width !== targetW || canvas!.height !== targetH) {
        canvas!.width = targetW;
        canvas!.height = targetH;
      }

      // Check if any floating overlay (SidePanel, TitleBar, SystemStatusBar) needs its occlusion canvas updated
      const dirtyOverlays: Array<{
        ovCanvas: HTMLCanvasElement;
        ow: number;
        oh: number;
        sx: number;
        sy: number;
        sw: number;
        sh: number;
        blitKey: string;
        startIdx: number;
        instCount: number;
      }> = [];
      let hasDeferredColdOverlay = false;

      const themeKey = `${t.bgImage || ''}:${t.bg || ''}:${Boolean(t.transparentWindow)}:${t.panelTint || ''}:${t.radius || ''}:${isLight}`;
      for (let i = 0; i < activeOverlays.length; i++) {
        const { el, rect, childSig, startIdx, instCount } = activeOverlays[i];
        const elMeta = getElementMeta(el);
        const elRadius = elMeta.radiusPx;
        const ovCanvas = ensureOverlayCanvas(el);
        const ovDpr = elMeta.isSideDrawer ? 1 : dpr;
        const ow = Math.max(1, Math.round(rect.width * ovDpr));
        const oh = Math.max(1, Math.round(rect.height * ovDpr));
        const sx = Math.max(0, Math.round(rect.left * dpr));
        const sy = Math.max(0, Math.round(rect.top * dpr));
        const sw = Math.min(targetW - sx, Math.max(1, Math.round(rect.width * dpr)));
        const sh = Math.min(targetH - sy, Math.max(1, Math.round(rect.height * dpr)));
        const blitKey = `${themeKey}:${texGeneration}:${targetW}x${targetH}:${rawOpacity}:${specScale}:${refractScale}:${bezelScale}:${shadowScale}:${elRadius}:${sx},${sy},${sw},${sh},${ow},${oh}:${childSig}`;

        if (ovCanvas.width !== ow || ovCanvas.height !== oh || (ovCanvas as any).__lastBlitKey !== blitKey) {
          const cachedBmp = overlayBlitBitmapCache.get(blitKey);
          if (cachedBmp && sw > 0 && sh > 0) {
            // Instant <0.1ms 2D->2D surface copy with zero WebGL pipeline flush or GPU->CPU readback
            overlayBlitBitmapCache.delete(blitKey);
            overlayBlitBitmapCache.set(blitKey, cachedBmp);
            if (ovCanvas.width !== ow || ovCanvas.height !== oh) {
              ovCanvas.width = ow;
              ovCanvas.height = oh;
            }
            const ctx2d = ovCanvas.getContext('2d');
            if (ctx2d) {
              ctx2d.clearRect(0, 0, ow, oh);
              ctx2d.drawImage(cachedBmp, 0, 0, ow, oh);
              (ovCanvas as any).__lastBlitKey = blitKey;
            }
            continue;
          }

          // Cold cache miss on a newly sliding-in SidePanel: let frame 0 start the CSS slide transition
          // immediately without blocking on a synchronous WebGL->2D GPU readback, then populate on frame 1.
          const isSlidingInDrawer =
            elMeta.isSideDrawer &&
            (el.classList.contains('animate-panel-in-right') ||
              el.classList.contains('animate-panel-in-left'));
          if (isSlidingInDrawer && !(ovCanvas as any).__coldDeferredOnce) {
            (ovCanvas as any).__coldDeferredOnce = true;
            hasDeferredColdOverlay = true;
            continue;
          }

          dirtyOverlays.push({ ovCanvas, ow, oh, sx, sy, sw, sh, blitKey, startIdx, instCount });
        }
      }

      // Render each cold-miss dirty overlay in its own isolated scissored wallpaper + single-overlay pass
      // and store in overlayBlitBitmapCache so subsequent drawer/pill opens hit 2D cache in <0.1ms.
      if (dirtyOverlays.length > 0) {
        gl!.enable(gl!.SCISSOR_TEST);
        for (let i = 0; i < dirtyOverlays.length; i++) {
          const { ovCanvas, ow, oh, sx, sy, sw, sh, blitKey, startIdx, instCount } = dirtyOverlays[i];
          if (ovCanvas.width !== ow || ovCanvas.height !== oh) {
            ovCanvas.width = ow;
            ovCanvas.height = oh;
          }
          if (sw <= 0 || sh <= 0) continue;
          const glScissorY = Math.max(0, targetH - (sy + sh));
          gl!.scissor(sx, glScissorY, sw, sh);
          const ctx2d = ovCanvas.getContext('2d');
          drawWallpaperPass();
          drawGlassSlice(startIdx, instCount);
          if (ctx2d) {
            ctx2d.clearRect(0, 0, ow, oh);
            ctx2d.drawImage(canvas!, sx, sy, sw, sh, 0, 0, ow, oh);
            (ovCanvas as any).__lastBlitKey = blitKey;

            const bmpCanvas = document.createElement('canvas');
            bmpCanvas.width = ow;
            bmpCanvas.height = oh;
            const bmpCtx = bmpCanvas.getContext('2d');
            if (bmpCtx) {
              bmpCtx.drawImage(ovCanvas, 0, 0);
              storeOverlayBlitBitmap(overlayBlitBitmapCache, blitKey, bmpCanvas, MAX_OVERLAY_BLIT_CACHE);
            }
          }
        }
        gl!.disable(gl!.SCISSOR_TEST);
      }

      if (hasDeferredColdOverlay) {
        scheduleRender();
      }

      // Main viewport pass: sharp wallpaper + main-page glass instances only
      // (overlays render via their own internal sa-webgl-overlay-canvas so closing an overlay never leaves a ghost)
      drawWallpaperPass();

      // Blit the bottom sharp-wallpaper strip into the Mobile Bottom Dock underlay mask canvas
      // so scrolling HTML card text/borders fade out behind the dock while keeping the wallpaper crisp above the gesture pill
      if (underlayCanvas && underlayRect && underlayRect.width > 4 && underlayRect.height > 4) {
        const uw = Math.max(1, Math.round(underlayRect.width * dpr));
        const uh = Math.max(1, Math.round(underlayRect.height * dpr));
        const sx = Math.max(0, Math.round((underlayRect.left - canvasOffsetX) * dpr));
        const sy = Math.max(0, Math.round((underlayRect.top - canvasOffsetY) * dpr));
        const sw = Math.min(targetW - sx, uw);
        const sh = Math.min(targetH - sy, uh);
        const uBlitKey = `${themeKey}:${texGeneration}:${targetW}x${targetH}:${sx},${sy},${sw},${sh},${uw},${uh}`;
        if (underlayCanvas.width !== uw || underlayCanvas.height !== uh || (underlayCanvas as any).__lastBlitKey !== uBlitKey) {
          if (underlayCanvas.width !== uw || underlayCanvas.height !== uh) {
            underlayCanvas.width = uw;
            underlayCanvas.height = uh;
          }
          const uCtx = underlayCanvas.getContext('2d');
          if (uCtx && sw > 0 && sh > 0) {
            uCtx.clearRect(0, 0, uw, uh);
            uCtx.drawImage(canvas!, sx, sy, sw, sh, 0, 0, uw, uh);
            (underlayCanvas as any).__lastBlitKey = uBlitKey;
          }
        }
      }

      if (mainPageCount > 0) {
        const dockFadeStart = vw < 768 && mobileDockRect ? mobileDockRect.top + 18.0 : 99999.0;
        const dockFadeEnd = vw < 768 && mobileDockRect ? mobileDockRect.top + mobileDockRect.height - 22.0 : 99999.0;
        drawGlassSlice(0, mainPageCount, dockFadeStart, dockFadeEnd);
      }

      if (performance.now() < animEndTimestamp) {
        scheduleRender();
      }
    }

    let lastWallpaperBuildKey = '';
    let activeRequestedBuildKey = '';

    // Upload wallpaper textures (sharpTex + blurTex) when theme or viewport aspect changes
    const buildWallpaperTextures = () => {
      const t = (window as any).__sanctuaryPreviewTheme || themeRef.current || {};
      const canvasRect = canvas ? canvas.getBoundingClientRect() : null;
      const vw = Math.max(320, Math.round(canvasRect?.width || window.innerWidth));
      const vh = Math.max(240, Math.round(canvasRect?.height || window.innerHeight));
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const physW = Math.max(640, Math.round(vw * dpr));
      const physH = Math.max(360, Math.round(vh * dpr));
      const targetAspect = vw / vh;
      const parsedBlur = parseFloat(String(t.glassBlur ?? '36'));
      const rawBlur = Math.max(0, Math.min(64, isNaN(parsedBlur) ? 36 : parsedBlur));
      const parsedSat = parseFloat(String(t.glassSaturation ?? '185')) || 185;
      const [bgR, bgG, bgB] = parseHexNormalized(t.bg, [0.03, 0.04, 0.07]);
      const [txtR, txtG, txtB] = parseHexNormalized(t.text, [0.97, 0.98, 1.0]);
      const bgYiq = (bgR * 299 + bgG * 587 + bgB * 114) / 1000;
      const txtYiq = (txtR * 299 + txtG * 587 + txtB * 114) / 1000;
      const isLightTheme = bgYiq >= 0.50 || txtYiq < 0.45;
      const satPct = isLightTheme
        ? Math.max(95, Math.min(145, Math.round(118 * (parsedSat / 185))))
        : Math.max(105, Math.min(175, Math.round(135 * (parsedSat / 185))));

      const orbsKey = Array.isArray(t.volumetricOrbs)
        ? t.volumetricOrbs.map((o: any) => `${o.color}:${o.left}:${o.top}:${o.opacity}`).join(',')
        : '';
      const buildKey = `v22|${t.bgImage || ''}|${t.bg || ''}|${Boolean(t.transparentWindow)}|${rawBlur}|${satPct}|${isLightTheme ? 1 : 0}|${physW}x${physH}|${orbsKey}`;
      if (texturesReady && buildKey === lastWallpaperBuildKey) {
        scheduleRender();
        return;
      }
      activeRequestedBuildKey = buildKey;

      const canPassthrough =
        isDesktop() ||
        (typeof window !== 'undefined' && window.location.search.includes('lab_overlay=1'));
      const isPassthrough =
        canPassthrough && !t.bgImage && (t.bg === 'transparent' || Boolean(t.transparentWindow));

      // Instant 0.05ms LRU GPU texture cache hit when switching or reverting between previewed themes
      const cachedGpu = wallpaperGpuCache.get(buildKey);
      if (cachedGpu) {
        wallpaperGpuCache.delete(buildKey);
        wallpaperGpuCache.set(buildKey, cachedGpu);
        sharpTex = cachedGpu.sharp;
        blurTex = cachedGpu.blur;
        lastWallpaperBuildKey = buildKey;
        applyDominantSystemBarColors(cachedGpu.topHex, cachedGpu.bottomHex, isPassthrough, t.bg);
        texGeneration++;
        texturesReady = true;
        scheduleRender();
        return;
      }

      const uploadFromSourceCanvas = (srcCanvas: HTMLCanvasElement, forBuildKey: string) => {
        if (disposed || forBuildKey !== activeRequestedBuildKey) return;

        const entrySharp = createTex();
        const entryBlur = createTex();
        if (!entrySharp || !entryBlur) return;
        ownedTextures.add(entrySharp);
        ownedTextures.add(entryBlur);

        gl.bindTexture(gl.TEXTURE_2D, entrySharp);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);

        // Downsampled optical glass blur (480px base width + WebGL LINEAR magnification = 7x faster CPU filter with identical diffusion)
        const fullRefW = Math.min(1280, Math.max(640, Math.round(vw * 0.90)));
        const bw = Math.min(512, Math.max(360, Math.round(fullRefW * 0.40)));
        const bh = Math.max(202, Math.round(bw / targetAspect));
        const downscaleRatio = bw / fullRefW;
        const fullBlurPx = rawBlur <= 0
          ? 0
          : isLightTheme
            ? Math.max(4, Math.min(6, Math.round(rawBlur * 0.13)))
            : Math.max(4, Math.min(7, Math.round(rawBlur * 0.14)));
        const blurPx = fullBlurPx <= 0 ? 0 : Math.max(1.5, Number((fullBlurPx * downscaleRatio).toFixed(2)));
        const pad = Math.max(12, Math.ceil(blurPx * 3));

        const padCanvas = document.createElement('canvas');
        padCanvas.width = bw + pad * 2;
        padCanvas.height = bh + pad * 2;
        const padCtx = padCanvas.getContext('2d');

        const blurCanvas = document.createElement('canvas');
        blurCanvas.width = bw;
        blurCanvas.height = bh;
        const blurCtx = blurCanvas.getContext('2d');

        if (padCtx && blurCtx) {
          const sw = srcCanvas.width;
          const sh = srcCanvas.height;
          padCtx.drawImage(srcCanvas, 0, 0, sw, 1, pad, 0, bw, pad);
          padCtx.drawImage(srcCanvas, 0, sh - 1, sw, 1, pad, pad + bh, bw, pad);
          padCtx.drawImage(srcCanvas, 0, 0, 1, sh, 0, pad, pad, bh);
          padCtx.drawImage(srcCanvas, sw - 1, 0, 1, sh, pad + bw, pad, pad, bh);
          padCtx.drawImage(srcCanvas, 0, 0, sw, sh, pad, pad, bw, bh);

          const blurBright = isLightTheme ? '1.03' : '0.98';
          blurCtx.imageSmoothingEnabled = true;
          blurCtx.imageSmoothingQuality = 'medium';
          blurCtx.filter = blurPx > 0
            ? `blur(${blurPx}px) saturate(${satPct}%) brightness(${blurBright})`
            : `saturate(${satPct}%) brightness(${blurBright})`;
          blurCtx.drawImage(padCanvas, -pad, -pad, padCanvas.width, padCanvas.height);
          blurCtx.filter = 'none';

          gl.bindTexture(gl.TEXTURE_2D, entryBlur);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, blurCanvas);
        } else {
          gl.bindTexture(gl.TEXTURE_2D, entryBlur);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCanvas);
        }
        // Immediately release temporary 2D canvas backing buffers from Blink/GPU memory
        padCanvas.width = 0;
        padCanvas.height = 0;
        blurCanvas.width = 0;
        blurCanvas.height = 0;

        let resolvedTopHex = harmonizeBarColorWithTheme(18, 28, 46, t, false);
        let resolvedBottomHex = harmonizeBarColorWithTheme(12, 20, 36, t, true);

        const rawBgPath = typeof t.bgImage === 'string' ? t.bgImage.trim().split('?')[0] : '';
        const isBuiltinThemeWallpaper = /^\/themes\/[a-z0-9_-]+\.png$/i.test(rawBgPath);

        // Only run 32x32 CPU readback for custom wallpapers; built-in wallpapers already have precomputed palettes in ThemeContext
        if (!isBuiltinThemeWallpaper) {
          try {
            const sampleCanvas = document.createElement('canvas');
            sampleCanvas.width = 32;
            sampleCanvas.height = 32;
            const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
            if (sCtx) {
              sCtx.drawImage(srcCanvas, 0, 0, 32, 32);
              const imgData = sCtx.getImageData(0, 0, 32, 32).data;
              const sampleBand = (yStart: number, yEnd: number) => {
                let rSum = 0;
                let gSum = 0;
                let bSum = 0;
                let wSum = 0;
                for (let y = yStart; y < yEnd; y++) {
                  for (let x = 0; x < 32; x++) {
                    const idx = (y * 32 + x) * 4;
                    const r = imgData[idx];
                    const g = imgData[idx + 1];
                    const b = imgData[idx + 2];
                    const maxC = Math.max(r, g, b);
                    const minC = Math.min(r, g, b);
                    const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
                    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
                    const midtone = 1.0 - Math.abs(lum - 0.35);
                    const w = 1.0 + sat * 2.5 + Math.max(0, midtone) * 1.2;
                    rSum += r * w;
                    gSum += g * w;
                    bSum += b * w;
                    wSum += w;
                  }
                }
                if (wSum <= 0) return [13, 21, 38] as const;
                return [
                  Math.round(rSum / wSum),
                  Math.round(gSum / wSum),
                  Math.round(bSum / wSum),
                ] as const;
              };
              const [tr, tg, tb] = sampleBand(0, 4);
              const [br, bgC, bb] = sampleBand(28, 32);
              resolvedTopHex = harmonizeBarColorWithTheme(tr, tg, tb, t, false);
              resolvedBottomHex = harmonizeBarColorWithTheme(br, bgC, bb, t, true);
              applyDominantSystemBarColors(resolvedTopHex, resolvedBottomHex, isPassthrough, t.bg);
            }
          } catch {
            // Ignore canvas readback errors on tainted cross-origin URLs
          }
        }

        sharpTex = entrySharp;
        blurTex = entryBlur;
        lastWallpaperBuildKey = forBuildKey;

        wallpaperGpuCache.set(forBuildKey, {
          sharp: entrySharp,
          blur: entryBlur,
          topHex: resolvedTopHex,
          bottomHex: resolvedBottomHex,
        });
        if (wallpaperGpuCache.size > MAX_WALLPAPER_GPU_CACHE) {
          const oldestKey = wallpaperGpuCache.keys().next().value;
          if (oldestKey) {
            const evicted = wallpaperGpuCache.get(oldestKey);
            wallpaperGpuCache.delete(oldestKey);
            if (evicted && evicted.sharp !== sharpTex && evicted.blur !== blurTex) {
              gl.deleteTexture(evicted.sharp);
              gl.deleteTexture(evicted.blur);
              ownedTextures.delete(evicted.sharp);
              ownedTextures.delete(evicted.blur);
            }
          }
        }

        texGeneration++;
        texturesReady = true;
        if (!notifiedWebglReady) {
          notifiedWebglReady = true;
          setWebglReady(true);
          window.requestAnimationFrame(() => {
            document.documentElement.style.setProperty('--boot-bg-image', 'none');
            (window as any).__sanctuaryPreloadedWallpaper = null;
          });
        }
        scheduleRender();
        if (!(window as any).__sanctuaryBootRevealed) {
          window.requestAnimationFrame(() => {
            (window as any).__sanctuaryRevealBootWindow?.();
          });
        }
      };

      if (t.bgImage) {
        let uploaded = false;
        const handleLoadedSource = (
          loadedSource: CanvasImageSource,
          nw: number,
          nh: number
        ) => {
          if (disposed || uploaded || buildKey !== activeRequestedBuildKey) return;
          uploaded = true;
          const imgAspect = nw / Math.max(1, nh);
          let sx = 0;
          let sy = 0;
          let sw = nw;
          let sh = nh;
          if (imgAspect > targetAspect) {
            sw = nh * targetAspect;
            sx = (nw - sw) * 0.5;
          } else if (imgAspect < targetAspect) {
            sh = nw / targetAspect;
            sy = (nh - sh) * 0.5;
          }

          // Cap wallpaper source canvas at 1920px max width (even on 4K HiDPI boot) and immediately release 2D backing store after WebGL upload
          const maxSharpW = (window as any).__sanctuaryBootRevealed ? Math.min(physW, 1600) : Math.min(physW, 1920);
          const maxSharpH = Math.max(360, Math.round(maxSharpW / targetAspect));
          const sharpCanvas = document.createElement('canvas');
          sharpCanvas.width = maxSharpW;
          sharpCanvas.height = maxSharpH;
          const sCtx = sharpCanvas.getContext('2d');
          if (sCtx) {
            sCtx.imageSmoothingEnabled = true;
            sCtx.imageSmoothingQuality = (window as any).__sanctuaryBootRevealed ? 'medium' : 'high';
            sCtx.drawImage(loadedSource, sx, sy, sw, sh, 0, 0, sharpCanvas.width, sharpCanvas.height);
            uploadFromSourceCanvas(sharpCanvas, buildKey);
          }
          sharpCanvas.width = 0;
          sharpCanvas.height = 0;
        };

        const rawImgSrc = String(t.bgImage || '').trim();
        const resolvedImgSrc =
          rawImgSrc.startsWith('/themes/') && !rawImgSrc.includes('?')
            ? `${rawImgSrc}?v=liquid_v22`
            : rawImgSrc;
        const preDecodedBmp = decodedWallpaperBitmaps.get(resolvedImgSrc);
        if (preDecodedBmp) {
          handleLoadedSource(preDecodedBmp, preDecodedBmp.width || 1920, preDecodedBmp.height || 1080);
        } else {
          const preloaded = (window as any).__sanctuaryPreloadedWallpaper as HTMLImageElement | undefined;
          if (
            preloaded &&
            (window as any).__sanctuaryPreloadedWallpaperSrc === resolvedImgSrc &&
            preloaded.complete &&
            preloaded.naturalWidth > 0
          ) {
            handleLoadedSource(preloaded, preloaded.naturalWidth || 1920, preloaded.naturalHeight || 1080);
          } else {
            const isPostBoot = Boolean((window as any).__sanctuaryBootRevealed);
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.decoding = isPostBoot ? 'async' : 'sync';
            img.src = resolvedImgSrc;
            if (img.complete && img.naturalWidth > 0) {
              handleLoadedSource(img, img.naturalWidth || 1920, img.naturalHeight || 1080);
            } else if (isPostBoot && typeof img.decode === 'function') {
              img
                .decode()
                .then(() => handleLoadedSource(img, img.naturalWidth || 1920, img.naturalHeight || 1080))
                .catch(() => {
                  img.onload = () =>
                    handleLoadedSource(img, img.naturalWidth || 1920, img.naturalHeight || 1080);
                });
            } else {
              img.onload = () =>
                handleLoadedSource(img, img.naturalWidth || 1920, img.naturalHeight || 1080);
            }
          }
        }
      } else {
        const gradCanvas = document.createElement('canvas');
        gradCanvas.width = 960;
        gradCanvas.height = Math.max(360, Math.round(960 / targetAspect));
        const gCtx = gradCanvas.getContext('2d');
          if (gCtx) {
            gCtx.fillStyle = t.bg && t.bg !== 'transparent' ? t.bg : '#080b12';
            gCtx.fillRect(0, 0, gradCanvas.width, gradCanvas.height);
            const orbs = Array.isArray(t.volumetricOrbs) ? t.volumetricOrbs : [];
            for (let i = 0; i < orbs.length; i++) {
              const orb = orbs[i];
              const ox = (parseFloat(String(orb.left || '20')) / 100) * gradCanvas.width;
              const oy = (parseFloat(String(orb.top || '20')) / 100) * gradCanvas.height;
              const rad = gradCanvas.width * 0.55;
              const rg = gCtx.createRadialGradient(ox, oy, 0, ox, oy, rad);
              rg.addColorStop(0, orb.color || '#38bdf8');
              rg.addColorStop(1, 'transparent');
              gCtx.globalAlpha = Number(orb.opacity ?? 0.35);
              gCtx.fillStyle = rg;
              gCtx.fillRect(0, 0, gradCanvas.width, gradCanvas.height);
            }
            gCtx.globalAlpha = 1.0;
            uploadFromSourceCanvas(gradCanvas, buildKey);
          }
          gradCanvas.width = 0;
          gradCanvas.height = 0;
      }
    };

    let resizeTimer = 0;

    const onScroll = (e: Event) => {
      const tgt = e.target as HTMLElement | null;
      if (
        tgt &&
        tgt !== (document as any) &&
        tgt !== document.documentElement &&
        tgt !== document.body &&
        typeof tgt.closest === 'function' &&
        tgt.closest('.sa-side-panel-window, .portal-glass-modal, .sa-dropdown-popover')
      ) {
        return;
      }
      scheduleRender();
    };

    const onResize = () => {
      metaCache = new WeakMap<HTMLElement, CachedElementMeta>();
      needsElementScan = true;
      scheduleRender();
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        resizeTimer = 0;
        if (!disposed) buildWallpaperTextures();
      }, 160);
    };

    // Only animate WebGL glass during genuine shell/drawer/accordion layout geometry transitions (never card/button hover loops)
    const onTransition = (e: TransitionEvent) => {
      const prop = e.propertyName;
      if (
        prop !== 'width' &&
        prop !== 'min-width' &&
        prop !== 'max-width' &&
        prop !== 'height' &&
        prop !== 'max-height' &&
        prop !== 'grid-template-rows' &&
        prop !== 'transform' &&
        prop !== 'translate' &&
        prop !== 'margin-bottom'
      ) {
        return;
      }
      const tgt = e.target as HTMLElement | null;
      if (!tgt || tgt.id === 'sa-tooltip-portal') return;
      if (
        !tgt.classList?.contains('sa-side-panel-window') &&
        typeof tgt.closest === 'function' &&
        tgt.closest('#sa-tooltip-portal, .sa-tooltip-glass, .sa-dropdown-popover, .portal-glass-modal, .sa-side-panel-window')
      ) {
        return;
      }
      if (prop === 'transform' || prop === 'translate') {
        if (
          tgt.classList &&
          (tgt.classList.contains('sa-mobile-glass-overlay') ||
            tgt.classList.contains('sa-mobile-drawer-wrapper') ||
            tgt.tagName === 'NAV')
        ) {
          triggerAnimWindow(420);
        } else if (tgt.classList?.contains('sa-side-panel-window')) {
          scheduleRender();
        } else if (tgt.classList?.contains('sa-floating-glass-pill')) {
          metaCache.delete(tgt);
          scheduleRender();
        } else {
          const childPill = tgt.querySelector?.<HTMLElement>(':scope > .sa-floating-glass-pill');
          if (childPill) {
            metaCache.delete(childPill);
            scheduleRender();
          } else if (
            e.type === 'transitionend' &&
            (tgt.classList?.contains('glass-panel') ||
              tgt.classList?.contains('glass-surface') ||
              tgt.querySelector?.('.glass-panel, .glass-surface'))
          ) {
            scheduleRender();
          }
        }
        return;
      }
      // Run continuous RAF tracking when a major shell container or accordion resizes
      if (
        tgt.tagName === 'NAV' ||
        prop === 'grid-template-rows' ||
        tgt.classList?.contains('sa-side-panel-window') ||
        tgt.classList?.contains('sa-mobile-drawer-wrapper')
      ) {
        if (e.type === 'transitionstart') {
          triggerAnimWindow(360);
        } else {
          metaCache.delete(tgt);
          scheduleRender();
        }
        return;
      }
      if (
        e.type === 'transitionend' &&
        (tgt.classList?.contains('glass-panel') ||
          tgt.classList?.contains('glass-surface') ||
          tgt.querySelector?.('.glass-panel, .glass-surface'))
      ) {
        scheduleRender();
      }
    };

    const onAnimationEvent = (e: AnimationEvent) => {
      const tgt = e.target as HTMLElement | null;
      if (!tgt?.classList) return;
      const animName = String(e.animationName || '').toLowerCase();
      if (
        animName.includes('spin') ||
        animName.includes('pulse') ||
        animName.includes('ping') ||
        animName.includes('bounce') ||
        tgt.classList.contains('animate-spin') ||
        tgt.classList.contains('animate-pulse')
      ) {
        return;
      }
      if (
        tgt.id === 'sa-tooltip-portal' ||
        tgt.closest?.('#sa-tooltip-portal, .sa-tooltip-glass, .sa-dropdown-popover, .portal-glass-modal')
      ) {
        return;
      }
      if (
        tgt.classList.contains('sa-side-panel-window') ||
        tgt.classList.contains('sa-floating-glass-pill')
      ) {
        needsElementScan = true;
        scheduleRender();
        return;
      }
      if (tgt.closest?.('.sa-side-panel-window')) {
        return;
      }
      if (
        tgt.classList.contains('sa-mobile-glass-overlay') ||
        tgt.classList.contains('sa-mobile-drawer-wrapper')
      ) {
        needsElementScan = true;
        triggerAnimWindow(420);
        return;
      }
      // Track main-canvas view/tab entrance animations (e.g. `animate-in slide-in-from-bottom-4 duration-300/500/700`)
      // so WebGL2 Liquid Glass rects never freeze at the initial +16px keyframe offset and always lock 1:1 on settle!
      const affectsMainGlass =
        tgt.classList.contains('animate-in') ||
        tgt.classList.contains('glass-panel') ||
        tgt.classList.contains('glass-surface') ||
        Boolean(tgt.querySelector?.('.glass-panel, .glass-surface'));
      if (!affectsMainGlass) return;

      if (e.type === 'animationstart') {
        let durMs = 540;
        try {
          const rawDur = window.getComputedStyle(tgt).animationDuration || '';
          const firstToken = rawDur.split(',')[0]?.trim() || '';
          if (firstToken.endsWith('ms')) {
            durMs = (parseFloat(firstToken) || 500) + 60;
          } else if (firstToken.endsWith('s')) {
            durMs = (parseFloat(firstToken) || 0.5) * 1000 + 60;
          }
        } catch {}
        needsElementScan = true;
        triggerAnimWindow(Math.min(900, Math.max(240, Math.round(durMs))));
      } else {
        // animationend / animationcancel: redraw immediately and once more after style settle
        needsElementScan = true;
        scheduleRender();
        window.requestAnimationFrame(() => {
          if (!disposed) scheduleRender();
        });
      }
    };

    const nodeHasGlass = (n: HTMLElement): boolean => {
      if (n.nodeType !== 1 || n.classList?.contains('sa-webgl-overlay-canvas')) return false;
      if (
        n.id === 'sa-tooltip-portal' ||
        n.classList?.contains('sa-tooltip-glass') ||
        n.classList?.contains('sa-dropdown-popover') ||
        n.classList?.contains('portal-glass-modal') ||
        n.classList?.contains('portal-glass-fix')
      ) {
        return false;
      }
      return Boolean(n.matches?.(GLASS_SCAN_SELECTOR) || n.querySelector?.(GLASS_SCAN_SELECTOR));
    };

    const mutObserver = new MutationObserver((mutations) => {
      let needsRescan = false;
      let needsRedraw = false;
      let needsAnimLoop = false;

      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        const tgt = m.target as HTMLElement | null;
        if (!tgt) continue;

        // O(1) Fast-Path for attribute mutations: skip 99.7% of class/style changes on buttons/inputs/rows
        // before running any .closest() DOM ancestor walks.
        if (m.type === 'attributes') {
          if (!isRelevantGlassAttributeTarget(tgt, m.attributeName, m.oldValue)) {
            continue;
          }
          if (
            tgt.id === 'sa-tooltip-portal' ||
            tgt.classList?.contains('sa-tooltip-glass') ||
            tgt.classList?.contains('sa-dropdown-popover') ||
            tgt.classList?.contains('portal-glass-modal') ||
            tgt.classList?.contains('portal-glass-fix') ||
            tgt.closest?.('#sa-tooltip-portal, .sa-tooltip-glass, .sa-dropdown-popover, .portal-glass-modal')
          ) {
            continue;
          }
          if (
            !tgt.classList?.contains('sa-side-panel-window') &&
            !tgt.classList?.contains('sa-floating-glass-pill') &&
            tgt.closest?.('.sa-side-panel-window')
          ) {
            continue;
          }

          const cl = tgt.classList;
          const isShellOverlayTarget =
            cl?.contains('sa-side-panel-window') ||
            cl?.contains('sa-side-panel-wrapper') ||
            cl?.contains('sa-mobile-glass-overlay') ||
            cl?.contains('sa-floating-glass-pill') ||
            cl?.contains('sa-mobile-drawer-wrapper') ||
            tgt.tagName === 'NAV' ||
            tgt.hasAttribute?.('data-sa-dock');
          if (isShellOverlayTarget) {
            if (m.attributeName === 'style' || cl?.contains('sa-floating-glass-pill')) {
              metaCache.delete(tgt);
            }
            if (cl?.contains('sa-side-panel-wrapper')) {
              needsRescan = true;
            }
            needsRedraw = true;
            if (
              cl?.contains('sa-mobile-glass-overlay') ||
              cl?.contains('sa-mobile-drawer-wrapper')
            ) {
              needsAnimLoop = true;
            }
          } else if (
            m.attributeName === 'class' &&
            (cl?.contains('sa-card-has-banner-img') ||
              (m.oldValue || '').includes('sa-card-has-banner-img'))
          ) {
            needsRescan = true;
            needsRedraw = true;
          } else if (
            m.attributeName === 'class' &&
            (cl?.contains('glass-panel') || cl?.contains('glass-surface'))
          ) {
            const oldCls = m.oldValue || '';
            const wasHidden = /\b(?:hidden|invisible|opacity-0)\b/.test(oldCls);
            const isHidden =
              cl.contains('hidden') ||
              cl.contains('invisible') ||
              cl.contains('opacity-0');
            if (wasHidden !== isHidden) {
              needsRedraw = true;
            }
          }
          continue;
        }

        if (m.type === 'childList') {
          // O(1) check: ignore pure text-node mutations (input typing, counters, status labels) without DOM walks
          let hasElementNode = false;
          for (let j = 0; j < m.addedNodes.length; j++) {
            const n = m.addedNodes[j] as HTMLElement;
            if (n.nodeType === 1 && !n.classList?.contains('sa-webgl-overlay-canvas')) {
              hasElementNode = true;
              break;
            }
          }
          if (!hasElementNode) {
            for (let j = 0; j < m.removedNodes.length; j++) {
              const n = m.removedNodes[j] as HTMLElement;
              if (n.nodeType === 1 && !n.classList?.contains('sa-webgl-overlay-canvas')) {
                hasElementNode = true;
                break;
              }
            }
          }
          if (!hasElementNode) continue;

          if (
            tgt.id === 'sa-tooltip-portal' ||
            tgt.classList?.contains('sa-tooltip-glass') ||
            tgt.classList?.contains('sa-dropdown-popover') ||
            tgt.classList?.contains('portal-glass-modal') ||
            tgt.classList?.contains('portal-glass-fix') ||
            tgt.closest?.('#sa-tooltip-portal, .sa-tooltip-glass, .sa-dropdown-popover, .portal-glass-modal')
          ) {
            continue;
          }
          if (
            !tgt.classList?.contains('sa-side-panel-window') &&
            !tgt.classList?.contains('sa-floating-glass-pill') &&
            tgt.closest?.('.sa-side-panel-window')
          ) {
            continue;
          }
          if (
            tgt.closest?.('.glass-panel, nav.firefox-safe-glass') &&
            !tgt.closest?.('.sa-card-has-banner-img')
          ) {
            // Mutations inside non-banner cards or the sidebar only add/remove CSS-frosted nested surfaces
            // that are discarded from WebGL2 glass lenses unless a banner-image host or shell overlay changes.
            const BANNER_OR_OVERLAY_SELECTOR =
              '.sa-card-has-banner-img, .sa-side-panel-window, .sa-mobile-glass-overlay, .sa-floating-glass-pill';
            let hasBannerOrOverlay = false;
            for (let j = 0; j < m.addedNodes.length; j++) {
              const n = m.addedNodes[j] as HTMLElement;
              if (
                n.nodeType === 1 &&
                (n.matches?.(BANNER_OR_OVERLAY_SELECTOR) ||
                  n.querySelector?.(BANNER_OR_OVERLAY_SELECTOR))
              ) {
                hasBannerOrOverlay = true;
                break;
              }
            }
            if (!hasBannerOrOverlay) {
              for (let j = 0; j < m.removedNodes.length; j++) {
                const n = m.removedNodes[j] as HTMLElement;
                if (
                  n.nodeType === 1 &&
                  (n.matches?.(BANNER_OR_OVERLAY_SELECTOR) ||
                    n.querySelector?.(BANNER_OR_OVERLAY_SELECTOR))
                ) {
                  hasBannerOrOverlay = true;
                  break;
                }
              }
            }
            if (!hasBannerOrOverlay) {
              continue;
            }
          }

          // Fast O(1) incremental virtual-grid update: when virtualized card rows mount/unmount inside
          // a card grid container (`#vault-grid-container` / `.sa-card-grid`), update `cachedLayer0` and
          // `cachedCardChildren` in-place instead of running a full-document `querySelectorAll` scan.
          if (
            !needsElementScan &&
            !needsRescan &&
            (tgt.id === 'vault-grid-container' || tgt.classList?.contains('sa-card-grid')) &&
            !tgt.closest?.('.sa-side-panel-window, .sa-mobile-glass-overlay, .sa-floating-glass-pill')
          ) {
            const OVERLAY_CHECK_SEL =
              '.sa-side-panel-window, .sa-mobile-glass-overlay, .sa-floating-glass-pill';
            let canPatchIncrementally = true;
            const removedPanels = new Set<HTMLElement>();
            const addedPanels: HTMLElement[] = [];

            for (let j = 0; j < m.removedNodes.length; j++) {
              const n = m.removedNodes[j] as HTMLElement;
              if (n.nodeType !== 1) continue;
              if (n.matches?.(OVERLAY_CHECK_SEL) || n.querySelector?.(OVERLAY_CHECK_SEL)) {
                canPatchIncrementally = false;
                break;
              }
              if (n.classList?.contains('glass-panel')) {
                removedPanels.add(n);
              } else if (n.querySelectorAll) {
                const sub = n.querySelectorAll<HTMLElement>('.glass-panel');
                for (let k = 0; k < sub.length; k++) removedPanels.add(sub[k]);
              }
            }

            if (canPatchIncrementally) {
              for (let j = 0; j < m.addedNodes.length; j++) {
                const n = m.addedNodes[j] as HTMLElement;
                if (n.nodeType !== 1) continue;
                if (n.matches?.(OVERLAY_CHECK_SEL) || n.querySelector?.(OVERLAY_CHECK_SEL)) {
                  canPatchIncrementally = false;
                  break;
                }
                if (n.classList?.contains('glass-panel')) {
                  addedPanels.push(n);
                } else if (n.querySelectorAll) {
                  const sub = n.querySelectorAll<HTMLElement>('.glass-panel');
                  for (let k = 0; k < sub.length; k++) {
                    const p = sub[k];
                    if (!p.parentElement?.closest('.glass-panel')) {
                      addedPanels.push(p);
                    }
                  }
                }
              }
            }

            if (canPatchIncrementally) {
              if (removedPanels.size > 0) {
                cachedLayer0 = cachedLayer0.filter((el) => !removedPanels.has(el) && el.isConnected);
                removedPanels.forEach((el) => cachedCardChildren.delete(el));
                needsRedraw = true;
              }
              if (addedPanels.length > 0) {
                const existingSet = new Set(cachedLayer0);
                for (let k = 0; k < addedPanels.length; k++) {
                  const panel = addedPanels[k];
                  if (!existingSet.has(panel)) {
                    existingSet.add(panel);
                    cachedLayer0.push(panel);
                  }
                }
                needsRedraw = true;
              }
              continue;
            }
          }

          for (let j = 0; j < m.addedNodes.length; j++) {
            const n = m.addedNodes[j] as HTMLElement;
            if (n.nodeType !== 1 || n.classList?.contains('sa-webgl-overlay-canvas')) continue;
            if (
              n.id === 'sa-tooltip-portal' ||
              n.classList?.contains('sa-tooltip-glass') ||
              n.classList?.contains('sa-dropdown-popover') ||
              n.classList?.contains('portal-glass-modal') ||
              n.classList?.contains('portal-glass-fix')
            ) {
              continue;
            }
            if (nodeHasGlass(n)) {
              needsRescan = true;
              needsRedraw = true;
              if (
                n.classList?.contains('sa-mobile-glass-overlay') ||
                n.classList?.contains('sa-mobile-drawer-wrapper')
              ) {
                needsAnimLoop = true;
              }
            }
          }
          for (let j = 0; j < m.removedNodes.length; j++) {
            const n = m.removedNodes[j] as HTMLElement;
            if (n.nodeType !== 1 || n.classList?.contains('sa-webgl-overlay-canvas')) continue;
            if (
              n.id === 'sa-tooltip-portal' ||
              n.classList?.contains('sa-tooltip-glass') ||
              n.classList?.contains('sa-dropdown-popover') ||
              n.classList?.contains('portal-glass-modal') ||
              n.classList?.contains('portal-glass-fix')
            ) {
              continue;
            }
            if (nodeHasGlass(n)) {
              needsRescan = true;
              needsRedraw = true;
            }
          }
        }
      }

      if (needsRescan) {
        needsElementScan = true;
      }
      if (needsAnimLoop) {
        triggerAnimWindow(420);
      } else if (needsRedraw || needsRescan) {
        scheduleRender();
      }
    });
    const mutObserverOptions: MutationObserverInit = {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['class', 'style'],
    };
    let mutObserverConnected = true;
    mutObserver.observe(document.body, mutObserverOptions);

    let deepSleepTrimTimer = 0;
    const unsubscribePowerSleep = subscribeSanctuaryPowerState((power) => {
      if (disposed) return;
      if (power.mode === 'minimized') {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        animEndTimestamp = 0;
        if (prewarmQueueTimer) {
          window.clearTimeout(prewarmQueueTimer);
          prewarmQueueTimer = 0;
        }
        if (mutObserverConnected) {
          mutObserver.disconnect();
          mutObserverConnected = false;
        }
        if (!deepSleepTrimTimer) {
          deepSleepTrimTimer = window.setTimeout(() => {
            deepSleepTrimTimer = 0;
            if (disposed || getSanctuaryPowerState().mode !== 'minimized') return;
            // Release inactive theme GPU textures, decoded ImageBitmaps, and 2D drawer blit canvases
            // while keeping the active wallpaper's sharpTex/blurTex alive for instant 0ms restore.
            wallpaperGpuCache.forEach((entry, key) => {
              if (entry.sharp !== sharpTex && entry.blur !== blurTex) {
                gl.deleteTexture(entry.sharp);
                gl.deleteTexture(entry.blur);
                ownedTextures.delete(entry.sharp);
                ownedTextures.delete(entry.blur);
                wallpaperGpuCache.delete(key);
              }
            });
            decodedWallpaperBitmaps.forEach((bmp) => {
              bmp.close();
            });
            decodedWallpaperBitmaps.clear();
            overlayBlitBitmapCache.forEach((bmpCanvas) => {
              bmpCanvas.width = 0;
              bmpCanvas.height = 0;
            });
            overlayBlitBitmapCache.clear();
          }, 12000);
        }
      } else {
        if (deepSleepTrimTimer) {
          window.clearTimeout(deepSleepTrimTimer);
          deepSleepTrimTimer = 0;
        }
        if (!mutObserverConnected) {
          mutObserver.observe(document.body, mutObserverOptions);
          mutObserverConnected = true;
          needsElementScan = true;
          scheduleRender();
        }
      }
    });

    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('transitionstart', onTransition, { capture: true, passive: true });
    window.addEventListener('transitionend', onTransition, { capture: true, passive: true });
    window.addEventListener('animationstart', onAnimationEvent, { capture: true, passive: true });
    window.addEventListener('animationend', onAnimationEvent, { capture: true, passive: true });
    window.addEventListener('animationcancel', onAnimationEvent, { capture: true, passive: true });

    (window as any).__sanctuaryRebuildWebGLGlass = () => {
      buildWallpaperTextures();
    };
    (window as any).__sanctuaryPrewarmThemeWallpapers = (themesList: any[]) => {
      if (
        disposed ||
        typeof createImageBitmap !== 'function' ||
        !Array.isArray(themesList) ||
        themesList.length === 0
      ) {
        return;
      }
      if (prewarmQueueTimer) {
        window.clearTimeout(prewarmQueueTimer);
        prewarmQueueTimer = 0;
      }

      const urlsToDecode: string[] = [];
      const seenUrls = new Set<string>();
      for (const rawTh of themesList) {
        const rawImgSrc = typeof rawTh?.bgImage === 'string' ? rawTh.bgImage.trim() : '';
        if (!rawImgSrc) continue;
        const resolvedImgSrc =
          rawImgSrc.startsWith('/themes/') && !rawImgSrc.includes('?')
            ? `${rawImgSrc}?v=liquid_v22`
            : rawImgSrc;
        if (
          !resolvedImgSrc.startsWith('/') &&
          !resolvedImgSrc.startsWith('https://') &&
          !resolvedImgSrc.startsWith('data:') &&
          !resolvedImgSrc.startsWith('blob:')
        ) {
          continue;
        }
        if (
          decodedWallpaperBitmaps.has(resolvedImgSrc) ||
          inflightBitmapDecodes.has(resolvedImgSrc) ||
          seenUrls.has(resolvedImgSrc)
        ) {
          continue;
        }
        seenUrls.add(resolvedImgSrc);
        urlsToDecode.push(resolvedImgSrc);
        if (urlsToDecode.length >= MAX_DECODED_BITMAP_CACHE - 2) break;
      }

      // 100% off-main-thread worker-pool ImageBitmap decoding (zero main-thread <canvas> or gl.texImage2D stalls)
      const pumpNext = () => {
        if (disposed || urlsToDecode.length === 0 || getSanctuaryPowerState().mode !== 'active') return;
        const srcUrl = urlsToDecode.shift()!;
        if (decodedWallpaperBitmaps.has(srcUrl) || inflightBitmapDecodes.has(srcUrl)) {
          prewarmQueueTimer = window.setTimeout(pumpNext, 120);
          return;
        }
        inflightBitmapDecodes.add(srcUrl);
        fetch(srcUrl)
          .then((r) => r.blob())
          .then((blob) =>
            createImageBitmap(blob, {
              resizeWidth: 1600,
              resizeQuality: 'medium',
            }).catch(() => createImageBitmap(blob))
          )
          .then((bmp) => {
            inflightBitmapDecodes.delete(srcUrl);
            if (disposed) {
              bmp.close();
              return;
            }
            decodedWallpaperBitmaps.set(srcUrl, bmp);
            if (decodedWallpaperBitmaps.size > MAX_DECODED_BITMAP_CACHE) {
              const oldest = decodedWallpaperBitmaps.keys().next().value;
              if (oldest) {
                const oldBmp = decodedWallpaperBitmaps.get(oldest);
                decodedWallpaperBitmaps.delete(oldest);
                oldBmp?.close();
              }
            }
            prewarmQueueTimer = window.setTimeout(pumpNext, 140);
          })
          .catch(() => {
            inflightBitmapDecodes.delete(srcUrl);
            prewarmQueueTimer = window.setTimeout(pumpNext, 140);
          });
      };

      prewarmQueueTimer = window.setTimeout(pumpNext, 280);
    };
    (window as any).__sanctuaryRenderWebGLGlass = (rescan = false, sync = false) => {
      if (rescan) {
        metaCache = new WeakMap<HTMLElement, CachedElementMeta>();
        needsElementScan = true;
      }
      if (sync) {
        renderFrame();
      } else {
        scheduleRender();
      }
    };

    return () => {
      disposed = true;
      unsubscribePowerSleep();
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeTimer) window.clearTimeout(resizeTimer);
      if (prewarmQueueTimer) window.clearTimeout(prewarmQueueTimer);
      if (deepSleepTrimTimer) window.clearTimeout(deepSleepTrimTimer);
      mutObserver.disconnect();
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('transitionstart', onTransition, true);
      window.removeEventListener('transitionend', onTransition, true);
      window.removeEventListener('animationstart', onAnimationEvent, true);
      window.removeEventListener('animationend', onAnimationEvent, true);
      window.removeEventListener('animationcancel', onAnimationEvent, true);
      decodedWallpaperBitmaps.forEach((bmp) => {
        bmp.close();
      });
      decodedWallpaperBitmaps.clear();
      inflightBitmapDecodes.clear();
      overlayBlitBitmapCache.forEach((bmpCanvas) => {
        bmpCanvas.width = 0;
        bmpCanvas.height = 0;
      });
      overlayBlitBitmapCache.clear();
      ownedTextures.forEach((tex) => {
        gl.deleteTexture(tex);
      });
      ownedTextures.clear();
      wallpaperGpuCache.clear();
      gl.deleteBuffer(instanceVbo);
      gl.deleteVertexArray(bgVao);
      gl.deleteVertexArray(glassVao);
      gl.deleteProgram(bgProg);
      gl.deleteProgram(glassProg);
    };
  }, [SHADER_REV]);

  useEffect(() => {
    (window as any).__sanctuaryRebuildWebGLGlass?.();
  }, [
    currentTheme.bgImage,
    currentTheme.bg,
    currentTheme.transparentWindow,
    currentTheme.glassBlur,
    currentTheme.glassSaturation,
    currentTheme.ambientOrb,
  ]);

  const prevRadiusRef = useRef<string>(String(currentTheme.radius || ''));

  useEffect(() => {
    const nextR = String(currentTheme.radius || '');
    const radiusChanged = prevRadiusRef.current !== nextR;
    prevRadiusRef.current = nextR;
    (window as any).__sanctuaryRenderWebGLGlass?.(radiusChanged);
  }, [
    currentTheme.glassOpacity,
    currentTheme.glassSpecular,
    currentTheme.glassRefraction,
    currentTheme.glassBezel,
    currentTheme.glassShadow,
    currentTheme.glassBorderOpacity,
    currentTheme.panelTint,
    currentTheme.sidebar,
    currentTheme.accent,
    currentTheme.text,
    currentTheme.radius,
    currentTheme.transparentWindow,
  ]);

  const canPassthrough =
    isDesktop() ||
    (typeof window !== 'undefined' && window.location.search.includes('lab_overlay=1'));
  const isTransparentPassthrough =
    canPassthrough &&
    !effectiveRenderTheme.bgImage &&
    (effectiveRenderTheme.bg === 'transparent' || Boolean(effectiveRenderTheme.transparentWindow));
  const rawThemeBgImage = String(effectiveRenderTheme.bgImage || '').trim();
  const resolvedThemeBgImage =
    rawThemeBgImage.startsWith('/themes/') && !rawThemeBgImage.includes('?')
      ? `${rawThemeBgImage}?v=liquid_v22`
      : rawThemeBgImage;
  const showDomFallbackWallpaper = isLinuxDesktop() || !webglReady;

  return (
    <div
      className="fixed inset-0 pointer-events-none z-[0] overflow-hidden"
      style={{
        width: '100vw',
        height: isDesktop() ? '100%' : 'max(100%, 100dvh, 100lvh)',
        minHeight: '100lvh',
        backgroundColor: isTransparentPassthrough
          ? 'transparent'
          : 'var(--bg, #040812)',
        backgroundImage:
          showDomFallbackWallpaper && resolvedThemeBgImage
            ? `url("${resolvedThemeBgImage}")`
            : undefined,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
        backgroundRepeat: 'no-repeat',
      }}
    >
      {/* Fallback image layer strictly during initial boot (or Linux native CSS mode) so WebGL wallpaper swaps never decode synchronously on the main thread */}
      {showDomFallbackWallpaper && resolvedThemeBgImage ? (
        <img
          src={resolvedThemeBgImage}
          alt=""
          decoding="sync"
          fetchPriority="high"
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover object-center opacity-100 pointer-events-none select-none"
        />
      ) : !resolvedThemeBgImage && !isTransparentPassthrough ? (
        <div
          className="absolute inset-0 rounded-[inherit] w-full h-full opacity-100"
          style={{ background: 'var(--bgGradient)' }}
        />
      ) : null}

      {/* Volumetric Aero-Mesh Orbs for Non-Wallpaper Themes */}
      {!effectiveRenderTheme.bgImage && !isLinuxDesktop() && ambientOrb && volumetricOrbs && volumetricOrbs.length > 0 ? (
        <div className="absolute inset-0 rounded-[inherit] w-full h-full">
          {volumetricOrbs.map((orb: any, index: number) => (
            <div
              key={`${effectiveRenderTheme.name || 'theme'}-${index}`}
              className={`absolute rounded-full pointer-events-none ${orb.blendMode || 'mix-blend-screen'}`}
              style={{
                backgroundColor: orb.color,
                top: orb.top,
                left: orb.left,
                width: orb.width || '120vw',
                height: orb.height || '120vh',
                filter: `blur(${orb.blur})`,
                opacity: orb.opacity || 0.5,
                animation: `${orb.animation || 'ambient-drift'} ${orb.duration || '60s'} ease-in-out infinite alternate`,
              }}
            />
          ))}
        </div>
      ) : null}

      {/* Full-Viewport WebGL2 Instanced SDF Liquid Glass Engine (Disabled on Linux WebKitGTK where native CSS glass is used) */}
      {!isLinuxDesktop() && (
        <canvas
          ref={canvasRef}
          className="absolute inset-0 w-full h-full pointer-events-none select-none z-[2]"
        />
      )}

      {effectiveRenderTheme.scanlines && (
        <div
          className="absolute inset-0 rounded-[inherit] w-full h-full pointer-events-none opacity-20 z-[3]"
          style={{
            background: 'linear-gradient(to bottom, rgba(255,255,255,0), rgba(255,255,255,0) 50%, rgba(0,0,0,0.2) 50%, rgba(0,0,0,0.2))',
            backgroundSize: '100% 4px',
          }}
        />
      )}

      {/* Mobile System Bar Dominant-Color Feather Gradients (auto-hidden when true edge-to-edge is active) */}
      <div
        className="sa-mobile-top-bar-feather md:hidden absolute top-0 inset-x-0 h-[56px] pointer-events-none select-none z-[3]"
        style={{
          background:
            'linear-gradient(to bottom, var(--sa-top-bar-blend, #1d2737) 0%, color-mix(in srgb, var(--sa-top-bar-blend, #1d2737) 58%, transparent) 42%, transparent 100%)',
        }}
      />
      <div
        className="sa-mobile-bottom-bar-feather md:hidden absolute bottom-0 inset-x-0 h-[64px] pointer-events-none select-none z-[3]"
        style={{
          background:
            'linear-gradient(to top, var(--sa-bottom-bar-blend, #0e2244) 0%, color-mix(in srgb, var(--sa-bottom-bar-blend, #0e2244) 62%, transparent) 45%, transparent 100%)',
        }}
      />
    </div>
  );
});

