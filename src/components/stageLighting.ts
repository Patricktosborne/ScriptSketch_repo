import { StageAssetInstance, StageLight, StageLightPose, StageWall, VectorElement } from '../types';
import { getWorldAssetShadows } from './stageAssets';

export interface StageShadowActor {
  x: number;
  y: number;
  radius: number;
}

export interface ActorLightingResult {
  /** Whether the scene has any active lights (when false, actor renders flat/unshaded) */
  hasLights: boolean;
  /** Total illumination reaching this actor (0 = deep shadow, 1+ = brightly lit) */
  totalLight: number;
  /** Primary (strongest) light hitting this actor */
  keyLight?: { angleRad: number; color: string; strength: number };
  /** Secondary / Rim light coming from a different angle or dedicated Rim fixture */
  rimLight?: { angleRad: number; color: string; strength: number; brightEdge?: boolean };
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

function angleDiffRad(a: number, b: number): number {
  let d = ((a - b + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

/**
 * Approximates directional key, fill, and rim lighting hitting a character icon,
 * including shadow occlusion by walls and shadow-casting drawn lines.
 */
export function computeActorLighting(
  actorPos: { x: number; y: number },
  lights: { light: StageLight; pose: StageLightPose }[],
  walls: StageWall[],
  props: VectorElement[],
  assets: StageAssetInstance[] = []
): ActorLightingResult {
  if (lights.length === 0) {
    return { hasLights: false, totalLight: 1 };
  }

  // Gather occluding segments (walls + shadow-casting props)
  const occluders: { ax: number; ay: number; bx: number; by: number }[] = collectPropSegments(props);
  for (const w of walls) {
    for (let i = 0; i < w.points.length - 1; i++) {
      occluders.push({
        ax: w.points[i].x,
        ay: w.points[i].y,
        bx: w.points[i + 1].x,
        by: w.points[i + 1].y,
      });
    }
  }
  for (const a of assets) {
    const ash = getWorldAssetShadows(a);
    if (ash.height < 0.65) continue; // half-height furniture doesn't block head/shoulder key light
    for (const e of ash.edges) {
      occluders.push({ ax: e.ax, ay: e.ay, bx: e.bx, by: e.by });
    }
  }

  const keyHits: { angleRad: number; color: string; strength: number }[] = [];
  const rimOnlyHits: { angleRad: number; color: string; strength: number }[] = [];
  let totalLight = 0;

  for (const { light, pose } of lights) {
    const dx = pose.x - actorPos.x;
    const dy = pose.y - actorPos.y;
    const dist = Math.hypot(dx, dy);
    const radius = Math.max(80, light.radius);
    const effectiveRadius = light.isRimOnly ? radius * 1.5 : radius;
    if (dist > effectiveRadius) continue;

    // Direction FROM actor TOWARD light (world radians)
    const dirToLight = Math.atan2(dy, dx);
    // Direction FROM light TOWARD actor
    const dirFromLight = Math.atan2(-dy, -dx);

    let angularFactor = 1;
    if (light.kind === 'cone') {
      const halfCone = (light.coneAngle ?? Math.PI / 3) * 0.5;
      const diff = angleDiffRad(dirFromLight, pose.angle);
      if (light.isRimOnly) {
        // Smooth optical fade-on / fade-off across the outer cone edge (50%..115% of halfCone)
        const outerLimit = halfCone * 1.15;
        if (diff >= outerLimit) continue;
        const innerFull = halfCone * 0.5;
        if (diff > innerFull) {
          const t = Math.max(0, Math.min(1, (diff - innerFull) / Math.max(1e-4, outerLimit - innerFull)));
          // Smoothstep cosine falloff: 1 -> 0 seamlessly at cone edge
          angularFactor = 0.5 * (1 + Math.cos(t * Math.PI));
        }
      } else {
        if (diff > halfCone * 1.08) continue;
        if (diff > halfCone * 0.75) {
          const t = Math.max(0, Math.min(1, (diff - halfCone * 0.75) / (halfCone * 0.33)));
          angularFactor = 0.5 * (1 + Math.cos(t * Math.PI));
        }
      }
    } else if (light.kind === 'area') {
      const fx = Math.cos(pose.angle);
      const fy = Math.sin(pose.angle);
      const fwdDist = -dx * fx + -dy * fy;
      if (fwdDist < -12) continue; // behind softbox
      const sideDist = Math.abs(-dx * -fy + -dy * fx);
      const barW = Math.max(10, light.width ?? 140);
      const halfW = barW * 0.5;
      const sizeFactor = Math.max(0, Math.min(1, (barW - 10) / 180));
      const edgeFeatherRatio = 0.04 + sizeFactor * 0.42;
      const fwd = Math.max(0, fwdDist);
      const innerSide = halfW * (1 - 0.12 * sizeFactor) + fwd * (0.42 - edgeFeatherRatio * 0.48);
      const outerSide = halfW * (1 + 0.08 * sizeFactor) + fwd * (0.42 + edgeFeatherRatio * 0.55);
      if (sideDist >= outerSide) continue;
      if (sideDist > innerSide) {
        const t = Math.max(0, Math.min(1, (sideDist - innerSide) / Math.max(1e-4, outerSide - innerSide)));
        angularFactor = 0.5 * (1 + Math.cos(t * Math.PI));
      }
    }

    // Check wall/line occlusion between actor and light
    let occluded = false;
    if (dist > 14) {
      for (const seg of occluders) {
        if (segmentsIntersect(actorPos.x, actorPos.y, pose.x, pose.y, seg.ax, seg.ay, seg.bx, seg.by)) {
          occluded = true;
          break;
        }
      }
    }

    const falloff = light.isRimOnly
      ? Math.pow(Math.max(0, 1 - dist / effectiveRadius), 0.78)
      : Math.pow(Math.max(0, 1 - dist / effectiveRadius), 1.15);
    const rawStrength = falloff * light.intensity * angularFactor * (occluded ? 0.08 : 1);
    const strength = light.isRimOnly ? Math.min(1, rawStrength * 1.45) : rawStrength;
    if (strength > 0.04) {
      if (light.isRimOnly) {
        rimOnlyHits.push({ angleRad: dirToLight, color: light.color, strength });
      } else {
        totalLight += strength;
        keyHits.push({ angleRad: dirToLight, color: light.color, strength });
      }
    }
  }

  keyHits.sort((a, b) => b.strength - a.strength);
  rimOnlyHits.sort((a, b) => b.strength - a.strength);

  const keyLight = keyHits[0];
  let rimLight: { angleRad: number; color: string; strength: number; brightEdge?: boolean } | undefined;
  if (rimOnlyHits.length > 0) {
    rimLight = { ...rimOnlyHits[0], brightEdge: true };
  } else if (keyLight) {
    const secondary = keyHits.find((h) => h !== keyLight && angleDiffRad(h.angleRad, keyLight.angleRad) > 0.85);
    if (secondary) rimLight = { ...secondary, brightEdge: false };
  }

  return {
    hasLights: true,
    totalLight: Math.min(1.5, totalLight),
    keyLight,
    rimLight,
  };
}

export interface StageLightingRenderParams {
  ctx: CanvasRenderingContext2D;
  offscreen: HTMLCanvasElement;
  width: number;
  height: number;
  dpr: number;
  pan: { x: number; y: number };
  zoom: number;
  rotationDeg: number;
  lights: { light: StageLight; pose: StageLightPose }[];
  walls: StageWall[];
  actors: StageShadowActor[];
  props: VectorElement[];
  assets?: StageAssetInstance[];
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return { r, g, b };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return { r, g, b };
  }
  return { r: 255, g: 235, b: 195 };
}

/**
 * Similar-triangles shadow cast distance from light height H_L over an occluder of height H_O.
 * Low light height -> dramatic long shadows; high light height -> short tight shadows.
 */
function computeShadowExtension(
  distFromLight: number,
  lightHeight: number,
  occluderHeight: number,
  maxReach: number
): number {
  if (lightHeight <= occluderHeight + 0.03) return maxReach;
  const ext = distFromLight * (occluderHeight / (lightHeight - occluderHeight));
  return Math.min(maxReach, Math.max(3, ext));
}

function castSegmentShadow(
  octx: CanvasRenderingContext2D,
  lx: number,
  ly: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  lightHeight: number,
  occluderHeight: number,
  maxReach: number
) {
  const dxA = ax - lx;
  const dyA = ay - ly;
  const dA = Math.hypot(dxA, dyA);
  const dxB = bx - lx;
  const dyB = by - ly;
  const dB = Math.hypot(dxB, dyB);

  if (dA < 1 || dB < 1) return;
  if (dA > maxReach && dB > maxReach) return;

  const extA = computeShadowExtension(dA, lightHeight, occluderHeight, maxReach * 1.45);
  const extB = computeShadowExtension(dB, lightHeight, occluderHeight, maxReach * 1.45);

  const a2x = ax + (dxA / dA) * extA;
  const a2y = ay + (dyA / dA) * extA;
  const b2x = bx + (dxB / dB) * extB;
  const b2y = by + (dyB / dB) * extB;

  octx.beginPath();
  octx.moveTo(ax, ay);
  octx.lineTo(bx, by);
  octx.lineTo(b2x, b2y);
  octx.lineTo(a2x, a2y);
  octx.closePath();
  octx.fill();
}

function castActorShadow(
  octx: CanvasRenderingContext2D,
  lx: number,
  ly: number,
  cx: number,
  cy: number,
  r: number,
  lightHeight: number,
  occluderHeight: number,
  maxReach: number
) {
  const dx = cx - lx;
  const dy = cy - ly;
  const d = Math.hypot(dx, dy);
  if (d <= r + 1 || d > maxReach + r) return;

  const theta = Math.atan2(dy, dx);
  const alpha = Math.asin(Math.min(0.99, r / d));

  // Exact tangent points on the actor's silhouette circle
  const t1Angle = theta - (Math.PI / 2 - alpha);
  const t2Angle = theta + (Math.PI / 2 - alpha);
  const t1x = cx + Math.cos(t1Angle) * r;
  const t1y = cy + Math.sin(t1Angle) * r;
  const t2x = cx + Math.cos(t2Angle) * r;
  const t2y = cy + Math.sin(t2Angle) * r;

  const ext = computeShadowExtension(d, lightHeight, occluderHeight, maxReach * 1.45);

  const ray1 = theta - alpha;
  const ray2 = theta + alpha;
  const p1x = t1x + Math.cos(ray1) * ext;
  const p1y = t1y + Math.sin(ray1) * ext;
  const p2x = t2x + Math.cos(ray2) * ext;
  const p2y = t2y + Math.sin(ray2) * ext;

  // Shadow umbra wedge
  octx.beginPath();
  octx.moveTo(t1x, t1y);
  octx.lineTo(t2x, t2y);
  octx.lineTo(p2x, p2y);
  octx.lineTo(p1x, p1y);
  octx.closePath();
  octx.fill();

  // Rounded shadow cap at projected tip so character shadows feel organic
  const tipX = cx + Math.cos(theta) * ext;
  const tipY = cy + Math.sin(theta) * ext;
  const tipR = Math.min(maxReach * 0.5, r * (1 + ext / Math.max(12, d)));
  octx.beginPath();
  octx.arc(tipX, tipY, tipR, 0, Math.PI * 2);
  octx.fill();
}

function collectPropSegments(props: VectorElement[]): { ax: number; ay: number; bx: number; by: number }[] {
  const segs: { ax: number; ay: number; bx: number; by: number }[] = [];
  for (const el of props) {
    // Only cast shadows from elements explicitly drawn with Cast Shadows enabled
    if (!el.castShadow) continue;
    if (el.kind === 'fill') {
      const pts = el.points;
      if (pts.length < 3) continue;
      const step = Math.max(1, Math.floor(pts.length / 28));
      for (let i = 0; i < pts.length; i += step) {
        const nextIdx = (i + step) % pts.length;
        segs.push({
          ax: pts[i].x,
          ay: pts[i].y,
          bx: pts[nextIdx].x,
          by: pts[nextIdx].y,
        });
      }
    } else if (el.kind === 'stroke') {
      const pts = el.points;
      if (pts.length < 2) continue;
      const step = Math.max(1, Math.floor(pts.length / 24));
      for (let i = 0; i < pts.length - step; i += step) {
        segs.push({
          ax: pts[i].x,
          ay: pts[i].y,
          bx: pts[i + step].x,
          by: pts[i + step].y,
        });
      }
      const last = pts[pts.length - 1];
      const prev = pts[Math.max(0, pts.length - 1 - step)];
      if (prev !== last) {
        segs.push({ ax: prev.x, ay: prev.y, bx: last.x, by: last.y });
      }
    }
  }
  return segs;
}

const shadowScratchPool = new WeakMap<
  HTMLCanvasElement,
  { mask: HTMLCanvasElement; single: HTMLCanvasElement }
>();

function getShadowScratch(key: HTMLCanvasElement, pw: number, ph: number) {
  let entry = shadowScratchPool.get(key);
  if (!entry) {
    entry = {
      mask: document.createElement('canvas'),
      single: document.createElement('canvas'),
    };
    shadowScratchPool.set(key, entry);
  }
  if (entry.mask.width !== pw || entry.mask.height !== ph) {
    entry.mask.width = pw;
    entry.mask.height = ph;
  }
  if (entry.single.width !== pw || entry.single.height !== ph) {
    entry.single.width = pw;
    entry.single.height = ph;
  }
  return entry;
}

/**
 * Computes physical emitter sample points for realistic contact-hardening penumbra shadows:
 * - Hard small sources (sourceSize <= 6): 1 crisp sample
 * - Soft Point / Cone sources (e.g. China Ball, diffused Fresnel): 5-9 samples across emitter diameter
 * - Flat Area / Softbox / Tube lights: 7-9 samples evenly spaced across the physical emitting bar width
 */
function getLightEmitterSamples(
  light: StageLight,
  pose: StageLightPose
): { pts: { x: number; y: number }[]; softnessPx: number } {
  if (light.kind === 'area') {
    const barW = Math.max(10, light.width ?? 140);
    const halfW = barW * 0.5;
    // Perpendicular unit vector along the emitting bar
    const px = -Math.sin(pose.angle);
    const py = Math.cos(pose.angle);
    // Slightly behind the bar face so shadows wrap cleanly from the bank edges
    const backX = pose.x - Math.cos(pose.angle) * Math.min(6, barW * 0.25);
    const backY = pose.y - Math.sin(pose.angle) * Math.min(6, barW * 0.25);
    const sampleCount = barW >= 180 ? 9 : barW >= 40 ? 7 : 5;
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const t = (i / (sampleCount - 1)) * 2 - 1; // -1 .. +1
      pts.push({
        x: backX + px * (t * halfW),
        y: backY + py * (t * halfW),
      });
    }
    return { pts, softnessPx: Math.min(4.5, barW * 0.018) };
  }

  const size = Math.max(0, light.sourceSize ?? 2);
  if (size <= 2) {
    return { pts: [{ x: pose.x, y: pose.y }], softnessPx: 0 };
  }

  const r = size * 0.5;
  const pts: { x: number; y: number }[] = [{ x: pose.x, y: pose.y }];
  const ringCount = size >= 40 ? 8 : 6;
  for (let i = 0; i < ringCount; i++) {
    const a = (i / ringCount) * Math.PI * 2;
    pts.push({
      x: pose.x + Math.cos(a) * r,
      y: pose.y + Math.sin(a) * r,
    });
  }
  return { pts, softnessPx: Math.min(4.0, Math.max(0.8, size * 0.04)) };
}

/**
 * Renders real-time 2D ray-cast lighting & height-controlled soft penumbra shadows onto the stage lighting canvas.
 * When no lights exist in the scene, clears the canvas completely so the 50% grey stage is unshaded.
 */
export function renderStageLighting({
  ctx,
  offscreen,
  width,
  height,
  dpr,
  pan,
  zoom,
  rotationDeg,
  lights,
  walls,
  actors,
  props,
  assets = [],
}: StageLightingRenderParams) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width * dpr, height * dpr);

  // Dedicated Rim / Backlight fixtures only kiss character edges and do NOT cast floor light or floor shadows
  const groundLights = lights.filter(({ light }) => !light.isRimOnly);
  if (groundLights.length === 0) {
    ctx.restore();
    return;
  }

  // Ensure offscreen canvas matches viewport pixel size
  const pw = Math.max(1, Math.round(width * dpr));
  const ph = Math.max(1, Math.round(height * dpr));
  if (offscreen.width !== pw || offscreen.height !== ph) {
    offscreen.width = pw;
    offscreen.height = ph;
  }
  const octx = offscreen.getContext('2d');
  if (!octx) {
    ctx.restore();
    return;
  }

  const propSegs = collectPropSegments(props);
  const assetShadows = assets.map((a) => getWorldAssetShadows(a));
  const rotRad = (rotationDeg * Math.PI) / 180;

  // 1. Lay down moody ambient darkness veil so unlit regions drop into shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.50)';
  ctx.fillRect(0, 0, pw, ph);

  // 2. For each ground light: build its shadowed beam on offscreen canvas, punch through darkness, then add color glow
  for (const { light, pose } of groundLights) {
    const { r, g, b } = hexToRgb(light.color);
    const radius = Math.max(80, light.radius);
    const intensity = Math.max(0.15, Math.min(1, light.intensity));
    const lightHeight = Math.max(0.15, Math.min(3.5, light.height));

    octx.save();
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, pw, ph);

    // Apply exact same world transform as the SVG & Vector Canvas
    octx.scale(dpr, dpr);
    octx.translate(width / 2 + pan.x, height / 2 + pan.y);
    octx.rotate(rotRad);
    octx.scale(zoom, zoom);

    // Draw illumination pool (Point, Cone, or Flat Area / Softbox)
    octx.save();

    if (light.kind === 'area') {
      // Soft-edged Flat Area / Softbox cone: edges feather progressively softer as Size increases,
      // and sharpen into a crisp beam as Size approaches the minimum (10).
      const barW = Math.max(10, light.width ?? 140);
      const halfW = barW * 0.5;
      const sizeFactor = Math.max(0, Math.min(1, (barW - 10) / 180));
      const edgeFeatherRatio = 0.04 + sizeFactor * 0.42;

      const innerNear = halfW * (1 - 0.12 * sizeFactor);
      const outerNear = halfW * (1 + 0.08 * sizeFactor);
      const innerFar = halfW + radius * (0.42 - edgeFeatherRatio * 0.48);
      const outerFar = halfW + radius * (0.42 + edgeFeatherRatio * 0.55);

      octx.translate(pose.x, pose.y);
      octx.rotate(pose.angle);

      const linGrad = octx.createLinearGradient(0, 0, radius, 0);
      linGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
      linGrad.addColorStop(0.4, `rgba(${r}, ${g}, ${b}, 0.68)`);
      linGrad.addColorStop(0.78, `rgba(${r}, ${g}, ${b}, 0.22)`);
      linGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

      octx.fillStyle = linGrad;
      octx.globalCompositeOperation = 'lighter';
      const layers = 10;
      for (let k = 0; k < layers; k++) {
        const frac = k / (layers - 1);
        const nearY = innerNear + (outerNear - innerNear) * frac;
        const farY = innerFar + (outerFar - innerFar) * frac;
        octx.globalAlpha = 1 / layers;
        octx.beginPath();
        octx.moveTo(0, -nearY);
        octx.lineTo(radius, -farY);
        octx.lineTo(radius, farY);
        octx.lineTo(0, nearY);
        octx.closePath();
        octx.fill();
      }
      octx.globalAlpha = 1;
      octx.globalCompositeOperation = 'source-over';
    } else if (light.kind === 'cone') {
      // Soft-edged cone beam: layered angular fan radiating from the lens so edges are crisp/hard
      // near the source and grow progressively softer further out!
      const halfCone = (light.coneAngle ?? Math.PI / 3) * 0.5;
      const grad = octx.createRadialGradient(pose.x, pose.y, 4, pose.x, pose.y, radius);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
      grad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, 0.65)`);
      grad.addColorStop(0.8, `rgba(${r}, ${g}, ${b}, 0.22)`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      octx.fillStyle = grad;

      const layers = 8;
      for (let k = 0; k < layers; k++) {
        // Fan from tight inner core (0.72 * halfCone) out to soft outer spill (1.16 * halfCone)
        const frac = k / (layers - 1);
        const span = halfCone * (0.72 + frac * 0.44);
        octx.globalAlpha = 1 / layers;
        octx.beginPath();
        octx.moveTo(pose.x, pose.y);
        octx.arc(pose.x, pose.y, radius, pose.angle - span, pose.angle + span);
        octx.closePath();
        octx.fill();
      }
      octx.globalAlpha = 1;
    } else {
      const grad = octx.createRadialGradient(pose.x, pose.y, 4, pose.x, pose.y, radius);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
      grad.addColorStop(0.45, `rgba(${r}, ${g}, ${b}, 0.65)`);
      grad.addColorStop(0.8, `rgba(${r}, ${g}, ${b}, 0.22)`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

      octx.fillStyle = grad;
      octx.beginPath();
      octx.arc(pose.x, pose.y, radius, 0, Math.PI * 2);
      octx.fill();
    }
    octx.restore();

    // Carve physically-motivated penumbra shadows based on light emitter size!
    const { pts: samplePts, softnessPx } = getLightEmitterSamples(light, pose);

    if (samplePts.length <= 1) {
      // Pinpoint hard source -> single crisp pass directly onto offscreen
      const sp = samplePts[0] || pose;
      octx.globalCompositeOperation = 'destination-out';
      octx.fillStyle = '#000000';
      for (const wall of walls) {
        const wHeight = wall.height ?? 0.85;
        for (let i = 0; i < wall.points.length - 1; i++) {
          const a = wall.points[i];
          const b = wall.points[i + 1];
          castSegmentShadow(octx, sp.x, sp.y, a.x, a.y, b.x, b.y, lightHeight, wHeight, radius);
        }
      }
      for (const actor of actors) {
        castActorShadow(octx, sp.x, sp.y, actor.x, actor.y, actor.radius, lightHeight, 0.55, radius);
      }
      for (const seg of propSegs) {
        castSegmentShadow(octx, sp.x, sp.y, seg.ax, seg.ay, seg.bx, seg.by, lightHeight, 0.72, radius);
      }
      for (const ash of assetShadows) {
        for (const e of ash.edges) {
          // When light is above a half-height object (table, sofa, car), only cast from far/back-facing edges so the top stays lit!
          if (e.nx !== undefined && e.ny !== undefined && lightHeight > ash.height + 0.04) {
            const mx = (e.ax + e.bx) * 0.5;
            const my = (e.ay + e.by) * 0.5;
            if ((mx - sp.x) * e.nx + (my - sp.y) * e.ny <= 0) continue;
          }
          castSegmentShadow(octx, sp.x, sp.y, e.ax, e.ay, e.bx, e.by, lightHeight, ash.height, radius);
        }
        for (const c of ash.circles) {
          castActorShadow(octx, sp.x, sp.y, c.cx, c.cy, c.r, lightHeight, ash.height, radius);
        }
      }
    } else {
      // Multi-sample physical penumbra accumulation: crisp contact umbra + soft widening penumbra!
      const { mask, single } = getShadowScratch(offscreen, pw, ph);
      const mctx = mask.getContext('2d');
      const sctx = single.getContext('2d');
      if (mctx && sctx) {
        mctx.save();
        mctx.setTransform(1, 0, 0, 1, 0, 0);
        mctx.clearRect(0, 0, pw, ph);
        mctx.globalCompositeOperation = 'source-over';

        const sampleWeight = 1 / samplePts.length;

        for (const sp of samplePts) {
          sctx.save();
          sctx.setTransform(1, 0, 0, 1, 0, 0);
          sctx.clearRect(0, 0, pw, ph);
          sctx.scale(dpr, dpr);
          sctx.translate(width / 2 + pan.x, height / 2 + pan.y);
          sctx.rotate(rotRad);
          sctx.scale(zoom, zoom);
          sctx.fillStyle = '#000000';

          for (const wall of walls) {
            const wHeight = wall.height ?? 0.85;
            for (let i = 0; i < wall.points.length - 1; i++) {
              const a = wall.points[i];
              const b = wall.points[i + 1];
              castSegmentShadow(sctx, sp.x, sp.y, a.x, a.y, b.x, b.y, lightHeight, wHeight, radius);
            }
          }
          for (const actor of actors) {
            castActorShadow(sctx, sp.x, sp.y, actor.x, actor.y, actor.radius, lightHeight, 0.55, radius);
          }
          for (const seg of propSegs) {
            castSegmentShadow(sctx, sp.x, sp.y, seg.ax, seg.ay, seg.bx, seg.by, lightHeight, 0.72, radius);
          }
          for (const ash of assetShadows) {
            for (const e of ash.edges) {
              if (e.nx !== undefined && e.ny !== undefined && lightHeight > ash.height + 0.04) {
                const mx = (e.ax + e.bx) * 0.5;
                const my = (e.ay + e.by) * 0.5;
                if ((mx - sp.x) * e.nx + (my - sp.y) * e.ny <= 0) continue;
              }
              castSegmentShadow(sctx, sp.x, sp.y, e.ax, e.ay, e.bx, e.by, lightHeight, ash.height, radius);
            }
            for (const c of ash.circles) {
              castActorShadow(sctx, sp.x, sp.y, c.cx, c.cy, c.r, lightHeight, ash.height, radius);
            }
          }
          sctx.restore();

          // Accumulate this sample's shadow occlusion into the penumbra mask
          mctx.globalAlpha = sampleWeight;
          mctx.drawImage(single, 0, 0);
        }
        mctx.restore();

        // Carve the accumulated soft penumbra mask out of this light's illumination pool
        octx.save();
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.globalCompositeOperation = 'destination-out';
        if (softnessPx > 0.4 && 'filter' in octx) {
          octx.filter = `blur(${(softnessPx * dpr * Math.min(1.5, Math.max(0.5, zoom))).toFixed(1)}px)`;
        }
        octx.drawImage(mask, 0, 0);
        octx.filter = 'none';
        octx.restore();
      }
    }

    octx.restore();

    // Punch lit areas out of the ambient darkness veil
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = Math.min(0.95, intensity * 0.94);
    ctx.drawImage(offscreen, 0, 0);
    ctx.restore();

    // Add subtle colored light mood wash on top
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = intensity * 0.28;
    ctx.drawImage(offscreen, 0, 0);
    ctx.restore();
  }

  ctx.restore();
}
