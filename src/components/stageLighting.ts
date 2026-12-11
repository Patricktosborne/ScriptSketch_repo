import { StageLight, StageLightPose, StageWall, VectorElement } from '../types';

export interface StageShadowActor {
  x: number;
  y: number;
  radius: number;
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

/**
 * Renders real-time 2D ray-cast lighting & height-controlled shadows onto the stage lighting canvas.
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
}: StageLightingRenderParams) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width * dpr, height * dpr);

  if (lights.length === 0) {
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
  const rotRad = (rotationDeg * Math.PI) / 180;

  // 1. Lay down moody ambient darkness veil so unlit regions drop into shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.50)';
  ctx.fillRect(0, 0, pw, ph);

  // 2. For each light: build its shadowed beam on offscreen canvas, punch through darkness, then add color glow
  for (const { light, pose } of lights) {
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
    let shadowOriginX = pose.x;
    let shadowOriginY = pose.y;

    if (light.kind === 'area') {
      const barW = Math.max(40, light.width ?? 140);
      const halfW = barW * 0.5;
      const spreadSide = halfW + radius * 0.45;
      // Place shadow origin slightly behind the softbox bar so shadows fan gently across the bank width
      shadowOriginX = pose.x - Math.cos(pose.angle) * (barW * 0.22);
      shadowOriginY = pose.y - Math.sin(pose.angle) * (barW * 0.22);

      octx.translate(pose.x, pose.y);
      octx.rotate(pose.angle);

      const linGrad = octx.createLinearGradient(0, 0, radius, 0);
      linGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 1)`);
      linGrad.addColorStop(0.4, `rgba(${r}, ${g}, ${b}, 0.68)`);
      linGrad.addColorStop(0.78, `rgba(${r}, ${g}, ${b}, 0.22)`);
      linGrad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);

      octx.fillStyle = linGrad;
      octx.beginPath();
      octx.moveTo(0, -halfW);
      octx.lineTo(radius, -spreadSide);
      octx.lineTo(radius, spreadSide);
      octx.lineTo(0, halfW);
      octx.closePath();
      octx.fill();
    } else {
      if (light.kind === 'cone') {
        const halfCone = (light.coneAngle ?? Math.PI / 3) * 0.5;
        octx.beginPath();
        octx.moveTo(pose.x, pose.y);
        octx.arc(pose.x, pose.y, radius, pose.angle - halfCone, pose.angle + halfCone);
        octx.closePath();
        octx.clip();
      }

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

    // Carve ray-cast shadows out of this light's beam!
    octx.globalCompositeOperation = 'destination-out';
    octx.fillStyle = '#000000';

    // a) Walls (tallest occluders -> height 0.85)
    for (const wall of walls) {
      const wHeight = wall.height ?? 0.85;
      for (let i = 0; i < wall.points.length - 1; i++) {
        const a = wall.points[i];
        const b = wall.points[i + 1];
        castSegmentShadow(octx, shadowOriginX, shadowOriginY, a.x, a.y, b.x, b.y, lightHeight, wHeight, radius);
      }
    }

    // b) Characters (mid-height occluders -> height 0.55)
    for (const actor of actors) {
      castActorShadow(octx, shadowOriginX, shadowOriginY, actor.x, actor.y, actor.radius, lightHeight, 0.55, radius);
    }

    // c) Drawn Shadow-Casting Lines & Props (height 0.72 so drawn walls/props cast bold shadows)
    for (const seg of propSegs) {
      castSegmentShadow(octx, shadowOriginX, shadowOriginY, seg.ax, seg.ay, seg.bx, seg.by, lightHeight, 0.72, radius);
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
