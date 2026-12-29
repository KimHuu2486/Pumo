/** Purpose: Drive progressive-enhancement scroll reveals, hero parallax/tilt, envelope count-up and category spotlight for the Pumo landing page. */
/* global window, document, IntersectionObserver, requestAnimationFrame */

/** Format an integer VND amount with Vietnamese dot separators.
 * @param value Whole VND amount.
 * @returns Formatted integer string.
 */
function formatVnd(value) {
  return Math.round(value).toLocaleString('vi-VN');
}

/** Animate a numeric element from 0 to its data-count-to value using ease-out cubic timing.
 * @param element Target element carrying data-count-to.
 * @returns Nothing.
 */
function animateCount(element) {
  const target = Number(element.dataset.countTo || 0);
  if (!Number.isFinite(target) || target <= 0 || element.dataset.counted) {
    return;
  }
  element.dataset.counted = 'true';
  const duration = 950;
  const start = window.performance.now();

  /** Advance one animation frame of the counter.
   * @param now Current high-resolution timestamp.
   * @returns Nothing.
   */
  function tick(now) {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    element.textContent = formatVnd(target * eased);
    if (progress < 1) {
      requestAnimationFrame(tick);
    }
  }

  element.textContent = '0';
  requestAnimationFrame(tick);
}

/** Observe [data-reveal] blocks once and trigger nested count-up animations on entry.
 * @returns Nothing.
 */
function initReveals() {
  const blocks = document.querySelectorAll('[data-reveal]');
  if (!blocks.length) return;

  /** Reveal a block and start any nested numeric counters.
   * @param block Reveal container element.
   * @returns Nothing.
   */
  function reveal(block) {
    block.classList.add('is-visible');
    block.querySelectorAll('[data-count-to]').forEach(animateCount);
  }

  if (typeof IntersectionObserver !== 'function') {
    blocks.forEach(reveal);
    return;
  }

  const observer = new IntersectionObserver(
    /** Reveal each intersecting block once and unobserve it. @param entries Observer entries. @returns Nothing. */ (
      entries,
    ) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        reveal(entry.target);
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.16, rootMargin: '0px 0px -40px 0px' },
  );

  blocks.forEach(
    /** Reveal visible blocks immediately or register them with the observer. @param block Reveal container element. @returns Nothing. */ (
      block,
    ) => {
      const rect = block.getBoundingClientRect();
      if (rect.top < window.innerHeight * 0.92) {
        reveal(block);
      } else {
        observer.observe(block);
      }
    },
  );
}

/** Update the top reading progress bar and subtle hero dashboard parallax via rAF.
 * @returns Nothing.
 */
function initScrollMotion() {
  const root = document.documentElement;
  const heroFrame = document.querySelector('[data-hero-frame]');
  let rafId = 0;

  /** Compute current scroll progress and hero parallax offset.
   * @returns Nothing.
   */
  function update() {
    rafId = 0;
    const maxScroll = Math.max(
      1,
      document.documentElement.scrollHeight - window.innerHeight,
    );
    const progress = Math.max(0, Math.min(1, window.scrollY / maxScroll));
    root.style.setProperty('--scroll-p', progress.toFixed(4));

    if (heroFrame) {
      const parallax = Math.max(-24, Math.min(0, -window.scrollY * 0.06));
      heroFrame.style.setProperty('--px', `${parallax.toFixed(2)}px`);
    }
  }

  window.addEventListener(
    'scroll',
    /** Schedule one scroll update per animation frame. @returns Nothing. */ () => {
      if (!rafId) rafId = requestAnimationFrame(update);
    },
    { passive: true },
  );
  update();
}

/** Add damped micro-tilt to the hero dashboard frame on fine-pointer desktops.
 * @returns Nothing.
 */
function initHeroTilt() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const heroFrame = document.querySelector('[data-hero-frame]');
  if (!heroFrame) return;

  heroFrame.addEventListener(
    'pointermove',
    /** Tilt the hero dashboard frame slightly toward the pointer. @param event Pointer move event. @returns Nothing. */ (
      event,
    ) => {
      const rect = heroFrame.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - 0.5;
      const y = (event.clientY - rect.top) / rect.height - 0.5;
      heroFrame.style.setProperty('--ry', `${(x * 3.2).toFixed(2)}deg`);
      heroFrame.style.setProperty('--rx', `${(-y * 2.4).toFixed(2)}deg`);
    },
  );

  heroFrame.addEventListener(
    'pointerleave',
    /** Reset hero dashboard tilt when pointer exits. @returns Nothing. */ () => {
      heroFrame.style.setProperty('--rx', '0deg');
      heroFrame.style.setProperty('--ry', '0deg');
    },
  );
}

/** Spotlight matching envelope bar segments when hovering or focusing legend items.
 * @returns Nothing.
 */
function initEnvelopeSpotlight() {
  const demo = document.querySelector('.envelope-demo');
  if (!demo) return;
  const items = demo.querySelectorAll('.legend-item[data-seg]');

  items.forEach(
    /** Wire spotlight hover and focus handlers for one legend item. @param item Legend item element. @returns Nothing. */ (
      item,
    ) => {
      const key = item.dataset.seg;
      /** Activate spotlight for this envelope category.
       * @returns Nothing.
       */
      const focus = () => {
        if (key) demo.dataset.focusSeg = key;
      };
      /** Clear spotlight state.
       * @returns Nothing.
       */
      const clear = () => {
        delete demo.dataset.focusSeg;
      };
      item.addEventListener('pointerenter', focus);
      item.addEventListener('pointerleave', clear);
      item.addEventListener('focus', focus);
      item.addEventListener('blur', clear);
    },
  );
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const prefersReduced = window.matchMedia(
    '(prefers-reduced-motion: reduce)',
  ).matches;
  if (!prefersReduced) {
    document.documentElement.classList.add('has-motion');
    initReveals();
    initScrollMotion();
    initHeroTilt();
    initEnvelopeSpotlight();
  }
}
