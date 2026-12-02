// Widths share the transport's clock, including gaps and the part of the day past midnight.
export function mountActivityBand(band, tooltip, activities, start, end, clock, seek) {
  let cursor = start;
  let color = 0;
  const steps = new DocumentFragment();
  function gap(duration) {
    if (duration <= 0) return;
    const el = document.createElement('span');
    el.className = 'activity-block gap';
    el.style.flexGrow = duration;
    el.setAttribute('aria-hidden', 'true');
    steps.append(el);
  }

  for (const activity of activities) {
    const from = Math.max(activity.t0, start);
    const to = Math.min(activity.t1, end);
    if (to <= from) continue;
    gap(from - cursor);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'activity-block';
    button.style.flexGrow = to - from;
    button.dataset.color = color;
    button.dataset.start = from;
    button.dataset.clock = clock(from) + ' – ' + clock(to);
    button.dataset.label = activity.label;
    button.setAttribute('aria-label', activity.label + ', ' + button.dataset.clock);
    steps.append(button);
    color = (color + 1) % 5;
    cursor = to;
  }
  gap(end - cursor);
  band.replaceChildren(steps);

  const time = document.createElement('time');
  const name = document.createElement('strong');
  tooltip.replaceChildren(time, name);
  let current;
  function hide() {
    tooltip.hidden = true;
    current = undefined;
  }
  function show(button, pointerX) {
    if (!button?.matches('button.activity-block')) return hide();
    if (current !== button) {
      current = button;
      time.textContent = button.dataset.clock;
      name.textContent = button.dataset.label;
      tooltip.hidden = false;
    }
    const box = button.getBoundingClientRect();
    const tip = tooltip.getBoundingClientRect();
    const x = pointerX ?? box.left + box.width / 2;
    tooltip.style.left = Math.max(8, Math.min(x - tip.width / 2, document.documentElement.clientWidth - tip.width - 8)) + 'px';
    tooltip.style.top = Math.max(6, box.top < tip.height + 12 ? box.bottom + 7 : box.top - tip.height - 7) + 'px';
  }
  let pointer;
  function reposition() {
    if (!current) return;
    if (pointer) {
      const target = document.elementFromPoint(pointer.x, pointer.y);
      if (target && band.contains(target)) return show(target, pointer.x);
    } else if (current === document.activeElement) {
      const box = current.getBoundingClientRect();
      if (box.top >= 0 && box.bottom <= window.innerHeight) return show(current);
    }
    hide();
  }
  band.addEventListener('pointermove', e => {
    pointer = {x:e.clientX, y:e.clientY};
    show(e.target, pointer.x);
  });
  band.addEventListener('pointerleave', () => { pointer = undefined; hide(); });
  band.addEventListener('focusin', e => { pointer = undefined; show(e.target); });
  band.addEventListener('focusout', hide);
  band.addEventListener('keydown', e => { if (e.key === 'Escape') hide(); });
  band.addEventListener('click', e => {
    if (e.target.matches('button.activity-block')) seek(Number(e.target.dataset.start));
  });
  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, {capture:true, passive:true});
}
