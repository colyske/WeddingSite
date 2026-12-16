/* Enlarge the already saved or selected cover without uploading a second copy. */
(function () {
  const image = document.getElementById("cover-photo-preview");
  if (!image) return;
  const button = document.createElement("button");
  button.type = "button"; button.className = "ghost"; button.textContent = "Enlarge photo preview"; button.hidden = true;
  image.after(button);
  const dialog = document.createElement("dialog");
  dialog.className = "keepsake-photo-dialog"; dialog.setAttribute("aria-label", "Cover photo preview");
  const large = document.createElement("img"); large.alt = "Wedding cover photo preview";
  const close = document.createElement("button"); close.type = "button"; close.textContent = "Close preview";
  dialog.append(large, close); document.body.append(dialog);
  const sync = () => { button.hidden = image.hidden || !image.getAttribute("src"); };
  new MutationObserver(sync).observe(image, { attributes: true, attributeFilter: ["hidden", "src"] });
  button.addEventListener("click", () => {
    if (image.hidden || !image.getAttribute("src")) return;
    large.src = image.src; dialog.showModal();
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => large.removeAttribute("src"));
  sync();
})();
