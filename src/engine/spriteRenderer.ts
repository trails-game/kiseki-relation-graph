import * as THREE from 'three';
import { EntityType, getEntityTypeMeta, ResolvedNode } from '../types/graph';

const imageCache = new Map<string, HTMLImageElement | 'loading' | 'error'>();
const imageListeners = new Map<string, Set<() => void>>();

export function removeAvatarListener(url: string | undefined, cb: () => void) {
  if (!url) return;
  const set = imageListeners.get(url);
  if (set) {
    set.delete(cb);
    if (set.size === 0) {
      imageListeners.delete(url);
    }
  }
}

/**
 * Loads an external avatar URL with CORS enabled (`Access-Control-Allow-Origin: *`)
 * and notifies both 3D Sprite textures and 2D Canvas views when ready.
 */
export function requestAvatarImage(
  url: string | undefined,
  onReady?: () => void
): HTMLImageElement | null {
  if (!url || !/^(https?:\/\/|\/)/i.test(url.trim())) return null;
  const cached = imageCache.get(url);
  if (cached instanceof HTMLImageElement) {
    return cached;
  }
  if (cached === 'error') {
    return null;
  }
  if (onReady) {
    if (!imageListeners.has(url)) {
      imageListeners.set(url, new Set());
    }
    imageListeners.get(url)!.add(onReady);
  }
  if (cached === 'loading') {
    return null;
  }

  imageCache.set(url, 'loading');
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    imageCache.set(url, img);
    const callbacks = imageListeners.get(url);
    if (callbacks) {
      const cbs = [...callbacks];
      imageListeners.delete(url);
      cbs.forEach((cb) => cb());
    }
  };
  img.onerror = () => {
    imageCache.set(url, 'error');
    imageListeners.delete(url);
  };
  img.src = url;
  return null;
}

function drawPolygonPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  rotation = -Math.PI / 2
) {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const angle = rotation + (i * Math.PI * 2) / sides;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function drawNodeShapePath(
  ctx: CanvasRenderingContext2D,
  entityType: EntityType,
  cx: number,
  cy: number,
  r: number
) {
  switch (entityType) {
    case 'nation':
      // 8-sided regal octagon
      drawPolygonPath(ctx, cx, cy, r, 8, Math.PI / 8);
      break;
    case 'organization':
      // Tactical hexagon
      drawPolygonPath(ctx, cx, cy, r, 6, -Math.PI / 2);
      break;
    case 'family':
      // Heraldic rounded diamond / shield
      drawPolygonPath(ctx, cx, cy, r * 1.06, 4, -Math.PI / 2);
      break;
    case 'school':
      // 6-pointed martial crest / hexagram-octagon
      drawPolygonPath(ctx, cx, cy, r, 6, 0);
      break;
    case 'character':
    default:
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.closePath();
      break;
  }
}

function drawFallbackEmblem(
  ctx: CanvasRenderingContext2D,
  node: ResolvedNode,
  cx: number,
  cy: number,
  r: number,
  accent: string
) {
  // Subtle geometric glyph + bold Chinese character monogram
  ctx.save();
  ctx.strokeStyle = `${accent}55`;
  ctx.lineWidth = Math.max(1.5, r * 0.05);

  if (node.entityType === 'nation') {
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
  } else if (node.entityType === 'school') {
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.52, cy - r * 0.52);
    ctx.lineTo(cx + r * 0.52, cy + r * 0.52);
    ctx.moveTo(cx + r * 0.52, cy - r * 0.52);
    ctx.lineTo(cx - r * 0.52, cy + r * 0.52);
    ctx.stroke();
  }

  const label = node.name.replace(/[《》()（）·\s]/g, '');
  const monogram = label.slice(0, node.entityType === 'character' ? 1 : 2);
  ctx.fillStyle = '#f8fafc';
  ctx.font = `700 ${Math.round(r * (monogram.length > 1 ? 0.68 : 0.88))}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = accent;
  ctx.shadowBlur = r * 0.25;
  ctx.fillText(monogram, cx, cy + r * 0.03);
  ctx.restore();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number
) {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const SPRITE_BASE_W = 320;
const SPRITE_BASE_H = 352; // Multiple of 32 so [2.5, 1.25, 0.625, 0.3125] yield exact integer sizes 800x880 -> 400x440 -> 200x220 -> 100x110
const SPRITE_MIP_SCALES = [2.5, 1.25, 0.625, 0.3125] as const;

/**
 * Progressively step-halves high-res source avatars by <= 2x per step before the final
 * Canvas 2D drawImage pass, avoiding Skia's single-pass >2x downscale pixel skipping on
 * fine anime line-art (eyes, hair strands, crests).
 */
function getStepDownsampledSource(
  img: HTMLImageElement,
  targetPhysW: number,
  targetPhysH: number
): { source: CanvasImageSource; width: number; height: number } {
  let curW = img.naturalWidth || img.width;
  let curH = img.naturalHeight || img.height;
  if (curW <= 0 || curH <= 0) {
    return { source: img, width: 1, height: 1 };
  }
  let src: CanvasImageSource = img;
  while (curW > targetPhysW * 1.85 && curH > targetPhysH * 1.85) {
    const nextW = Math.max(1, Math.round(curW * 0.5));
    const nextH = Math.max(1, Math.round(curH * 0.5));
    const step = document.createElement('canvas');
    step.width = nextW;
    step.height = nextH;
    const sctx = step.getContext('2d')!;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';
    sctx.drawImage(src, 0, 0, nextW, nextH);
    src = step;
    curW = nextW;
    curH = nextH;
  }
  return { source: src, width: curW, height: curH };
}

export function applySupersampledSpriteMipBias(material: THREE.SpriteMaterial) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vMapUv, -0.55 );
        diffuseColor *= sampledDiffuseColor;
      #endif`
    );
  };
  material.customProgramCacheKey = () => 'kr-sprite-lod-bias-055';
}

export function renderCompositeSpriteCanvas(
  canvas: HTMLCanvasElement,
  node: ResolvedNode,
  img: HTMLImageElement | null,
  dpr = 2.5
) {
  const W = SPRITE_BASE_W;
  const H = SPRITE_BASE_H;
  const targetW = Math.round(W * dpr);
  const targetH = Math.round(H * dpr);
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const meta = getEntityTypeMeta(node.entityType);
  const accent = meta.color;
  const cx = W / 2;
  const cy = 122;
  const r =
    node.entityType === 'nation'
      ? 92
      : node.entityType === 'organization'
        ? 82
        : node.entityType === 'school' || node.entityType === 'family'
          ? 76
          : 72;

  // Outer ambient glow
  const grad = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 1.3);
  grad.addColorStop(0, `${accent}55`);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.3, 0, Math.PI * 2);
  ctx.fill();

  // Clipped interior (portrait or dark gradient + monogram)
  ctx.save();
  drawNodeShapePath(ctx, node.entityType, cx, cy, r);
  ctx.clip();

  const bgGrad = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  bgGrad.addColorStop(0, '#16223b');
  bgGrad.addColorStop(1, '#090e1c');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(cx - r - 4, cy - r - 4, (r + 4) * 2, (r + 4) * 2);

  if (img) {
    // Cover-fit image cleanly inside shape using step-halved source for crisp downsampling
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    const scale = Math.max((r * 2) / srcW, (r * 2) / srcH);
    const dw = srcW * scale;
    const dh = srcH * scale;
    const stepped = getStepDownsampledSource(img, dw * dpr, dh * dpr);
    ctx.drawImage(stepped.source, cx - dw / 2, cy - dh / 2, dw, dh);
  } else {
    drawFallbackEmblem(ctx, node, cx, cy, r, accent);
  }
  ctx.restore();

  // Crisp primary border ring
  ctx.save();
  drawNodeShapePath(ctx, node.entityType, cx, cy, r);
  ctx.strokeStyle = accent;
  ctx.lineWidth = node.entityType === 'nation' ? 7 : 5.5;
  ctx.stroke();

  if (node.entityType === 'nation' || node.isBridgeNode) {
    drawNodeShapePath(ctx, node.entityType, cx, cy, r + 9);
    ctx.strokeStyle = `${accent}77`;
    ctx.lineWidth = 2.2;
    if (node.isBridgeNode && node.entityType === 'character') {
      ctx.setLineDash([8, 6]);
    }
    ctx.stroke();
  }
  ctx.restore();

  // Cross-arc evolution badge on top-right of avatar
  if (node.hasEvolution) {
    const bx = cx + r * 0.72;
    const by = cy - r * 0.72;
    ctx.save();
    ctx.beginPath();
    ctx.arc(bx, by, 18, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fbbf24';
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.font = '700 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('✦', bx, by + 1);
    ctx.restore();
  }

  // Nameplate pill underneath
  ctx.save();
  const fontSize = node.entityType === 'nation' ? 28 : 25;
  ctx.font = `700 ${fontSize}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  const displayName = node.name.length > 9 ? `${node.name.slice(0, 8)}…` : node.name;
  const textWidth = ctx.measureText(displayName).width;
  const pillW = Math.min(W - 14, Math.max(108, textWidth + 36));
  const pillH = node.title ? 68 : 44;
  const pillX = cx - pillW / 2;
  const pillY = cy + r + 14;

  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 14);
  ctx.fillStyle = 'rgba(7, 12, 26, 0.90)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = `${accent}88`;
  ctx.stroke();

  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(displayName, cx, pillY + 23);

  if (node.title) {
    ctx.font = '500 17px "Noto Sans SC", "PingFang SC", sans-serif';
    ctx.fillStyle = '#94a3b8';
    const sub = node.title.length > 13 ? `${node.title.slice(0, 12)}…` : node.title;
    ctx.fillText(sub, cx, pillY + 50);
  }
  ctx.restore();
}

const MAX_SPRITE_CANVAS_CACHE = 240;
const spriteMipmapCache = new Map<string, HTMLCanvasElement[]>();

function buildSpriteAppearanceKey(node: ResolvedNode, hasLoadedImg: boolean): string {
  return [
    node.entityType,
    node.name,
    node.title ?? '',
    node.isBridgeNode ? '1' : '0',
    node.hasEvolution ? '1' : '0',
    hasLoadedImg ? (node.avatarUrl ?? '') : '__fallback__',
  ].join('\u001f');
}

function getOrRenderSpriteMipmaps(
  node: ResolvedNode,
  img: HTMLImageElement | null
): HTMLCanvasElement[] {
  const key = buildSpriteAppearanceKey(node, img !== null);
  const hit = spriteMipmapCache.get(key);
  if (hit) {
    // Refresh LRU order
    spriteMipmapCache.delete(key);
    spriteMipmapCache.set(key, hit);
    return hit;
  }

  const mipmaps = SPRITE_MIP_SCALES.map((scale) => {
    const canvas = document.createElement('canvas');
    renderCompositeSpriteCanvas(canvas, node, img, scale);
    return canvas;
  });

  spriteMipmapCache.set(key, mipmaps);
  if (spriteMipmapCache.size > MAX_SPRITE_CANVAS_CACHE) {
    const oldestKey = spriteMipmapCache.keys().next().value;
    if (oldestKey !== undefined) {
      spriteMipmapCache.delete(oldestKey);
    }
  }
  return mipmaps;
}

function createMipmappedSpriteTexture(mipmaps: HTMLCanvasElement[]): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(mipmaps[0]);
  texture.mipmaps = mipmaps as unknown as ImageData[];
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapNearestFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

/**
 * Builds a single-draw-call Three.js Sprite combining portrait/crest + nameplate,
 * backed by an LRU-cached vector-rasterized 2D canvas mipmap chain so close-up,
 * mid-range, and distant 3D nodes keep crisp glyph and portrait edges.
 */
export function createNodeThreeSprite(node: ResolvedNode): THREE.Sprite {
  let disposed = false;
  let activeTexture: THREE.CanvasTexture | null = null;

  const onImgReady = () => {
    if (disposed) return;
    const loaded = requestAvatarImage(node.avatarUrl);
    if (!loaded) return;
    const nextTexture = createMipmappedSpriteTexture(getOrRenderSpriteMipmaps(node, loaded));
    const prevTexture = activeTexture;
    activeTexture = nextTexture;
    material.map = nextTexture;
    material.needsUpdate = true;
    prevTexture?.dispose();
  };

  const initialImg = requestAvatarImage(node.avatarUrl, onImgReady);
  activeTexture = createMipmappedSpriteTexture(getOrRenderSpriteMipmaps(node, initialImg));

  const material = new THREE.SpriteMaterial({
    map: activeTexture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  applySupersampledSpriteMipBias(material);

  const sprite = new THREE.Sprite(material);
  // Render node sprites strictly above 3D link cylinders (renderOrder=10) and below edge labels (30);
  // Three.js sorts transparent renderOrder=20 sprites back-to-front by camera Z every frame.
  sprite.renderOrder = 20;
  sprite.userData.dispose = () => {
    if (disposed) return;
    disposed = true;
    removeAvatarListener(node.avatarUrl, onImgReady);
    activeTexture?.dispose();
    activeTexture = null;
    material.dispose();
  };
  const scaleBase =
    node.entityType === 'nation'
      ? 34
      : node.entityType === 'organization'
        ? 27
        : node.entityType === 'school' || node.entityType === 'family'
          ? 24
          : 21;
  sprite.scale.set(scaleBase, scaleBase * (SPRITE_BASE_H / SPRITE_BASE_W), 1);
  return sprite;
}
