// Small pieces of interface used everywhere: messages, tooltips, formatting.
import * as T from './time.js';
import { $, S, canvas } from './state.js';

let toastT = 0;
export function toast(s, ms = 5000) { $('toast').textContent = s; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, ms); }
export function progress(label, f) { $('load').hidden = f >= 1; $('load').firstElementChild.textContent = label; $('load').querySelector('b').style.transform = `scaleX(${f})`; }
export const lossText = (ms) => (!Number.isFinite(ms) ? '–' : ms < 45e3 ? 'none' : T.dur(ms));
export const avg = (a, f) => a.reduce((s, x) => s + f(x), 0) / a.length;
export const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : NaN; };
export const compass = (a) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8];
export function tip(s, x, y) { const t = $('tip'); t.textContent = s; t.hidden = false; const w = t.offsetWidth, h = t.offsetHeight; t.style.left = `${Math.min(innerWidth - w - 8, x + 14)}px`; t.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, y + 14))}px`; }
export function placing(m) { S.mode = m; canvas.classList.toggle('placing', !!m); if (m) toast('Click the land where the new pin should go. Press Escape to cancel.'); else $('toast').hidden = true; }
