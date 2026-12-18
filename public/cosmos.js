(() => {
  'use strict';
  const orbit = document.querySelector('.orbit');
  if (orbit) {
    const motion = matchMedia('(prefers-reduced-motion: no-preference) and (pointer: fine)');
    const track = event => {
      if (orbit.classList.contains('offstage') || event.pointerType !== 'mouse') return;
      orbit.style.setProperty('--x', (event.clientX / innerWidth - .5) * 30 + 'px');
      orbit.style.setProperty('--y', (event.clientY / innerHeight - .5) * 26 + 'px');
    };
    function sync() {
      if (motion.matches) window.addEventListener('pointermove',track,{ passive:true });
      else {
        window.removeEventListener('pointermove',track);
        orbit.style.removeProperty('--x');
        orbit.style.removeProperty('--y');
      }
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => orbit.classList.toggle('offstage', !entry.isIntersecting)).observe(orbit);
    }
    motion.addEventListener('change',sync);
    sync();
  }

  document.querySelectorAll('.walkthrough').forEach(guide => {
    const steps = [...guide.querySelectorAll('[data-stage]')];
    const scenes = guide.querySelectorAll('[data-scene]');
    function select(step) {
      steps.forEach(button => button.setAttribute('aria-pressed', String(button === step)));
      scenes.forEach(scene => { scene.hidden = scene.dataset.scene !== step.dataset.stage; });
    }
    steps.forEach((step,index) => {
      step.addEventListener('click', () => select(step));
      step.addEventListener('keydown', event => {
        const direction = { ArrowUp:-1, ArrowLeft:-1, ArrowDown:1, ArrowRight:1 }[event.key];
        if (!direction) return;
        event.preventDefault();
        const next = steps[(index + direction + steps.length) % steps.length];
        next.focus();
        select(next);
      });
    });
    select(steps[0]);
    guide.classList.add('interactive');
  });
})();
