(() => {
  'use strict';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const cards = [...document.querySelectorAll('.packs > .pack, .hero-visual, .alternative-pack')];
  let frame = 0, active = null, point = null;
  const reset = () => { cancelAnimationFrame(frame); frame = 0; if (active) ['--tilt-x','--tilt-y','--tilt-angle','--light-x','--light-y'].forEach(key => active.style.removeProperty(key)); active = null; point = null; };
  const render = () => {
    frame = 0;
    if (!active || !point || motion.matches || !fine.matches) return;
    const rect = active.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (point.x - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (point.y - rect.top) / rect.height));
    const rx = (0.5-y)*3, ry = (x-0.5)*5;
    active.style.setProperty('--tilt-x', String(rx));
    active.style.setProperty('--tilt-y', String(ry));
    active.style.setProperty('--tilt-angle', `${Math.hypot(rx,ry)}deg`);
    active.style.setProperty('--light-x', `${x*100}%`);
    active.style.setProperty('--light-y', `${y*100}%`);
  };
  cards.forEach(card => {
    card.dataset.studioTilt = '';
    card.addEventListener('pointermove', event => {
      if (!fine.matches || motion.matches || event.pointerType === 'touch') return;
      if (active !== card) { reset(); active = card; }
      point = {x:event.clientX,y:event.clientY};
      if (!frame) frame = requestAnimationFrame(render);
    }, {passive:true});
    card.addEventListener('pointerleave',reset);
    card.addEventListener('focusin',reset);
  });
  const pause = () => { document.body.classList.toggle('studio-paused', document.hidden || motion.matches); reset(); };
  document.addEventListener('visibilitychange',pause);
  motion.addEventListener('change',pause); fine.addEventListener('change',reset);
  window.addEventListener('pagehide',reset); window.addEventListener('pageshow',pause);
  if ('IntersectionObserver' in window) {
    const hero = document.querySelector('.hero-visual');
    if (hero) {
      const observer = new IntersectionObserver(entries => { hero.style.setProperty('animation-play-state',entries[0].isIntersecting?'running':'paused'); hero.classList.toggle('studio-outside',!entries[0].isIntersecting); }, {rootMargin:'100px'});
      observer.observe(hero);
      window.addEventListener('pagehide',()=>observer.disconnect());
      window.addEventListener('pageshow',()=>observer.observe(hero));
    }
  }
  pause();
})();
