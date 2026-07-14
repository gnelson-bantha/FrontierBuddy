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
    bubble: '#ffffff',
    sandTerrain: '#cba135', // desert floor during the sandstorm event
    mummyLight: '#e6a867', // sandstorm highlight (billow crowns)
    mummyBase: '#d2691e', // sandstorm face base tone
    mummyMid: '#a0522d', // sandstorm face midtone shading
    mummyDark: '#704214', // sandstorm face dark shading
    mummyDarker: '#4a2c0d', // sandstorm deep shadow / crevices
    cactus: '#4a7a3a', // saguaro body
    cactusDark: '#2f5226' // saguaro outline / shadow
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
  function drawBackground(inferno, sandstorm) {
    px(0, 0, VW, VH, COLORS.sky);

    if (!sandstorm) {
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
    }

    px(
      0,
      GROUND_Y,
      VW,
      VH - GROUND_Y,
      sandstorm ? COLORS.sandTerrain : inferno ? COLORS.burntGround : COLORS.ground
    );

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
      } else if (it.type === 'cactus') {
        drawCactus(it.x, it.y, it.h, it.arms);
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

  // ---- Cacti (sandstorm event) ----
  /**
   * Builds a field of saguaro cacti scattered across the black band, replacing
   * the usual scenery during the sandstorm. Each sits on the terrain top.
   * @returns {Array<{type: string, x: number, y: number, h: number, arms: Array<{up: number, side: number}>}>}
   */
  function generateCactusField() {
    const n = Math.max(4, Math.min(8, Math.round(VW / 60)));
    const slotW = VW / n;
    const maxH = GROUND_Y - MTN_BASE - 2;
    const items = [];
    for (let s = 0; s < n; s++) {
      const minX = Math.round(s * slotW) + 4;
      const maxX = Math.round((s + 1) * slotW) - 8;
      const x = minX + Math.floor(Math.random() * Math.max(1, maxX - minX));
      const h = Math.max(8, Math.min(maxH, 10 + Math.floor(Math.random() * 10)));
      const arms = [];
      const armCount = Math.floor(Math.random() * 3); // 0..2 arms
      for (let a = 0; a < armCount; a++) {
        arms.push({
          up: 3 + Math.floor(Math.random() * Math.max(1, h - 6)),
          side: Math.random() < 0.5 ? -1 : 1
        });
      }
      items.push({ type: 'cactus', x, y: GROUND_Y - 1, h, arms });
    }
    return items;
  }

  /**
   * Draws a single pixel saguaro: a vertical trunk with 0-2 upturned arms.
   * @param {number} x Trunk's left column.
   * @param {number} baseY Row of the base (on the terrain top).
   * @param {number} h Trunk height in pixels.
   * @param {Array<{up: number, side: number}>} arms Arm attachments.
   */
  function drawCactus(x, baseY, h, arms) {
    const trunkW = 2;
    // Trunk with a dark rim on each side for definition.
    for (let k = 0; k < h; k++) {
      px(x, baseY - k, trunkW, 1, COLORS.cactus);
    }
    px(x - 1, baseY - h + 1, 1, h, COLORS.cactusDark);
    px(x + trunkW, baseY - h + 1, 1, h, COLORS.cactusDark);
    px(x, baseY - h, trunkW, 1, COLORS.cactus);

    for (let i = 0; i < arms.length; i++) {
      const arm = arms[i];
      const ay = baseY - arm.up;
      const dir = arm.side;
      const reach = 3;
      const rise = 4;
      const startX = dir < 0 ? x - 1 : x + trunkW;
      for (let j = 0; j < reach; j++) {
        px(dir < 0 ? startX - j : startX + j, ay, 1, 1, COLORS.cactus);
      }
      const elbowX = dir < 0 ? startX - (reach - 1) : startX + (reach - 1);
      for (let j = 0; j <= rise; j++) {
        px(elbowX, ay - j, 1, 1, COLORS.cactus);
      }
      px(elbowX + (dir < 0 ? -1 : 1), ay, 1, 1, COLORS.cactusDark);
    }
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

  // ---- Sandstorm ("The Mummy") ----
  /**
   * Fills an axis-aligned ellipse of pixels centered at (cx, cy).
   * @param {number} cx
   * @param {number} cy
   * @param {number} rx Horizontal radius.
   * @param {number} ry Vertical radius.
   * @param {string} color
   */
  function pxEllipse(cx, cy, rx, ry, color) {
    for (let dy = -ry; dy <= ry; dy++) {
      for (let dx = -rx; dx <= rx; dx++) {
        if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1) {
          px(Math.round(cx + dx), Math.round(cy + dy), 1, 1, color);
        }
      }
    }
  }

  /**
   * Draws the Mummy's gaunt, open-mouthed roaring face in right-facing profile,
   * shaded across three sand tones (dark at the back of the skull, lit at the
   * front) so it reads clearly against the churning storm. The face looks toward
   * the storm's direction of travel.
   * @param {number} cx Face center column.
   * @param {number} cy Face center row.
   * @param {number} now performance.now() timestamp (reserved for subtle motion).
   */
  /**
   * Draws the Mummy's gaunt, open-mouthed roaring face in right-facing profile,
   * shaded across the sand tones (dark at the back of the skull, lit at the
   * front) so it reads clearly against the churning storm. The profile is
   * authored at a nominal half-height of 20 and scaled to the requested `ry`.
   * @param {number} cx Face center column.
   * @param {number} cy Face center row.
   * @param {number} now performance.now() timestamp (reserved for subtle motion).
   * @param {number} ry Half-height of the face in virtual pixels.
   */
  function drawMummyFace(cx, cy, now, ry) {
    const light = COLORS.mummyLight;
    const base = COLORS.mummyBase;
    const mid = COLORS.mummyMid;
    const dark = COLORS.mummyDark;
    const darker = COLORS.mummyDarker;
    const s = ry / 20; // the profile is designed at ry = 20

    /**
     * Front (right) profile offset from center at a design-space row: forehead,
     * brow ridge, jutting nose, set-in upper lip, then the protruding chin of the
     * lower jaw.
     * @param {number} dd Design row (-20..20).
     * @returns {number} Front offset in design units.
     */
    const frontEdge = (dd) => {
      const n = 1 - (dd * dd) / 400;
      const rootv = n > 0 ? Math.sqrt(n) : 0;
      let re = 9 * rootv;
      re += 3.2 * Math.exp(-((dd + 5) * (dd + 5)) / 12); // brow ridge
      re += 4.4 * Math.exp(-(dd * dd) / 5); // nose
      re -= 1.6 * Math.exp(-((dd - 4) * (dd - 4)) / 5); // set-in upper lip
      re += 3.4 * Math.exp(-((dd - 13) * (dd - 13)) / 9); // chin / lower jaw front
      return re;
    };

    // Silhouette + shading in one per-pixel pass. The back of the skull dithers
    // into the surrounding billows (no hard edge); the front is lit.
    for (let dy = -ry; dy <= ry; dy++) {
      const ny = dy / ry;
      const dd = ny * 20;
      const norm = 1 - ny * ny;
      if (norm <= 0) {
        continue;
      }
      const rootv = Math.sqrt(norm);
      let le = 11 * rootv;
      if (dd > 4) {
        le -= (dd - 4) * 0.9; // angle the jaw up toward the hinge at the back
      }
      le = Math.max(0, le);

      const y = cy + dy;
      const xl = Math.round(cx - le * s);
      const xr = Math.round(cx + frontEdge(dd) * s);
      const w = xr - xl;
      if (w <= 0) {
        continue;
      }
      for (let x = xl; x < xr; x++) {
        const f = (x - xl) / w; // 0 back .. 1 front
        // Back third dissolves into the billows so the skull fades, not edges.
        if (f < 0.3 && hash(x * 3.1 + y * 1.7) > f / 0.3) {
          continue;
        }
        const color = f < 0.32 ? dark : f < 0.58 ? mid : f < 0.82 ? base : light;
        px(x, y, 1, 1, color);
      }
    }

    // Feature helpers (design offsets scaled by s).
    const fx = (dxd) => cx + Math.round(dxd * s);
    const fy = (dyd) => cy + Math.round(dyd * s);
    const fr = (v) => Math.max(1, Math.round(v * s));

    // Roaring open mouth: a dark cavity biting in from the front between the
    // upper teeth and the lower jaw, which visually splits the two masses.
    for (let dy = -ry; dy <= ry; dy++) {
      const dd = (dy / ry) * 20;
      if (dd < 4.5 || dd > 10.5) {
        continue;
      }
      const xrF = cx + frontEdge(dd) * s;
      const mx0 = Math.round(xrF - 8 * s);
      const mx1 = Math.round(xrF - s);
      if (mx1 > mx0) {
        px(mx0, cy + dy, mx1 - mx0, 1, darker);
      }
    }
    // Lit upper-teeth line along the top of the mouth.
    px(fx(2), fy(5), fr(6), fr(1), base);
    // Jaw line: a shadow under the cheek running back toward the hinge.
    px(fx(-2), fy(11), fr(8), fr(1), dark);

    // Deep-set eye beneath the brow ridge.
    pxEllipse(fx(4), fy(-4), fr(2), fr(2), darker);
    px(fx(0), fy(-8), fr(7), fr(1), dark); // brow shadow
  }

  // Billow shading ramp, light crown to deep crevice.
  const BILLOW_TONES = [
    COLORS.mummyLight,
    COLORS.mummyBase,
    COLORS.mummyMid,
    COLORS.mummyDark,
    COLORS.mummyDarker
  ];

  /**
   * Draws one billow lobe as a top-lit sphere: vertical tone bands from a light
   * crown to a dark underside, with a rim shadow on the lower edge so overlapping
   * lobes read as rolling billows instead of flat speckle.
   * @param {number} cx Lobe center column.
   * @param {number} cy Lobe center row.
   * @param {number} r Lobe radius.
   * @param {number} tone 0..1 per-lobe lightness variation.
   */
  function drawBillowLobe(cx, cy, r, tone) {
    const r2 = r * r;
    const shift = tone > 0.7 ? -1 : tone < 0.3 ? 1 : 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const d2 = dx * dx + dy * dy;
        if (d2 > r2 + r) {
          continue;
        }
        const frac = (dy + r) / (2 * r); // 0 crown .. 1 underside
        let band = frac < 0.16 ? 0 : frac < 0.4 ? 1 : frac < 0.64 ? 2 : frac < 0.85 ? 3 : 4;
        band += shift;
        // Rim shadow along the lower outer edge for billow separation.
        if (d2 > r2 - r && dy > -r * 0.2) {
          band += 1;
        }
        band = Math.max(0, Math.min(4, band));
        px(cx + dx, cy + dy, 1, 1, BILLOW_TONES[band]);
      }
    }
  }

  /**
   * Draws the full-height sandstorm wall as an opaque mass of rolling, top-lit
   * billows (nothing behind shows through) with the Mummy's profile face riding
   * at the storm's leading front. Positioned by the wall's left edge.
   * @param {number} stormLeftX The wall's left edge in virtual pixels.
   * @param {number} now performance.now() timestamp, animates the churn.
   */
  function drawSandstorm(stormLeftX, now) {
    const feather = 12; // soft leading/trailing edge width

    // 1. Opaque shadow base so crevices between billows read as deep shade and
    // the terrain/backdrop never show through the wall's core.
    const bodyLeft = Math.round(stormLeftX + feather);
    const bodyRight = Math.round(stormLeftX + stormWidth - feather);
    if (bodyRight > bodyLeft) {
      px(bodyLeft, 0, bodyRight - bodyLeft, VH, COLORS.mummyDark);
    }

    // 2. Overlapping billow lobes. Top rows are drawn first so lower billows
    // overlap them, stacking into a rolling cloud rather than flat speckle.
    const spacing = 10;
    const cols = Math.round(stormWidth / spacing);
    const rows = Math.round(VH / spacing) + 1;
    for (let gy = -1; gy <= rows; gy++) {
      for (let gx = -1; gx <= cols + 1; gx++) {
        const seed = gx * 12.7 + gy * 5.3;
        const cxp =
          stormLeftX + gx * spacing + hash(seed) * spacing + 2.5 * Math.sin(now * 0.0015 + seed);
        const cyp = gy * spacing + hash(seed + 1.3) * spacing + 1.5 * Math.cos(now * 0.002 + seed * 1.4);
        const edge = Math.min(cxp - stormLeftX, stormLeftX + stormWidth - cxp);
        if (edge < -6) {
          continue;
        }
        // Fully packed core; thin only within the soft leading/trailing edges.
        if (edge < feather && hash(seed + 4.2) > edge / feather) {
          continue;
        }
        const r = 6 + Math.floor(hash(seed + 2.9) * 4); // 6..9 big billows
        drawBillowLobe(Math.round(cxp), Math.round(cyp), r, hash(seed + 8.1));
      }
    }

    // 3. The roaring profile face rides at the storm's leading front (right edge),
    // nearly as tall as the cloud with a little margin top and bottom so it blends.
    const faceMargin = 8;
    const faceRy = Math.round((VH - 2 * faceMargin) / 2);
    const faceCx = stormLeftX + stormWidth - 40;
    drawMummyFace(faceCx, Math.round(VH / 2), now, faceRy);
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
  const State = { TRAVERSING: 0, OFFSCREEN: 1, SANDSTORM: 2, SANDSTORM_WAIT: 3 };
  let state = State.TRAVERSING;
  let wagonX = VW + 4;

  const SPEED = 0.4; // virtual px per frame
  const BUBBLE_MS = 2600; // how long each speech bubble stays up
  const OFFSCREEN_MS = 2000;

  // Sandstorm ("The Mummy") event: after a random 15-25 completed rounds, a
  // full-height sand wall bearing the Mummy's roaring face sweeps left-to-right
  // and engulfs the schooner. A "round" is one full right-to-left traversal.
  const SANDSTORM_MIN_ROUNDS = 15;
  const SANDSTORM_MAX_ROUNDS = 25;
  const STORM_SPEED = 0.6; // virtual px per frame, rightward
  const SANDSTORM_WAIT_MS = 5000; // empty-desert beat before the default scene returns
  const SANDSTORM_TEXT = 'Dysentery is only the beginning.';

  /** @returns {number} an integer round count in [MIN, MAX] before the next storm. */
  function randomSandstormRound() {
    return (
      SANDSTORM_MIN_ROUNDS +
      Math.floor(Math.random() * (SANDSTORM_MAX_ROUNDS - SANDSTORM_MIN_ROUNDS + 1))
    );
  }

  // Completed traversals since the last storm, and the threshold that triggers it.
  let roundCount = 0;
  let nextSandstormRound = randomSandstormRound();

  // Sandstorm runtime: stormX is the wall's left edge, stormWidth its span, and
  // schoonerConsumed hides the wagon once the wall fully covers it.
  let stormX = 0;
  let stormWidth = 0;
  let schoonerConsumed = false;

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
   * Begins the sandstorm event: resets the round counter, themes the scene with a
   * sand floor and cacti, and launches the storm wall from off the left edge.
   * @param {number} now performance.now() timestamp.
   */
  function enterSandstorm(now) {
    roundCount = 0;
    nextSandstormRound = randomSandstormRound();
    wagonX = VW + 4;
    schoonerConsumed = false;
    stormWidth = Math.max(160, Math.round(VW * 0.7));
    stormX = -stormWidth;
    scenery = generateCactusField();
    currentText = SANDSTORM_TEXT;
    bubbleUntil = now + 1000;
    state = State.SANDSTORM;
  }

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
        roundCount++; // a full right-to-left traversal completed
      }
    } else if (state === State.OFFSCREEN) {
      if (now >= stateUntil) {
        if (roundCount >= nextSandstormRound) {
          enterSandstorm(now);
        } else {
          wagonX = VW + 4;
          nextIdleIndex = 0;
          scenery = generateScenery();
          state = State.TRAVERSING;
        }
      }
    } else if (state === State.SANDSTORM) {
      // The schooner keeps trundling left until the wall fully swallows it.
      if (!schoonerConsumed) {
        wagonX -= SPEED;
      }
      stormX += STORM_SPEED;
      // Fully covered once the wall's leading (right) edge clears the schooner's
      // right edge (the whole sprite is inside the storm), or if it slips off the
      // left edge first.
      if (!schoonerConsumed && (stormX + stormWidth >= wagonX + SPRITE_W || wagonX < -SPRITE_W)) {
        schoonerConsumed = true;
      }
      // Keep the themed bubble up for the sweep.
      currentText = SANDSTORM_TEXT;
      bubbleUntil = now + 1000;
      // Once the wall has fully exited the right edge, hold an empty desert.
      if (stormX > VW) {
        state = State.SANDSTORM_WAIT;
        stateUntil = now + SANDSTORM_WAIT_MS;
        bubbleUntil = 0;
      }
    } else if (state === State.SANDSTORM_WAIT) {
      if (now >= stateUntil) {
        // Restore the default scene and resume counting toward the next storm.
        wagonX = VW + 4;
        nextIdleIndex = 0;
        scenery = generateScenery();
        lastFireAt = now;
        lastOxDeathAt = now;
        state = State.TRAVERSING;
      }
    }

    // Build-failure inferno forces the danger bubble for its full duration,
    // except while the sandstorm owns the scene.
    const sandstormActive = state === State.SANDSTORM || state === State.SANDSTORM_WAIT;
    if (!sandstormActive && now < infernoUntil) {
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

    const sandstorm = state === State.SANDSTORM || state === State.SANDSTORM_WAIT;
    const inferno = !sandstorm && now < infernoUntil;
    drawBackground(inferno, sandstorm);

    // Hide the schooner while off screen, during the post-storm empty desert, and
    // once the storm has fully engulfed it.
    const schoonerHidden =
      state === State.OFFSCREEN ||
      state === State.SANDSTORM_WAIT ||
      (state === State.SANDSTORM && schoonerConsumed);
    if (!schoonerHidden) {
      const oxDead = !sandstorm && now < oxDeadUntil;
      const altLegs = Math.floor(now / 150) % 2 === 1;
      drawWagon(Math.round(wagonX), altLegs, now, oxDead);
      if (!sandstorm && !oxDead && (now < fireUntil || inferno)) {
        drawFlames(Math.round(wagonX), GROUND_Y - GROUND_OFFSET, now);
      }
    }

    // The storm wall + face render above the schooner and cacti.
    if (state === State.SANDSTORM) {
      drawSandstorm(Math.round(stormX), now);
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
