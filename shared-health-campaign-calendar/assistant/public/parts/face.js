// The helper's face, as drawn for the calendar website. Decorative: the words beside it carry the name.
let made = 0;
export function face(size) {
  const id = `face-${made += 1}`;
  const box = document.createElement('template');
  box.innerHTML = `<svg class="face" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">
    <circle cx="32" cy="32" r="32" fill="#fbeee8"/><clipPath id="${id}"><circle cx="32" cy="32" r="32"/></clipPath>
    <g clip-path="url(#${id})"><path d="M8 66c2-13 12-19 24-19s22 6 24 19z" fill="#0b4b66"/><path d="M27 47l5 6 5-6" fill="none" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>
    <rect x="28" y="38" width="8" height="9" rx="3" fill="#8d5524"/><circle cx="32" cy="28" r="13" fill="#a86b3c"/><path d="M18.6 28c-.6-10 5.6-16.4 13.4-16.4S46 18 45.4 28c-2.2-5.6-6.6-8.6-13.4-8.6S20.800 22.400 18.600 28z" fill="#2b1b12"/>
    <circle cx="25" cy="33" r="2.200" fill="#e58b6b" opacity=".55"/><circle cx="39" cy="33" r="2.200" fill="#e58b6b" opacity=".55"/>
    <g class="blink"><circle cx="27" cy="28.500" r="1.900" fill="#1d1d1d"/><circle cx="37" cy="28.500" r="1.900" fill="#1d1d1d"/></g><path d="M27.500 34c2.400 2.400 6.600 2.400 9 0" fill="none" stroke="#3a1f10" stroke-width="1.600" stroke-linecap="round"/></g>
    <g class="hand"><path d="M50 52l5-11" stroke="#0b4b66" stroke-width="4" stroke-linecap="round"/><circle cx="55.500" cy="39" r="3.600" fill="#a86b3c"/></g></svg>`;
  return box.content.firstElementChild;
}
