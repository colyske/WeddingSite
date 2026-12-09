(() => {
  const preview = document.querySelector(".facilitator-quick-start .quick-setup-visual");
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (!preview || motion.matches) return;

  let visible = false;
  let timer = 0;
  const replayEvery = 8600;

  function playAgain() {
    if (!visible || document.hidden || motion.matches) return;
    preview.classList.remove("is-demo-playing");
    void preview.offsetWidth;
    preview.classList.add("is-demo-playing");
    timer = window.setTimeout(playAgain, replayEvery);
  }

  function stop() {
    window.clearTimeout(timer);
    timer = 0;
    preview.classList.remove("is-demo-playing");
  }

  function updateVisibility(isVisible) {
    visible = isVisible;
    if (visible) playAgain();
    else stop();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else if (visible) playAgain();
  });
  motion.addEventListener?.("change", event => {
    if (event.matches) stop();
    else if (visible) playAgain();
  });

  if (!("IntersectionObserver" in window)) {
    updateVisibility(true);
    return;
  }
  const observer = new IntersectionObserver(entries => {
    updateVisibility(entries.some(entry => entry.isIntersecting));
  }, { threshold: 0.12 });
  observer.observe(preview);
})();