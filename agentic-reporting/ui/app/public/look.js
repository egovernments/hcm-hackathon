// The chosen look before the first paint. A file of its own, because the page's script policy allows no script inside the page.
try { const t = localStorage.getItem("cr.look"); if (t) document.documentElement.dataset.theme = JSON.parse(t); } catch { /* the usual look */ }
