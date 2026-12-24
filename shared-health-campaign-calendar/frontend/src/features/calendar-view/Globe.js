/**
 * Light, slowly turning globe (from the design prototype). Each country with campaigns has one
 * colour: the disease of the campaign running there today, else of its next one. Countries with a
 * campaign running today have a pulsing dot. Drag or two-finger swipe to turn it; hover or pick a
 * country to bring it to the front. It starts paused for people who ask for less motion.
 * The canvas is hidden from screen readers: the country finder next to it is the real control.
 */
import { useEffect, useRef, useState } from "react";
import { geoContains, geoDistance, geoGraticule10, geoOrthographic, geoPath } from "d3-geo";
import { Ico } from "./icons";
import { useCalendarText } from "./text";

const HOME = [-18, -6]; // faces Africa
const SPEED = 7; // degrees a second
const FRAME_MS = 1000 / 30; // drawing every country more often than this only keeps a phone busy

const prefersReducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** turnOnHover: hovering a country (on the globe or in a list) turns it to the front. */
const Globe = ({ world, countries, info, picked, hover, onHover, onPick, tip, turnOnHover = true }) => {
  const { t } = useCalendarText();
  const canvas = useRef(null);
  const tipRef = useRef(null);
  const reduce = prefersReducedMotion();
  const [playing, setPlaying] = useState(!reduce);
  const state = useRef({ rot: [...HOME], target: null, drag: null, aim: null, vel: [0, 0], hold: 0 });
  const props = useRef({});
  props.current = { info, picked, hover, playing, countries, onHover, onPick };

  // Bring the picked or hovered country to the front.
  useEffect(() => {
    const code = (turnOnHover ? hover : null) || picked;
    const ct = code ? countries.find((c) => c.code === code) : null;
    state.current.target = ct ? [-ct.lng, -Math.max(-30, Math.min(30, ct.lat))] : null;
  }, [hover, picked, countries, turnOnHover]);

  useEffect(() => {
    const cv = canvas.current;
    const ctx = cv && world ? cv.getContext?.("2d") : null;
    if (!ctx) return undefined;
    let raf = 0;
    let last = performance.now();
    let size = 0;
    let dpr = 1;
    const fit = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      size = cv.clientWidth;
      cv.width = cv.height = Math.round(size * dpr);
    };
    fit();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null;
    ro?.observe(cv);
    const grat = geoGraticule10();

    const frame = (now) => {
      // A little early is fine, so a 60 Hz screen draws every second time and not every third.
      if (now - last < FRAME_MS - 4) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const st = state.current;
      const pr = props.current;
      if (st.target) {
        const dl = ((st.target[0] - st.rot[0] + 540) % 360) - 180;
        const k = Math.min(1, dt * 4);
        st.rot = [st.rot[0] + dl * k, st.rot[1] + (st.target[1] - st.rot[1]) * k];
      } else if (st.aim) {
        const dl = ((st.aim[0] - st.rot[0] + 540) % 360) - 180;
        const dp = st.aim[1] - st.rot[1];
        const k = Math.min(1, dt * 3.5);
        st.rot = [st.rot[0] + dl * k, st.rot[1] + dp * k];
        if (Math.abs(dl) < 0.3 && Math.abs(dp) < 0.3) st.aim = null;
      } else if (!st.drag && (Math.abs(st.vel[0]) > 0.5 || Math.abs(st.vel[1]) > 0.5)) {
        st.rot = [st.rot[0] + st.vel[0] * dt, Math.max(-60, Math.min(60, st.rot[1] + st.vel[1] * dt))];
        const f = Math.pow(0.15, dt);
        st.vel = [st.vel[0] * f, st.vel[1] * f];
      } else if (pr.playing && !st.drag && now > st.hold) {
        st.vel = [0, 0];
        st.rot = [st.rot[0] + SPEED * dt, st.rot[1] + (HOME[1] - st.rot[1]) * Math.min(1, dt * 0.5)];
      }

      const r = (size / 2 - 6) * dpr;
      // No room to draw (the canvas is 0px wide while the page lays out or leaves): wait for the next frame,
      // as a negative radius makes the canvas throw.
      if (r <= 0) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const proj = geoOrthographic()
        .scale(r)
        .translate([(size * dpr) / 2, (size * dpr) / 2])
        .rotate(st.rot)
        .clipAngle(90);
      const path = geoPath(proj, ctx);
      const focus = pr.hover || pr.picked;
      ctx.clearRect(0, 0, cv.width, cv.height);

      const g = ctx.createRadialGradient(size * dpr * 0.38, size * dpr * 0.32, r * 0.1, (size * dpr) / 2, (size * dpr) / 2, r);
      g.addColorStop(0, "#ffffff");
      g.addColorStop(1, "#dcebf3");
      ctx.beginPath();
      path({ type: "Sphere" });
      ctx.fillStyle = g;
      ctx.fill();
      ctx.beginPath();
      path(grat);
      ctx.strokeStyle = "rgba(11, 75, 102, .07)";
      ctx.lineWidth = dpr;
      ctx.stroke();

      // Pass 1 fills every country. Pass 2 outlines the countries with campaigns on top, so a neighbour's
      // white border drawn later never eats into their dark outline.
      const marked = [];
      world.forEach((f) => {
        const inf = pr.info.get(f.properties.iso);
        ctx.beginPath();
        path(f);
        if (!inf) {
          ctx.fillStyle = "#e3eaef";
          ctx.fill();
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = 0.6 * dpr;
          ctx.stroke();
          return;
        }
        ctx.globalAlpha = focus && focus !== f.properties.iso ? 0.35 : 1;
        ctx.fillStyle = inf.colour;
        ctx.fill();
        ctx.globalAlpha = 1;
        marked.push(f);
      });
      // Countries with campaigns get a dark outline as well as a colour, so they stand out without relying on colour.
      ctx.lineJoin = "round";
      marked.forEach((f) => {
        ctx.beginPath();
        path(f);
        ctx.strokeStyle = "#0b3d5e";
        ctx.lineWidth = (focus === f.properties.iso ? 2.6 : 1.4) * dpr;
        ctx.stroke();
      });
      ctx.lineJoin = "miter";
      ctx.beginPath();
      path({ type: "Sphere" });
      ctx.strokeStyle = "rgba(11, 75, 102, .18)";
      ctx.lineWidth = dpr;
      ctx.stroke();

      // A campaign running today: a dot with a ring that keeps growing out.
      const centre = [-st.rot[0], -st.rot[1]];
      const pulse = (now / 1000) % 2;
      pr.countries.forEach((ct) => {
        if (!pr.info.get(ct.code)?.live) return;
        if (geoDistance([ct.lng, ct.lat], centre) > Math.PI / 2 - 0.08) return;
        const [x, y] = proj([ct.lng, ct.lat]);
        const grow = reduce || !pr.playing ? 0.5 : pulse / 2;
        ctx.beginPath();
        ctx.arc(x, y, (5 + grow * 14) * dpr, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(0, 112, 60, ${0.7 * (1 - grow)})`;
        ctx.lineWidth = 1.6 * dpr;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 4.2 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = "#00703c";
        ctx.lineWidth = 2 * dpr;
        ctx.stroke();
      });

      // Keep the label on its country.
      const tipEl = tipRef.current;
      const fc = focus ? pr.countries.find((c) => c.code === focus) : null;
      if (tipEl && fc) {
        const p = proj([fc.lng, fc.lat]);
        if (p && geoDistance([fc.lng, fc.lat], centre) < Math.PI / 2) {
          tipEl.style.left = `${p[0] / dpr}px`;
          tipEl.style.top = `${p[1] / dpr}px`;
          tipEl.style.opacity = "1";
        } else tipEl.style.opacity = "0";
      }
      raf = requestAnimationFrame(frame);
    };
    // On a phone the globe is below the first screen: it is only drawn while it can be seen.
    const start = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    };
    const io =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver((entries) => (entries[entries.length - 1].isIntersecting ? start() : cancelAnimationFrame(raf)))
        : null;
    if (io) io.observe(cv);
    else start();

    const toLonLat = (e) => {
      const b = cv.getBoundingClientRect();
      const proj = geoOrthographic()
        .scale(size / 2 - 6)
        .translate([size / 2, size / 2])
        .rotate(state.current.rot)
        .clipAngle(90);
      return proj.invert([e.clientX - b.left, e.clientY - b.top]);
    };
    const hit = (e) => {
      const ll = toLonLat(e);
      if (!ll || Number.isNaN(ll[0])) return null;
      const f = world.find((w) => props.current.info.has(w.properties.iso) && geoContains(w, ll));
      return f ? f.properties.iso : null;
    };
    const down = (e) => {
      state.current.vel = [0, 0];
      state.current.aim = null;
      state.current.drag = { x: e.clientX, y: e.clientY, rot: [...state.current.rot], moved: false, lx: e.clientX, ly: e.clientY, lt: performance.now() };
      cv.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      const d = state.current.drag;
      if (d) {
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
        if (d.moved) {
          state.current.target = null;
          state.current.rot = [d.rot[0] + dx * 0.4, Math.max(-60, Math.min(60, d.rot[1] - dy * 0.4))];
          const now = performance.now();
          const gap = Math.max(1, now - d.lt) / 1000;
          state.current.vel = [((e.clientX - d.lx) * 0.4) / gap, (-(e.clientY - d.ly) * 0.4) / gap];
          d.lx = e.clientX;
          d.ly = e.clientY;
          d.lt = now;
        }
        return;
      }
      const code = hit(e);
      cv.style.cursor = code ? "pointer" : "grab";
      if (code !== props.current.hover) props.current.onHover(code);
    };
    const up = (e) => {
      const d = state.current.drag;
      state.current.drag = null;
      if (!d) return;
      if (d.moved) {
        if (performance.now() - d.lt > 80) state.current.vel = [0, 0];
        const cap = 400;
        const v = state.current.vel;
        state.current.vel = [Math.max(-cap, Math.min(cap, v[0])), Math.max(-cap, Math.min(cap, v[1]))];
        return;
      }
      // Hovering may turn the hovered country to the front, sliding it out from under the pointer: use it anyway.
      const code = hit(e) || props.current.hover;
      if (code) {
        props.current.onPick(code);
        return;
      }
      const ll = toLonLat(e);
      if (ll && !Number.isNaN(ll[0])) state.current.aim = [-ll[0], -Math.max(-40, Math.min(40, ll[1]))];
    };
    // On a phone an up or down swipe that starts on the globe scrolls the page, and the browser ends the touch with a
    // cancel instead of an up.
    const cancel = () => {
      state.current.drag = null;
      state.current.vel = [0, 0];
    };
    const leave = () => props.current.onHover(null);
    // Two-finger trackpad swipes turn the globe; a mouse wheel still scrolls the page.
    const wheel = (e) => {
      if (e.ctrlKey) return;
      const mouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 100 && Number.isInteger(e.deltaY));
      if (mouseWheel) return;
      e.preventDefault();
      const s = state.current;
      s.target = null;
      s.aim = null;
      s.vel = [0, 0];
      s.rot = [s.rot[0] - e.deltaX * 0.3, Math.max(-60, Math.min(60, s.rot[1] + e.deltaY * 0.3))];
      s.hold = performance.now() + 2500;
    };
    cv.addEventListener("pointerdown", down);
    cv.addEventListener("pointermove", move);
    cv.addEventListener("pointerup", up);
    cv.addEventListener("pointercancel", cancel);
    cv.addEventListener("pointerleave", leave);
    cv.addEventListener("wheel", wheel, { passive: false });
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
      cv.removeEventListener("pointerdown", down);
      cv.removeEventListener("pointermove", move);
      cv.removeEventListener("pointerup", up);
      cv.removeEventListener("pointercancel", cancel);
      cv.removeEventListener("pointerleave", leave);
      cv.removeEventListener("wheel", wheel);
    };
  }, [world, reduce]);

  const focus = hover || picked;

  return (
    <div className="hcal-globe">
      <canvas ref={canvas} className="hcal-globe-cv" aria-hidden="true" />
      {focus && (
        <div ref={tipRef} className="hcal-map-tip" aria-hidden="true">
          {tip(focus)}
        </div>
      )}
      {!world && <p className="hcal-globe-load">{t("SHCC_GLOBE_LOADING")}</p>}
      <button
        type="button"
        className="hcal-globe-play"
        onClick={() => setPlaying(!playing)}
        aria-pressed={!playing}
        aria-label={t(playing ? "SHCC_GLOBE_PAUSE" : "SHCC_GLOBE_PLAY")}
      >
        <Ico name={playing ? "pause" : "play"} size={16} />
      </button>
      <span className="hcal-globe-live" aria-hidden="true">
        <i />
        {t("SHCC_GLOBE_LIVE")}
      </span>
    </div>
  );
};

export default Globe;
