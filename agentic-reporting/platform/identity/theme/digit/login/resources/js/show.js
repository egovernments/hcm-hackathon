// "Show password": swaps the field's type. The button stays hidden when scripts are off.
for (const b of document.querySelectorAll("[data-show]")) {
  const fields = b.dataset.show.split(" ").map((id) => document.getElementById(id));
  b.hidden = false;
  b.onclick = () => { const on = fields[0].type === "password"; fields.forEach((f) => { f.type = on ? "text" : "password"; }); b.setAttribute("aria-pressed", String(on)); };
  b.form?.addEventListener("submit", () => fields.forEach((f) => { f.type = "password"; })); // so the browser never keeps it as plain text
}
