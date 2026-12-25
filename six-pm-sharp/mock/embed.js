// Inside the HCM Console the pages are shown in a frame (?embed=1). There the page's own side menu is hidden, so this
// puts one navigation bar on top of every page and keeps each link between the pages in the framed form.
(() => {
  const q = new URLSearchParams(location.search), asked = (q.get('c') || '').replace(/[^a-z0-9-]/g, '');
  const adminPage = /(campaigns|rule-sets)\.html$/.test(location.pathname);
  // The administrator pages belong to no campaign, so the campaign last looked at is kept for the way back.
  try { if (!adminPage) sessionStorage.setItem('sps-camp', asked); } catch (e) { /* storage switched off: the way back opens the main campaign */ }
  const last = () => { try { return adminPage ? sessionStorage.getItem('sps-camp') || '' : ''; } catch (e) { return ''; } };
  if (!q.has('embed')) {
    document.addEventListener('DOMContentLoaded', () => { const b = document.getElementById('sps-back'); if (b && last()) b.href = './?c=' + last(); });
    return;
  }
  document.documentElement.classList.add('embed');
  const dir = location.pathname.replace(/[^/]*$/, ''), camp = asked || last();
  const here = location.pathname.slice(dir.length) || 'index.html';
  const withCamp = (page) => page + '?embed=1' + (camp ? '&c=' + camp : '');
  const items = [['index.html', 'Supervisor screen', withCamp('./')], ['plan.html', 'Day 0, Preparation', withCamp('plan.html')], ['campaigns.html', 'Campaigns', 'campaigns.html?embed=1'],
    ['rule-sets.html', 'Rule sets by campaign type', 'rule-sets.html?embed=1'], ['rules.html', 'Rules for this campaign', withCamp('rules.html')]];
  document.addEventListener('DOMContentLoaded', () => {
    const nav = document.createElement('nav');
    nav.id = 'sps-nav';
    nav.setAttribute('aria-label', 'Supervisor Next Best Action pages');
    nav.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;padding:8px 10px;margin:0 0 12px;background:#fff;border:1px solid #d9deee;border-radius:12px;font:500 13.5px/1.2 "DM Sans",system-ui,sans-serif';
    // The rule sets and the campaign list are the administrator's pages: there the bar holds those two only.
    const ADMIN = ['campaigns.html', 'rule-sets.html'], admin = ADMIN.includes(here);
    for (const [file, label, href] of items.filter((x) => !admin || ADMIN.includes(x[0]))) {
      const a = document.createElement('a'), on = file === here;
      a.href = href;
      a.textContent = label;
      if (on) a.setAttribute('aria-current', 'page');
      a.dataset.page = file;
      a.style.cssText = 'padding:8px 12px;border-radius:8px;text-decoration:none;color:' + (on ? '#fff' : '#1A2550') + ';background:' + (on ? '#1A2550' : 'transparent');
      nav.append(a);
    }
    document.body.prepend(nav);
    // The one who only sees the confirmed plan (the health facility supervisor) gets their own campaign, not the other pages.
    // In the console the sign-in happens after the page has loaded, so the supervisor screen calls this again once it knows who is signed in.
    window.spsRole = (who) => {
      if (admin && who && who.role && who.role !== 'viewer' && !nav.querySelector('[data-page="index.html"]')) { // also a supervisor: one way back, nothing more
        const back = document.createElement('a');
        back.href = withCamp('./'); back.textContent = 'Back to the supervisor screen'; back.dataset.page = 'index.html';
        back.style.cssText = 'margin-left:auto;padding:8px 12px;border-radius:8px;color:#1A2550;font-weight:400';
        nav.append(back);
      }
      if (who && who.role === 'viewer' && !(who.roles || []).includes('SYSTEM_ADMINISTRATOR')) nav.querySelectorAll('a').forEach((a) => { if (['campaigns.html', 'rule-sets.html'].includes(a.dataset.page)) a.remove(); });
    };
    fetch(dir + 'api/session').then((r) => r.json()).then(window.spsRole).catch(() => {});
  });
  // any other link to one of these pages stays framed too
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || a.target === '_blank') return;
    const u = new URL(a.getAttribute('href'), location.href);
    if (u.origin !== location.origin || !u.pathname.startsWith(dir) || u.pathname.slice(dir.length).includes('/') || u.searchParams.has('embed')) return;
    u.searchParams.set('embed', '1');
    a.href = u.toString();
  }, true);
})();
