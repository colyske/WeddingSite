(function () {
  const button = document.getElementById("account-menu-btn");
  const menu = document.getElementById("account-menu");
  if (!button || !menu) return;
  const close = () => {
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  button.addEventListener("click", event => {
    menu.hidden = !menu.hidden;
    button.setAttribute("aria-expanded", String(!menu.hidden));
    event.stopPropagation();
  });
  document.addEventListener("click", event => {
    if (!menu.contains(event.target) && !button.contains(event.target)) close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") { close(); button.focus(); }
  });
  const role = window.WS?.role?.();
  const label = document.getElementById("role-display") || document.getElementById("role-badge");
  if (role && label) label.textContent = "Role: " + role.charAt(0).toUpperCase() + role.slice(1);
  if (["admin", "superadmin", "owner"].includes(role || "")) {
    const admin = document.getElementById("admin-dashboard");
    if (admin) admin.style.display = "flex";
  }
  if (role === "owner") {
    const owner = document.getElementById("owner-profile");
    if (owner) owner.style.display = "flex";
  }
  const menuSignOut = document.getElementById("account-menu-signout");
  menuSignOut?.addEventListener("click", () => {
    const existing = document.getElementById("sign-out-btn") || document.getElementById("sign-out");
    if (existing) existing.click();
    else { window.WS?.clear?.(); location.replace("/signin.html"); }
  });
})();