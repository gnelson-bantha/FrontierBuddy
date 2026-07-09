// @ts-check
// FrontierBuddy renderer: draws a pixel-art covered wagon + ox trundling
// right-to-left across a virtual pixel grid, stopping to speak status messages.
// All art is drawn programmatically from a character-grid sprite; no images ship.

(function () {
  'use strict';

  const vscode = acquireVsCodeApi();
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('trail'));
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));

  // ---- Virtual pixel grid (wide + short, like a panel strip) ----
  // VH is fixed for consistent vertical detail; VW is recomputed on resize so
  // the scene always fills 100% of the panel width (no letterbox margins).
  let VW = 320;
  const VH = 90;
  const GROUND_Y = 62; // top of the ground band; the wagon stands here.

  // Device-space transform, recomputed on resize.
  let scale = 3;
  let offsetX = 0;
  let offsetY = 0;

  // ---- Palette ----
  const COLORS = {
    sky: '#000000',
    ground: '#2fb62f',
    mountain: '#b84fd8',
    snow: '#ffffff',
    W: '#ffffff', // canvas + ox
    o: '#d0601a', // orange frame + harness
    b: '#3aa0e6', // blue canvas stripes + water
    waterLight: '#8fd0f5',
    dirt: '#9a6a34',
    dirtDark: '#5e3d1c',
    rock: '#9a9a9a',
    rockLight: '#cfcfcf',
    rockDark: '#4f4f4f',
    fireRed: '#e23a1a',
    fireOrange: '#ff8c1a',
    fireYellow: '#ffd24a',
    burntGround: '#c1441b',
    char: '#2e211d',
    ink: '#101010',
    bubble: '#ffffff'
  };

  // ---- Sprite: ox + covered wagon, facing left. One char per pixel. ----
  // '.' transparent, 'W' white, 'o' orange, 'b' blue.
  // The base grid holds the ox (horns, skull, pronounced muzzle, orange scarf,
  // body) and the wagon (canvas, body, frame, tongue). The two round wheels +
  // axle and the ox's legs are drawn separately so the walk cycle never disturbs
  // the wheels (which fixes the old duplicate-wheel and white-halo artifacts).
  const SPRITE = [
    '........................................WWW.....',
    '...........................WW...........WWWWW...',
    '...........................WWW........WoWWWWWW..',
    '..........................WWWWWWWoooooooWWWWWWW.',
    '..........................WWWWWWWoooooooWWWWWWW.',
    '.........................WWWWWWWWoooooooWWWWWWWW',
    '.........................WWWWWWWWoooooooWWWWWWWW',
    '.........................WWWWWWWWoooooooWWWWWWWW',
    '.........................WWWWWWWWoooooooWWWWWWWW',
    '.........................WWWWWWWWoooooooWWWWWWWW',
    '.....W..W................WWWWWWWWoooooooWWWWWWWW',
    '....WWWWWW...............WWWWWWWWoooooooWWWWWWWW',
    '...WWWWWWW...............WWWWWWWWoooooooWWWWWWWW',
    '..WWWWWWWW...............WWWWWWWWWWWWWWWWWWWWWWW',
    'WWWWWWWWooWWWWWWWWW......WWWWWWWWWWWWWWWWWWWWWW.',
    '.WWWWWWWooWWWWWWWWWW.....oooooooooooooooooooooo.',
    '...WWWWWooWWWWWWWWWWoooooooooooooooooooooooooooo',
    '.....WWWWWWWWWWWWWWW............................',
    '.....WWWWWWWWWWWWWWW............................',
    '.....WWWWWWWWWWWWWWW............................'
  ];
  const SPRITE_W = 48;

  // Vertical distance from the top of the art to the ground line. The wheels and
  // hooves rest 1px into the ground band for a grounded look.
  const GROUND_OFFSET = 22;

  // Two-frame leg cycle (front + back leg only), drawn over the ox body. The
  // back leg sits far back at the hindquarters.
  const LEGS_A = [
    '......WW.........WW..',
    '......WW.........WW..',
    '......WW.........WW..',
    '......WW.........WW..'
  ];
  const LEGS_B = [
    '.......WW.......WW...',
    '.......WW.......WW...',
    '.......WW.......WW...',
    '.......WW.......WW...'
  ];

  // Wheel geometry, relative to the sprite's left/top origin.
  const WHEEL_R = 3;
  const WHEEL_CY = 20;
  const WHEEL_FRONT_CX = 30;
  const WHEEL_BACK_CX = 42;

  // ---- Idle messages (shown when nothing real is happening) ----
  const IDLE_MESSAGES = [
    'On the trail...',
    'Amie has a broken leg.',
    'Anthony has gathered firewood.',
    'Chris is checking the wagon.',
    'Chuck is boosting morale.',
    'Dave has exhaustion.',
    'Georgia has died of dysentery.',
    'James has a broken arm.',
    'Kevin is sharpening the ax.',
    'Mark urges the oxen forward.',
    'Peter is experimenting.',
    'Ramee is plotting the route.',
    'Sarah is checking provisions.',
    'Stephen is counting the oxen.',
    'Steve grabs the rifle.',
    'Taylor is starving.',
    'Tess is organizing the wagon.',
    'Tze Lin is checking the map.',
    'Ox wanders off. Lose 2 days.',
    'One of the oxen has died.'
  ];
  let lastIdleIndex = -1;

  /**
   * Picks a random idle message, avoiding an immediate repeat.
   * @returns {string}
   */
  function pickIdle() {
    if (IDLE_MESSAGES.length === 1) {
      return IDLE_MESSAGES[0];
    }
    let i = lastIdleIndex;
    while (i === lastIdleIndex) {
      i = Math.floor(Math.random() * IDLE_MESSAGES.length);
    }
    lastIdleIndex = i;
    return IDLE_MESSAGES[i];
  }

  // ---- Pixel primitive ----
  /**
   * Fills a rectangle in virtual pixel coordinates.
   * @param {number} x
   * @param {number} y
   * @param {number} w
   * @param {number} h
   * @param {string} color
   */
  function px(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(offsetX + x * scale, offsetY + y * scale, w * scale, h * scale);
  }

  /**
   * Fills a filled disc of pixels centered at (cx, cy) in virtual coordinates.
   * @param {number} cx
   * @param {number} cy
   * @param {number} r
   * @param {string} color
   */
  function pxDisc(cx, cy, r, color) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 1) {
          px(cx + dx, cy + dy, 1, 1, color);
        }
      }
    }
  }

  // ---- Background ----
  /**
   * Deterministic pseudo-random value in [0, 1) for a given input. Stable across
   * frames so the mountain texture never flickers.
   * @param {number} n
   * @returns {number}
   */
  function hash(n) {
    const s = Math.sin(n * 12.9898) * 43758.5453;
    return s - Math.floor(s);
  }

  // Baseline (bottom) of the mountain range. Raised well above the schooner
  // (GROUND_Y - GROUND_OFFSET) so the peaks float in the distance with plenty of
  // room between them and the wagon.
  const MTN_BASE = GROUND_Y - GROUND_OFFSET - 12;

  /**
   * Draws the sky, procedural mountains (varied ridge + snow + shadows), and the
   * ground band.
   */
  function drawBackground(inferno) {
    px(0, 0, VW, VH, COLORS.sky);

    // First pass: ridge heights + fill. Purple normally, charred during a build
    // inferno. A continuous rolling base keeps the range connected, while a
    // sharpened peak term gives pointed ridges (no flat clamp, no plateaus).
    const mtnColor = inferno ? COLORS.char : COLORS.mountain;
    const tops = new Array(VW);
    for (let x = 0; x < VW; x++) {
      const base = 8 + 2 * Math.sin(x * 0.055 + 0.4) + 1.4 * Math.sin(x * 0.12 + 1.6);
      const point = 10.5 * Math.pow(Math.abs(Math.sin(x * 0.085 + 0.9)), 2.2);
      const jag = 1.4 * hash(x);
      const top = Math.round(MTN_BASE - (base + point + jag));
      tops[x] = top;
      px(x, top, 1, MTN_BASE - top, mtnColor);
    }

    // Second pass: snowcaps (embers during inferno) + jagged black crevices.
    const capColor = inferno ? COLORS.fireOrange : COLORS.snow;
    const fleckColor = inferno ? COLORS.fireRed : COLORS.snow;
    for (let x = 0; x < VW; x++) {
      const top = tops[x];
      const left = x > 0 ? tops[x - 1] : 99;
      const right = x < VW - 1 ? tops[x + 1] : 99;
      const tall = top < MTN_BASE - 9;

      if (tall && top <= left && top <= right) {
        // Snowcap (or ember) on a local peak, trailing onto the shoulders.
        px(x, top, 1, 2, capColor);
        if (left <= top + 1) px(x - 1, left, 1, 1, capColor);
        if (right <= top + 1) px(x + 1, right, 1, 1, capColor);
      } else if (tall && hash(x * 3.7) > 0.86) {
        // Sparse flecks along the ridge.
        px(x, top, 1, 1, fleckColor);
      }

      // Jagged black crevices descending from just below the ridge.
      const bodyH = MTN_BASE - top;
      if (bodyH > 5 && hash(x * 1.7) > 0.84) {
        const len = 3 + Math.floor(hash(x * 4.3) * (bodyH - 4));
        let cxx = x;
        for (let k = 2; k < 2 + len; k++) {
          if (top + k >= MTN_BASE - 1) break;
          px(cxx, top + k, 1, 1, COLORS.ink);
          cxx += hash(x * 9.1 + k * 2.7) > 0.5 ? 1 : -1;
        }
      }
    }

    px(0, GROUND_Y, VW, VH - GROUND_Y, inferno ? COLORS.burntGround : COLORS.ground);

    drawScenery(inferno);
  }

  // ---- Scenery (regional landscape features) ----
  // A set of features scattered across the black band between the terrain and
  // the mountains. Stays fixed while the wagon crosses, and is regenerated only
  // when the wagon re-enters from the right, so each traversal feels like a new
  // stretch of trail.
  let scenery = [];

  /**
   * Builds a fresh, non-overlapping, spread-out set of scenery features across
   * the current panel width.
   * @returns {Array<{type: string, x: number, h?: number}>}
   */
  function generateScenery() {
    const bandTop = MTN_BASE;
    const bandBottom = GROUND_Y;
    // At most 4 features, one per evenly divided slot so they stay spread out.
    const n = Math.min(4, Math.max(2, Math.round(VW / 120)));
    const slotW = VW / n;
    const types = ['river', 'pond', 'mound', 'rocks'];
    const items = [];
    for (let s = 0; s < n; s++) {
      const type = types[Math.floor(Math.random() * types.length)];
      const item = { type };
      const fw = type === 'river' ? 18 : type === 'pond' ? 22 : type === 'mound' ? 20 : 18;
      const minX = Math.round(s * slotW) + 6;
      const maxX = Math.round((s + 1) * slotW) - fw - 2;
      item.x = minX + Math.floor(Math.random() * Math.max(1, maxX - minX));
      if (type === 'river') {
        // Rivers rise from the terrain and taper toward the mountains.
        item.h = 16 + Math.floor(Math.random() * 8);
        item.y = bandBottom - 1;
      } else {
        // Scatter the feature vertically, keeping it fully inside the band.
        const fh = type === 'pond' ? 7 : type === 'mound' ? 7 : 8;
        const yMin = bandTop + fh;
        const yMax = bandBottom - 1;
        item.y = yMin + Math.floor(Math.random() * Math.max(1, yMax - yMin));
        if (type === 'rocks') {
          item.side = Math.random() < 0.5 ? 'left' : 'right';
        }
      }
      items.push(item);
    }
    return items;
  }

  /**
   * Draws all current scenery features, anchored just above the terrain.
   */
  function drawScenery(inferno) {
    for (let i = 0; i < scenery.length; i++) {
      const it = scenery[i];
      if (it.type === 'river') {
        drawRiver(it.x + 9, it.y, it.h, inferno);
      } else if (it.type === 'pond') {
        drawPond(it.x, it.y, inferno);
      } else if (it.type === 'mound') {
        drawMound(it.x, it.y);
      } else {
        drawRocks(it.x, it.y, it.side);
      }
    }
  }

  /**
   * A river that is wide at the terrain and tapers up toward the mountains.
   * @param {number} cx Center column at the base.
   * @param {number} baseY Row of the base (near the terrain).
   * @param {number} h Height of the river in pixels.
   */
  function drawRiver(cx, baseY, h, inferno) {
    const bodyC = inferno ? COLORS.fireOrange : COLORS.b;
    const glowC = inferno ? COLORS.fireYellow : COLORS.waterLight;
    for (let i = 0; i < h; i++) {
      const yy = baseY - i;
      const t = i / h; // 0 at base, 1 at top
      const halfw = Math.max(0, Math.round((1 - t) * 8));
      const wob = Math.round(1.5 * Math.sin(i * 0.8));
      for (let dx = -halfw; dx <= halfw; dx++) {
        px(cx + wob + dx, yy, 1, 1, bodyC);
      }
      if (i % 3 === 0) {
        px(cx + wob, yy, 1, 1, glowC);
      }
    }
  }

  /**
   * A small pond with a couple of rocks along its edge.
   * @param {number} x Left column.
   * @param {number} baseY Row of the base (near the terrain).
   */
  function drawPond(x, baseY, inferno) {
    const cx = x + 10;
    const cy = baseY - 3;
    const rw = 10;
    const rh = 3;
    const bodyC = inferno ? COLORS.fireOrange : COLORS.b;
    const glowC = inferno ? COLORS.fireYellow : COLORS.waterLight;
    for (let dy = -rh; dy <= rh; dy++) {
      for (let dx = -rw; dx <= rw; dx++) {
        if ((dx * dx) / (rw * rw) + (dy * dy) / (rh * rh) <= 1) {
          px(cx + dx, cy + dy, 1, 1, bodyC);
        }
      }
    }
    px(cx - 5, cy - 1, 5, 1, glowC);
    px(cx - rw, cy, 2, 1, COLORS.rock);
    px(cx + rw - 2, cy + 1, 2, 1, COLORS.rock);
    px(cx + 3, cy - rh, 1, 1, COLORS.rockLight);
  }

  /**
   * A rounded dirt mound.
   * @param {number} x Left column.
   * @param {number} baseY Row of the base (near the terrain).
   */
  function drawMound(x, baseY) {
    const w = 19;
    const rh = 6;
    for (let i = 0; i < w; i++) {
      const hh = Math.round(rh * Math.sin((Math.PI * i) / (w - 1)));
      for (let k = 0; k <= hh; k++) {
        px(x + i, baseY - k, 1, 1, COLORS.dirt);
      }
      px(x + i, baseY, 1, 1, COLORS.dirtDark);
    }
    px(x + 6, baseY - 3, 1, 1, COLORS.dirtDark);
    px(x + 11, baseY - 2, 1, 1, COLORS.dirtDark);
    px(x + 9, baseY - 4, 1, 1, COLORS.dirtDark);
  }

  /**
   * A small pile of rocks.
   * @param {number} x Left column.
   * @param {number} baseY Row of the base (near the terrain).
   */
  /**
   * Draws a single blocky boulder with a highlight and base shadow.
   * @param {number} x Left column.
   * @param {number} baseY Row of the base.
   * @param {number} w Width.
   * @param {number} h Height.
   */
  function drawBoulder(x, baseY, w, h) {
    // Dark silhouette acts as a thin border around the whole boulder so an
    // overlapping rock reads as a separate stone.
    for (let j = 0; j < h; j++) {
      const yy = baseY - j;
      const inset = j === 0 || j === h - 1 ? 1 : 0;
      px(x + inset, yy, w - 2 * inset, 1, COLORS.rockDark);
    }
    // Lighter interior, inset by 1 so the dark rim shows all around.
    for (let j = 1; j < h - 1; j++) {
      const yy = baseY - j;
      const edge = j === 1 || j === h - 2 ? 1 : 0;
      px(x + 1 + edge, yy, Math.max(1, w - 2 - 2 * edge), 1, COLORS.rock);
    }
    // Highlight near the top.
    px(x + 2, baseY - h + 3, Math.max(1, w - 5), 1, COLORS.rockLight);
  }

  /**
   * A large boulder with a smaller boulder overlapping one edge by ~1/3.
   * @param {number} x Left column of the large boulder.
   * @param {number} baseY Row of the base.
   * @param {string} side Which edge the small boulder overlaps ('left'|'right').
   */
  function drawRocks(x, baseY, side) {
    const bw = 12;
    const bh = 8;
    const sw = 6;
    const sh = 5;
    const overlap = Math.round(sw / 3); // small rock overlaps the big rock's edge by ~1/3
    drawBoulder(x, baseY, bw, bh);
    const sx = side === 'left' ? x - (sw - overlap) : x + bw - overlap;
    drawBoulder(sx, baseY, sw, sh);
  }

  // ---- Sprite blit ----
  /**
   * Draws one wheel: an orange disc with spokes that spin counter-clockwise.
   * @param {number} cx Center column in virtual pixels.
   * @param {number} cy Center row in virtual pixels.
   * @param {number} now performance.now() timestamp, drives the rotation.
   */
  function drawWheel(cx, cy, now) {
    pxDisc(cx, cy, WHEEL_R, COLORS.o);
    // Three white spokes. Screen y is down, so a decreasing angle rotates the
    // spokes counter-clockwise as time advances.
    const spin = -now * 0.005;
    for (let s = 0; s < 3; s++) {
      const ang = spin + (s * 2 * Math.PI) / 3;
      const dx = Math.cos(ang);
      const dy = Math.sin(ang);
      for (let rr = 1; rr <= WHEEL_R; rr++) {
        px(Math.round(cx + dx * rr), Math.round(cy + dy * rr), 1, 1, COLORS.W);
      }
    }
    // Hub accent.
    px(cx, cy, 1, 1, COLORS.b);
  }

  // Column boundary between the ox (head + body, columns 0..OX_MAX_COL) and the
  // wagon (canvas, body, tongue, columns > OX_MAX_COL). On death only the ox
  // flips, free of the yoke; the wagon and tongue stay put.
  const OX_MAX_COL = 17;
  // The standing ox's top (horn) row, used as the reflection reference so the
  // dead ox lands belly-up on the ground with its legs pointing skyward.
  const OX_TOP_ROW = 10;

  /**
   * Draws the wagon + ox: the base sprite, the two wheels + axle, and the legs.
   * Alive, the wagon rolls and only the legs alternate. When the ox dies it flips
   * belly-up (reflected about the ground contact) while the wagon halts and the
   * wheels freeze; the wagon itself stays level.
   * @param {number} x Left column of the sprite in virtual pixels.
   * @param {boolean} altLegs Whether to draw the alternate leg frame.
   * @param {number} now performance.now() timestamp, drives the wheel spin.
   * @param {boolean} oxDead Whether the ox-death event is active.
   */
  function drawWagon(x, altLegs, now, oxDead) {
    const top = GROUND_Y - GROUND_OFFSET;

    /**
     * Reflects a sprite row about the ground contact so the ox lies on its back.
     * @param {number} sr Sprite-space row.
     * @returns {number} The virtual row to draw at.
     */
    const flipRow = (sr) => top + GROUND_OFFSET + OX_TOP_ROW - sr;

    // Base sprite (ox + wagon body, no wheels or legs). Only the ox flips.
    for (let r = 0; r < SPRITE.length; r++) {
      const row = SPRITE[r];
      for (let c = 0; c < row.length; c++) {
        const ch = row[c];
        if (ch === '.') {
          continue;
        }
        const color = COLORS[ch];
        if (!color) {
          continue;
        }
        if (oxDead && c <= OX_MAX_COL) {
          px(x + c, flipRow(r), 1, 1, color);
        } else {
          px(x + c, top + r, 1, 1, color);
        }
      }
    }

    // Axle, then wheels on top so the hubs stay crisp; their spin freezes while
    // the wagon is halted.
    const spinNow = oxDead ? oxDeadStart : now;
    px(x + WHEEL_FRONT_CX, top + WHEEL_CY - 1, WHEEL_BACK_CX - WHEEL_FRONT_CX, 2, COLORS.o);
    drawWheel(x + WHEEL_FRONT_CX, top + WHEEL_CY, spinNow);
    drawWheel(x + WHEEL_BACK_CX, top + WHEEL_CY, spinNow);

    if (oxDead) {
      // A static leg frame, flipped to point upward from the belly-up ox.
      for (let lr = 0; lr < LEGS_A.length; lr++) {
        const row = LEGS_A[lr];
        for (let c = 0; c < row.length; c++) {
          if (row[c] === 'W' && c <= OX_MAX_COL) {
            px(x + c, flipRow(GROUND_OFFSET - 2 + lr), 1, 1, COLORS.W);
          }
        }
      }
    } else {
      // Legs (two-frame walk cycle), drawn over the ox body.
      const legs = altLegs ? LEGS_B : LEGS_A;
      for (let lr = 0; lr < legs.length; lr++) {
        const row = legs[lr];
        for (let c = 0; c < row.length; c++) {
          if (row[c] === 'W') {
            px(x + c, top + GROUND_OFFSET - 2 + lr, 1, 1, COLORS.W);
          }
        }
      }
    }
  }

  // ---- Fire ----
  /**
   * Draws animated flames erupting from one side of the canopy.
   * @param {number} edgeX Column at the canopy edge.
   * @param {number} dir Direction the flames lick (-1 left, +1 right).
   * @param {number} top Sprite top row.
   * @param {number} now performance.now() timestamp.
   */
  function drawFlameSide(edgeX, dir, top, now) {
    const rows = [3, 5, 7, 9, 11];
    for (let a = 0; a < rows.length; a++) {
      const ay = top + rows[a];
      const seed = a * 1.7 + (dir > 0 ? 9 : 0);
      const flick = 0.5 + 0.5 * Math.sin(now * 0.02 + seed);
      const noise = hash(a + (dir > 0 ? 40 : 0) + Math.floor(now / 130));
      const len = 3 + Math.round(flick * 4 + noise * 3);
      let fx = edgeX + dir;
      let fy = ay;
      for (let k = 0; k < len; k++) {
        const frac = (k + 1) / len;
        const c =
          frac > 0.72 ? COLORS.fireYellow : frac > 0.34 ? COLORS.fireOrange : COLORS.fireRed;
        px(fx, fy, 1, 1, c);
        if (k < 2) px(fx, fy - 1, 1, 1, COLORS.fireOrange);
        fx += dir;
        if (Math.sin(now * 0.03 + seed + k * 0.9) > -0.2) fy -= 1;
      }
    }
  }

  /**
   * Draws the wagon fire: flames out of both sides of the canopy.
   * @param {number} x Left column of the sprite.
   * @param {number} top Sprite top row.
   * @param {number} now performance.now() timestamp.
   */
  function drawFlames(x, top, now) {
    drawFlameSide(x + 25, -1, top, now);
    drawFlameSide(x + 46, 1, top, now);
  }

  /**
   * Draws fireballs raining down across the whole panel (build-failure inferno).
   * @param {number} now performance.now() timestamp.
   */
  function drawFireballs(now) {
    const count = Math.max(5, Math.ceil(VW / 34));
    const span = VH + 12;
    for (let i = 0; i < count; i++) {
      const speed = 0.03 + hash(i * 1.7) * 0.05;
      const fx = Math.round(hash(i * 2.9) * (VW - 2)) + 1;
      const fy = Math.round(((now * speed + hash(i) * 1000) % span) - 6);
      // Upward trailing tail.
      px(fx, fy - 4, 1, 1, COLORS.fireRed);
      px(fx, fy - 3, 1, 1, COLORS.fireRed);
      px(fx, fy - 2, 1, 1, COLORS.fireOrange);
      // Head: small blob with a bright core.
      px(fx, fy - 1, 1, 1, COLORS.fireOrange);
      px(fx - 1, fy, 3, 1, COLORS.fireOrange);
      px(fx, fy + 1, 1, 1, COLORS.fireOrange);
      px(fx, fy, 1, 1, COLORS.fireYellow);
    }
  }

  // ---- Speech bubble ----
  /**
   * Draws a speech bubble with an upward tail below the terrain.
   * @param {string} text
   */
  function drawBubble(text, danger) {
    const fontPx = 7;
    ctx.font = (danger ? 'bold ' : '') + fontPx * scale + 'px "Courier New", monospace';
    ctx.textBaseline = 'middle';

    const padX = 5;
    const textW = Math.ceil(ctx.measureText(text).width / scale);
    let w = Math.min(VW - 8, textW + padX * 2);
    const h = 15;
    let bx = Math.round((VW - w) / 2);
    // Vertically centered within the green ground band.
    const by = Math.round(GROUND_Y + (VH - GROUND_Y - h) / 2);

    const borderCol = danger ? COLORS.fireRed : COLORS.ink;
    const textCol = danger ? COLORS.fireRed : COLORS.ink;

    // Border, then fill (a plain rectangle, no tail).
    px(bx - 1, by - 1, w + 2, h + 2, borderCol);
    px(bx, by, w, h, COLORS.bubble);

    // Text.
    ctx.fillStyle = textCol;
    ctx.fillText(text, offsetX + (bx + padX) * scale, offsetY + (by + h / 2) * scale);
  }

  // ---- State machine ----
  const State = { TRAVERSING: 0, OFFSCREEN: 1 };
  let state = State.TRAVERSING;
  let wagonX = VW + 4;

  const SPEED = 0.4; // virtual px per frame
  const BUBBLE_MS = 2600; // how long each speech bubble stays up
  const OFFSCREEN_MS = 2000;

  // Fire variables
  const FIRE_INTERVAL_MIN_MS = 30000; // a fire breaks out every 30-60 seconds
  const FIRE_INTERVAL_MAX_MS = 60000;
  const FIRE_MS = 5000; // and lasts 5 seconds

  /** @returns {number} a random delay (ms) until the next fire, in [MIN, MAX]. */
  function randomFireDelay() {
    return FIRE_INTERVAL_MIN_MS + Math.random() * (FIRE_INTERVAL_MAX_MS - FIRE_INTERVAL_MIN_MS);
  }

  // Ox-death "meeting request" event: the wagon halts, the ox flips belly-up, and
  // a bubble mourns the ox for OX_DEATH_MS. It recurs on a random 75-120s cadence
  // and is exclusive with the fire.
  const OX_DEATH_INTERVAL_MIN_MS = 75000;
  const OX_DEATH_INTERVAL_MAX_MS = 120000;
  const OX_DEATH_MS = 10000; // the event lasts 10 seconds
  const OX_DEATH_TEXT = 'The ox got a meeting request.';

  /** @returns {number} a random delay (ms) until the next ox death, in [MIN, MAX]. */
  function randomOxDeathDelay() {
    return (
      OX_DEATH_INTERVAL_MIN_MS +
      Math.random() * (OX_DEATH_INTERVAL_MAX_MS - OX_DEATH_INTERVAL_MIN_MS)
    );
  }

  // Fractions of the panel width (right-to-left) at which an idle bubble may pop
  // up when there's nothing real to report. Real statuses appear immediately.
  const IDLE_FRACTIONS = [0.75, 0.5, 0.25];
  let nextIdleIndex = 0;

  let stateUntil = 0;
  let bubbleUntil = 0;
  let currentText = '';

  // Fire timing: fireUntil is when the current fire ends; lastFireAt gates the
  // once-a-minute cadence.
  let fireUntil = 0;
  let lastFireAt = 0;
  let nextFireDelay = randomFireDelay();

  // Ox-death timing: oxDeadUntil is when the ox revives; oxDeadStart marks the
  // flip start (freezes the wheels); lastOxDeathAt gates the recurring cadence.
  let oxDeadUntil = 0;
  let oxDeadStart = 0;
  let lastOxDeathAt = 0;
  let nextOxDeathDelay = randomOxDeathDelay();

  // Build-failure "inferno": until this time the whole scene burns.
  const INFERNO_MS = 15000;
  let infernoUntil = 0;

  // Latest status received from the extension host.
  let latestStatus = null; // { text: string, at: number }
  let lastShownAt = 0;

  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (!msg) {
      return;
    }
    if (msg.type === 'status' && typeof msg.text === 'string') {
      latestStatus = { text: msg.text, at: performance.now() };
    } else if (msg.type === 'buildFailed') {
      infernoUntil = performance.now() + INFERNO_MS;
    }
  });

  /**
   * Advances the simulation state.
   * @param {number} now performance.now() timestamp.
   */
  function update(now) {
    if (state === State.TRAVERSING) {
      // Trigger the ox-death event on its recurring cadence (only on screen).
      if (lastOxDeathAt === 0) lastOxDeathAt = now;
      if (now >= oxDeadUntil && now - lastOxDeathAt >= nextOxDeathDelay) {
        oxDeadStart = now;
        oxDeadUntil = now + OX_DEATH_MS;
        lastOxDeathAt = now;
        nextOxDeathDelay = randomOxDeathDelay(); // new random gap for the next one
      }
      const oxDead = now < oxDeadUntil;

      // The wagon halts while the ox is down; otherwise it trundles left.
      if (!oxDead) {
        wagonX -= SPEED;
      }

      // Start a fire about once a minute (only on screen and while the ox is
      // alive — the ox-death event is exclusive with the fire).
      if (lastFireAt === 0) lastFireAt = now;
      if (!oxDead && now - lastFireAt >= nextFireDelay) {
        fireUntil = now + FIRE_MS;
        lastFireAt = now;
        nextFireDelay = randomFireDelay(); // new random gap for the next one
      }

      if (oxDead) {
        // Suppress any lingering flames, defer the next fire, and mourn the ox.
        fireUntil = 0;
        lastFireAt = now;
        currentText = OX_DEATH_TEXT;
        bubbleUntil = oxDeadUntil;
      }

      // Show a fresh real / heuristic status right away, without stopping.
      if (!oxDead && latestStatus && latestStatus.at > lastShownAt) {
        currentText = latestStatus.text;
        lastShownAt = latestStatus.at;
        bubbleUntil = now + BUBBLE_MS;
      }

      // Otherwise pop an idle bubble as the wagon passes each threshold.
      if (
        !oxDead &&
        nextIdleIndex < IDLE_FRACTIONS.length &&
        wagonX <= VW * IDLE_FRACTIONS[nextIdleIndex]
      ) {
        nextIdleIndex++;
        if (now >= bubbleUntil) {
          currentText = pickIdle();
          bubbleUntil = now + BUBBLE_MS;
        }
      }

      if (wagonX < -SPRITE_W) {
        state = State.OFFSCREEN;
        stateUntil = now + OFFSCREEN_MS;
        bubbleUntil = 0;
      }
    } else if (state === State.OFFSCREEN) {
      if (now >= stateUntil) {
        wagonX = VW + 4;
        nextIdleIndex = 0;
        scenery = generateScenery();
        state = State.TRAVERSING;
      }
    }

    // Build-failure inferno forces the danger bubble for its full duration.
    if (now < infernoUntil) {
      currentText = 'Build died of dysentery.';
      bubbleUntil = infernoUntil;
    }
  }

  /**
   * Renders one frame.
   * @param {number} now performance.now() timestamp.
   */
  function render(now) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const inferno = now < infernoUntil;
    drawBackground(inferno);

    if (state !== State.OFFSCREEN) {
      const oxDead = now < oxDeadUntil;
      const altLegs = Math.floor(now / 150) % 2 === 1;
      drawWagon(Math.round(wagonX), altLegs, now, oxDead);
      if (!oxDead && (now < fireUntil || inferno)) {
        drawFlames(Math.round(wagonX), GROUND_Y - GROUND_OFFSET, now);
      }
    }

    if (inferno) {
      drawFireballs(now);
    }

    if (now < bubbleUntil && currentText) {
      drawBubble(currentText, inferno);
    }
  }

  /**
   * Main animation loop.
   * @param {number} now
   */
  function frame(now) {
    update(now);
    render(now);
    requestAnimationFrame(frame);
  }

  /**
   * Recomputes the integer scale and virtual width so the scene fills the whole
   * panel: the height maps to VH, the width extends to cover every pixel, and the
   * ground band is anchored to the bottom edge (no margins).
   */
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 320;
    const cssH = canvas.clientHeight || 120;
    canvas.width = Math.max(1, Math.floor(cssW * dpr));
    canvas.height = Math.max(1, Math.floor(cssH * dpr));

    // Integer scale from the height for crisp pixels.
    scale = Math.max(1, Math.floor(canvas.height / VH));
    // Virtual width grows to cover the full canvas width.
    VW = Math.ceil(canvas.width / scale);
    // No horizontal margin; anchor the ground to the bottom edge.
    offsetX = 0;
    offsetY = canvas.height - VH * scale;
  }

  window.addEventListener('resize', resize);
  resize();
  scenery = generateScenery();
  vscode.postMessage({ type: 'ready' });
  requestAnimationFrame(frame);
})();
