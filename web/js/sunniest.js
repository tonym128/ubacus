// The sunniest spots near pin A, read off the finished sun map.
import { $, R, S, pinTag, text } from './state.js';
import { compass } from './ui.js';
import { addPin, movePin } from './place.js';

let from = null;
const pinA = () => `${S.pins[0].lat},${S.pins[0].lon}`;
export function clearBest(ready) {
  if (!ready && document.activeElement?.closest('.best,#best')) $('b-heat').focus();
  from = null;
  $('b-best').disabled = !ready;
  $('best').hidden = true;
  $('best').replaceChildren();
  $('b-best').setAttribute('aria-expanded', false);
  text('best-say', '');
}
// Distances are from pin A, so the list goes when it moves.
export function checkBest() { if (from && from !== pinA()) clearBest(true); }
export function findBest() {
  const a = R.engine.sunniest(+$('best-slope').value, +$('best-dist').value), n = a.length / 6;
  from = pinA();
  $('best').replaceChildren(...Array.from({ length: n }, (_, i) => row(...a.slice(i * 6, i * 6 + 6))));
  $('best').hidden = !n;
  $('b-best').setAttribute('aria-expanded', true);
  const wide = Math.max(10, Math.round(R.engine.heat_cell() / 10) * 10);
  text('best-say', n ? `${n === 1 ? 'One spot' : `${n} spots`}, estimated for ${wide} m squares. Check with a pin.` : 'No spot fits. Allow steeper ground, a longer distance or another period.');
}
function row(lat, lon, h, m, d, az) {
  const li = document.createElement('li'), far = d < 100 ? 'beside pin A' : `${(d / 1000).toFixed(1)} km ${compass(az)}`;
  li.innerHTML = `<button aria-expanded="false"><b>${h.toFixed(1)} h</b> <span>${Math.round(m / 10) * 10} m high</span> <span>${far}</span></button><div class="row" hidden><button>Move pin here</button><button>Compare this spot</button></div>`;
  const [head, move, add] = li.querySelectorAll('button');
  head.onclick = () => {
    const on = head.getAttribute('aria-expanded') !== 'true';
    for (const o of $('best').children) { o.firstChild.setAttribute('aria-expanded', on && o === li); o.lastChild.hidden = !on || o !== li; }
    move.textContent = `Move pin ${pinTag() && `${pinTag()} `}here`;
    if (on) li.scrollIntoView({ block: 'nearest' });
  };
  move.onclick = () => { movePin(lat, lon); $('b-best').focus(); };
  add.onclick = () => addPin(lat, lon);
  return li;
}
