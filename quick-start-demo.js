(() => {
  const preview = document.querySelector(".facilitator-quick-start .quick-setup-visual");
  if (!preview || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const play = () => preview.classList.add("is-demo-playing");
  if (!("IntersectionObserver" in window)) {
    play();
    return;
  }

  const observer = new IntersectionObserver((entries) => {
    if (entries.some(entry => entry.isIntersecting)) {
      play();
      observer.disconnect();
    }
  }, { threshold: 0.12 });

  observer.observe(preview);
})();
