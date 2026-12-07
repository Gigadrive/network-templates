// The built-in pictures. Each is drawn from a fixed seed, so every browser draws the same
// picture without downloading one. All of them are 3:2 and drawn on a 1800 by 1200 grid,
// scaled to whatever canvas they are given.

export const ART_WIDTH = 1800;
export const ART_HEIGHT = 1200;

/** A small seeded random number generator (mulberry32): the same seed gives the same numbers. */
export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = ART_WIDTH;
const H = ART_HEIGHT;

function mix(a, b, t) {
  const pa = a.match(/\w\w/g).map((x) => parseInt(x, 16));
  const pb = b.match(/\w\w/g).map((x) => parseInt(x, 16));
  return `rgb(${pa.map((value, i) => Math.round(value + (pb[i] - value) * t)).join(',')})`;
}

function dusk(ctx, rand) {
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.7);
  sky.addColorStop(0, '#1f2350');
  sky.addColorStop(0.45, '#7b4a7e');
  sky.addColorStop(0.8, '#e07a6a');
  sky.addColorStop(1, '#f6b979');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < 220; i++) {
    const y = rand() * H * 0.4;
    ctx.globalAlpha = (1 - y / (H * 0.4)) * (0.4 + rand() * 0.6);
    ctx.fillStyle = '#fff6e8';
    ctx.beginPath();
    ctx.arc(rand() * W, y, 0.8 + rand() * 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const sun = { x: W * 0.66, y: H * 0.5, r: 120 };
  const glow = ctx.createRadialGradient(sun.x, sun.y, sun.r * 0.6, sun.x, sun.y, sun.r * 4);
  glow.addColorStop(0, 'rgba(255,214,150,0.55)');
  glow.addColorStop(1, 'rgba(255,214,150,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffe3a8';
  ctx.beginPath();
  ctx.arc(sun.x, sun.y, sun.r, 0, Math.PI * 2);
  ctx.fill();

  const layers = 7;
  for (let layer = 0; layer < layers; layer++) {
    const t = layer / (layers - 1);
    const base = H * (0.42 + t * 0.48);
    const waves = [0, 1, 2].map(() => ({ f: 0.002 + rand() * 0.006, p: rand() * 10, a: 20 + rand() * (40 + t * 60) }));
    ctx.fillStyle = mix('9a6a96', '1a1633', t);
    ctx.beginPath();
    ctx.moveTo(0, H);
    const ridge = [];
    for (let x = 0; x <= W; x += 10) {
      const y = base - waves.reduce((sum, w) => sum + Math.sin(x * w.f + w.p) * w.a, 0);
      ridge.push([x, y]);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    // Pines along the nearer ridges.
    if (layer >= 3) {
      const count = 14 + layer * 10;
      for (let i = 0; i < count; i++) {
        const [x, y] = ridge[Math.floor(rand() * ridge.length)];
        const height = (18 + rand() * 30) * (0.6 + t);
        ctx.beginPath();
        ctx.moveTo(x, y - height);
        ctx.lineTo(x - height * 0.28, y + 4);
        ctx.lineTo(x + height * 0.28, y + 4);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  ctx.strokeStyle = '#2a1f3d';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (let i = 0; i < 9; i++) {
    const x = W * 0.25 + rand() * W * 0.35;
    const y = H * 0.18 + rand() * H * 0.2;
    const s = 10 + rand() * 12;
    ctx.beginPath();
    ctx.moveTo(x - s, y - s * 0.4);
    ctx.quadraticCurveTo(x - s * 0.4, y - s * 0.5, x, y);
    ctx.quadraticCurveTo(x + s * 0.4, y - s * 0.5, x + s, y - s * 0.4);
    ctx.stroke();
  }
}

function tiles(ctx, rand) {
  const palette = ['#f2c14e', '#f78154', '#4d9078', '#b4436c', '#3c6e71', '#ecd9b4', '#284b63', '#e9724c', '#8fb996', '#5b507a'];
  const size = 150;
  const pick = () => palette[Math.floor(rand() * palette.length)];
  for (let row = 0; row < H / size; row++) {
    for (let col = 0; col < W / size; col++) {
      const x = col * size;
      const y = row * size;
      const back = pick();
      let front = pick();
      while (front === back) front = pick();
      ctx.fillStyle = back;
      ctx.fillRect(x, y, size, size);
      ctx.save();
      ctx.translate(x + size / 2, y + size / 2);
      ctx.rotate(Math.floor(rand() * 4) * (Math.PI / 2));
      ctx.translate(-size / 2, -size / 2);
      const kind = Math.floor(rand() * 5);
      ctx.fillStyle = front;
      ctx.strokeStyle = front;
      if (kind === 0) {
        // Two quarter circles in opposite corners.
        for (const [cx, cy] of [[0, 0], [size, size]]) {
          ctx.beginPath();
          ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (kind === 1) {
        // Rings around one corner.
        ctx.lineWidth = size / 12;
        for (let r = size / 6; r < size * 1.2; r += size / 5) {
          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI / 2);
          ctx.stroke();
        }
      } else if (kind === 2) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(size, 0);
        ctx.lineTo(0, size);
        ctx.closePath();
        ctx.fill();
      } else if (kind === 3) {
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = back;
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size * 0.14, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(size / 2, 0, size / 2, 0, Math.PI);
        ctx.fill();
        ctx.fillStyle = pick();
        ctx.beginPath();
        ctx.arc(size / 2, size, size / 4, Math.PI, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}

function meadow(ctx, rand) {
  const sky = ctx.createLinearGradient(0, 0, 0, H * 0.55);
  sky.addColorStop(0, '#5aa0d8');
  sky.addColorStop(1, '#cfe6f2');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  for (let cloud = 0; cloud < 6; cloud++) {
    const cx = rand() * W;
    const cy = 80 + rand() * 260;
    for (let puff = 0; puff < 7; puff++) {
      ctx.beginPath();
      ctx.ellipse(cx + (puff - 3) * 38 + rand() * 20, cy + rand() * 24, 50 + rand() * 40, 30 + rand() * 20, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Far hills and a line of trees.
  ctx.fillStyle = '#8bb7a2';
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 20) ctx.lineTo(x, H * 0.5 - Math.sin(x * 0.004 + 1) * 40 - Math.sin(x * 0.011) * 15);
  ctx.lineTo(W, H);
  ctx.fill();
  for (let i = 0; i < 70; i++) {
    const x = rand() * W;
    ctx.fillStyle = mix('3f7a52', '2c5a3c', rand());
    ctx.beginPath();
    ctx.ellipse(x, H * 0.53 - rand() * 20, 18 + rand() * 24, 26 + rand() * 30, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const field = ctx.createLinearGradient(0, H * 0.55, 0, H);
  field.addColorStop(0, '#7fb24a');
  field.addColorStop(1, '#3f7a2a');
  ctx.fillStyle = field;
  ctx.beginPath();
  ctx.moveTo(0, H);
  for (let x = 0; x <= W; x += 20) ctx.lineTo(x, H * 0.58 - Math.sin(x * 0.003 + 2) * 25);
  ctx.lineTo(W, H);
  ctx.fill();

  // One big tree.
  const tx = W * 0.2;
  const ty = H * 0.62;
  ctx.fillStyle = '#5b3d26';
  ctx.beginPath();
  ctx.moveTo(tx - 22, ty + 40);
  ctx.lineTo(tx - 12, ty - 220);
  ctx.lineTo(tx + 12, ty - 220);
  ctx.lineTo(tx + 26, ty + 40);
  ctx.fill();
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = mix('4f8f3a', '2d6129', rand());
    ctx.beginPath();
    ctx.arc(tx + (rand() - 0.5) * 300, ty - 260 + (rand() - 0.5) * 180, 60 + rand() * 50, 0, Math.PI * 2);
    ctx.fill();
  }

  const colors = ['#f4d35e', '#ee964b', '#f95738', '#ffffff', '#b388eb', '#f78fb3', '#ffd6e0'];
  for (let i = 0; i < 1400; i++) {
    const depth = rand();
    const y = H * 0.6 + depth * depth * H * 0.4;
    const x = rand() * W;
    const r = 2 + depth * 10;
    ctx.strokeStyle = 'rgba(40,90,30,0.7)';
    ctx.lineWidth = 1 + depth * 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 6, y + r * 2.5);
    ctx.stroke();
    ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(120,70,0,0.55)';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.35, 0, Math.PI * 2);
    ctx.fill();
  }
}

function harbour(ctx, rand) {
  const horizon = H * 0.62;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#0a1330');
  sky.addColorStop(1, '#2f4677');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, horizon);

  for (let i = 0; i < 260; i++) {
    ctx.globalAlpha = 0.3 + rand() * 0.7;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(rand() * W, rand() * horizon * 0.7, 1.5 + rand() * 1.5, 1.5 + rand() * 1.5);
  }
  ctx.globalAlpha = 1;

  const moon = { x: W * 0.8, y: H * 0.17, r: 70 };
  ctx.fillStyle = '#f4efd8';
  ctx.beginPath();
  ctx.arc(moon.x, moon.y, moon.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(180,170,140,0.45)';
  for (const [dx, dy, r] of [[-20, -15, 14], [18, 10, 10], [-5, 28, 8], [25, -25, 6]]) {
    ctx.beginPath();
    ctx.arc(moon.x + dx, moon.y + dy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Two rows of buildings: a hazy back row and a darker front row with lit windows.
  const lights = [];
  for (const [shade, minH, maxH, lit] of [['22305a', 180, 420, 0.12], ['121a36', 120, 330, 0.3]]) {
    let x = -20;
    while (x < W) {
      const width = 60 + rand() * 110;
      const height = minH + rand() * (maxH - minH);
      const top = horizon - height;
      ctx.fillStyle = `#${shade}`;
      ctx.fillRect(x, top, width, height);
      if (rand() < 0.25) ctx.fillRect(x + width * 0.4, top - 40, 6, 40);
      for (let wy = top + 14; wy < horizon - 14; wy += 22) {
        for (let wx = x + 10; wx < x + width - 14; wx += 18) {
          if (rand() < lit) {
            const color = rand() < 0.8 ? '#ffd27a' : '#9fd3ff';
            ctx.fillStyle = color;
            ctx.fillRect(wx, wy, 8, 11);
            lights.push([wx, wy, color]);
          }
        }
      }
      x += width + rand() * 8;
    }
  }

  const water = ctx.createLinearGradient(0, horizon, 0, H);
  water.addColorStop(0, '#1b2a52');
  water.addColorStop(1, '#070d22');
  ctx.fillStyle = water;
  ctx.fillRect(0, horizon, W, H - horizon);
  // Reflections: each lit window smeared downwards on the water.
  for (const [wx, wy, color] of lights) {
    const depth = horizon - wy;
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = color;
    for (let k = 0; k < 4; k++) {
      ctx.fillRect(wx + (rand() - 0.5) * 6, horizon + depth * 0.9 + k * 9 + rand() * 6, 8 + rand() * 6, 3);
    }
  }
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = '#f4efd8';
  for (let k = 0; k < 18; k++) ctx.fillRect(moon.x - 40 + (rand() - 0.5) * 50, horizon + 20 + k * 22, 60 + rand() * 50, 4);
  ctx.globalAlpha = 1;

  // Boats on the water.
  for (let i = 0; i < 5; i++) {
    const bx = 120 + rand() * (W - 300);
    const by = horizon + 60 + rand() * (H - horizon - 140);
    const s = 0.7 + ((by - horizon) / (H - horizon)) * 1.2;
    ctx.fillStyle = '#05091a';
    ctx.beginPath();
    ctx.moveTo(bx - 70 * s, by);
    ctx.lineTo(bx + 70 * s, by);
    ctx.lineTo(bx + 50 * s, by + 22 * s);
    ctx.lineTo(bx - 50 * s, by + 22 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(bx - 2 * s, by - 110 * s, 4 * s, 110 * s);
    ctx.beginPath();
    ctx.moveTo(bx + 4 * s, by - 105 * s);
    ctx.lineTo(bx + 60 * s, by - 8 * s);
    ctx.lineTo(bx + 4 * s, by - 8 * s);
    ctx.closePath();
    ctx.fillStyle = '#e8e2cf';
    ctx.fill();
    ctx.fillStyle = '#ffcf6b';
    ctx.beginPath();
    ctx.arc(bx - 2 * s, by - 112 * s, 4 * s, 0, Math.PI * 2);
    ctx.fill();
  }
}

const PAINTERS = { dusk: [dusk, 11], tiles: [tiles, 23], meadow: [meadow, 37], harbour: [harbour, 53] };

/** Draws a built-in picture filling the canvas. */
export function drawArt(canvas, name) {
  const ctx = canvas.getContext('2d');
  const [paint, seed] = PAINTERS[name] ?? PAINTERS.tiles;
  ctx.save();
  ctx.scale(canvas.width / W, canvas.height / H);
  paint(ctx, random(seed));
  ctx.restore();
  return canvas;
}
