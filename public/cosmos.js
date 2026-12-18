(() => {
  'use strict';
  const scene = document.querySelector('.cosmos');
  if (!scene) return;
  const stars = scene.querySelector('.sky');
  const terrain = scene.querySelector('.terrain');
  const sky = stars.getContext('2d');
  const ctx = terrain.getContext('2d');
  if (!sky || !ctx) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = matchMedia('(hover: hover) and (pointer: fine)');
  let w, h, width, height, last = 0, elapsed = 0, frame = 0;
  let x = 0, y = 0, scroll = 0, wake = 0, running = false;
  let columns, rows, points, ink;

  function scatter() {
    let seed = 1179;
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let n = 0; n < Math.min(w * h / 3200, 720); n++) {
      const sx = rand() * w, sy = rand() * h, radius = .4 + Math.pow(rand(), 3) * 1.15;
      sky.fillStyle = n % 4 === 0 ? '#b38aff' : '#e1dbff';
      sky.globalAlpha = .22 + rand() * .7;
      if (n % 17 === 0) {
        sky.shadowBlur = 7;
        sky.shadowColor = '#ac6eff';
        sky.fillRect(sx - .4, sy - 4, .8, 8);
        sky.fillRect(sx - 3, sy - .4, 6, .8);
      }
      sky.beginPath();
      sky.arc(sx, sy, radius, 0, 2 * Math.PI);
      sky.fill();
      sky.shadowBlur = 0;
    }
  }

  function mesh(time) {
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    // Project each cross-section toward the vanishing point. Rows bunch up at the horizon.
    for (let j = 0; j <= rows; j++) {
      const z = j / rows;
      const depth = .45 + z * .9;
      const ridge = Math.sin(z * 6 - time);
      const floor = .31 + .75 * z * z + ridge * .036;
      const size = .09 + .07 * Math.sin(z * 4 + .35);
      const start = j * (columns + 1) * 2;
      ctx.beginPath();
      for (let i = 0; i <= columns; i++) {
        const u = (i / columns - .5) * 2.4;
        const px = .53 + u * depth;
        const lift = Math.sin(8 * px + 2.15 * z + time * .48)
          + .62 * Math.cos(13 * px - z * 4 + time * .73)
          + .19 * Math.sin(20 * px + time - z * 2);
        const py = floor + size * lift;
        const k = start + i * 2;
        points[k] = px * width;
        points[k + 1] = py * height;
        ctx.lineTo(points[k], points[k + 1]);
      }
      ctx.globalAlpha = (.19 + .58 * Math.sin(Math.PI * z)) * Math.min(1, .18 + j * .18);
      ctx.stroke();
    }
    ctx.globalAlpha = .31;
    ctx.beginPath();
    for (let i = 0; i <= columns; i += 3) {
      ctx.moveTo(points[i * 2], points[i * 2 + 1]);
      for (let j = 1; j <= rows; j++) {
        const k = (j * (columns + 1) + i) * 2;
        ctx.lineTo(points[k], points[k + 1]);
      }
    }
    ctx.stroke();
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 1.5, 1920 / scene.clientWidth);
    w = stars.width = Math.round(stars.clientWidth * ratio);
    h = stars.height = Math.round(stars.clientHeight * ratio);
    width = terrain.width = Math.round(terrain.clientWidth * ratio);
    height = terrain.height = Math.round(terrain.clientHeight * ratio);
    columns = Math.max(156, Math.floor(width / 9));
    rows = Math.max(32, Math.min(58, Math.floor(height / 12)));
    points = new Float32Array((columns + 1) * (rows + 1) * 2);
    ink = ctx.createLinearGradient(0, 0, width, 0);
    ink.addColorStop(0, '#cf91ff');
    ink.addColorStop(.28, '#9355ff');
    ink.addColorStop(.53, '#8177ff');
    ink.addColorStop(.76, '#cc82ff');
    ink.addColorStop(1, '#9d55ff');
    scatter();
    mesh(elapsed);
    scene.classList.add('ready');
    sync();
  }
  function animate(now) {
    if (now - last >= 48) {
      elapsed += Math.min(now - last, 100) * .00031;
      last = now;
      mesh(elapsed);
    }
    frame = requestAnimationFrame(animate);
  }
  function shift() {
    wake = 0;
    scene.style.setProperty('--orbit-x', x + 'px');
    scene.style.setProperty('--orbit-y', (y + scroll) + 'px');
  }
  function sync() {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(wake);
    wake = 0;
    running = !reduce.matches && !document.hidden;
    scene.classList.toggle('paused', !running);
    if (running && pointer.matches && scene.clientWidth > 760 && document.querySelector('.hero-visual')) {
      frame = requestAnimationFrame(animate);
    }
    if (!running || !pointer.matches) {
      x = y = scroll = 0;
      shift();
    }
  }
  window.addEventListener('pointermove', event => {
    if (!running || !pointer.matches || event.pointerType === 'touch') return;
    x = (event.clientX / innerWidth - .5) * 30;
    y = (event.clientY / innerHeight - .5) * 20;
    if (!wake) wake = requestAnimationFrame(shift);
  }, {passive:true});
  window.addEventListener('scroll', () => {
    if (!running) return;
    scroll = -Math.sin(scrollY / 480) * 19;
    if (!wake) wake = requestAnimationFrame(shift);
  }, {passive:true});
  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pageshow', sync);
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(wake);
  });
  reduce.addEventListener('change', sync);
  pointer.addEventListener('change', sync);
  resize();
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(scene);
  else window.addEventListener('resize', resize);
})();
