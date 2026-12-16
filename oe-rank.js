// Alternate views of the existing private report. No cache, timers, storage or
// global listeners. Replacing the report on lock discards the entire view.
window.oeRank = (() => {
  'use strict';
  const t = (el, en) => window.slEnglish ? en : el;
  const unit = n => (n > 0 ? '+' : '') + (window.slEnglish ? n.toFixed(2) : n.toFixed(2).replace('.', ','));
  function node(tag, cls, label) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (label != null) n.textContent = label;
    return n;
  }
  function vector(tag, cls) {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    n.setAttribute('class', cls);
    return n;
  }

  // Orthographic projection. Keep one common zero plane and one linear scale
  // for gains and losses. At this yaw limit adjacent columns cannot overlap.
  function draw(svg, entries, angle, active) {
    const yaw = angle * Math.PI / 180, pitch = 19 * Math.PI / 180;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const n = entries.length, values = entries.map(e => e.net);
    const high = Math.max(0, ...values), low = Math.min(0, ...values);
    const scale = 152 / (high - low || 1);
    const zero = high === low ? 76 : high * scale;
    const half = Math.max(n, 4) * 50 * c + 10;
    const margin = 8 + ((n * 50 - 18) * Math.abs(s) + 32 * c) * Math.sin(pitch);
    svg.setAttribute('viewBox', [-half, -margin, half*2, 152 + margin*2].join(' '));
    const project = ([x,y,z]) => [x*c-z*s, zero-y*scale+(x*s+z*c)*Math.sin(pitch)].join(',');
    const scene = document.createDocumentFragment();
    function face(cls, ...vertices) {
      const polygon = vector('polygon', cls);
      polygon.setAttribute('points', vertices.map(project).join(' '));
      scene.append(polygon);
    }
    const slab = (x, y, w, d) => [[x-w,y,-d],[x+w,y,-d],[x+w,y,d],[x-w,y,d]];
    face('oer-floor', ...slab(0, 0, n*50-18, 32));
    for (let i=1; i<n; i++) {
      const x = (i - n/2) * 100;
      face('oer-seam', [x,0,-32],[x,0,32]);
    }
    entries.forEach(({net}, i) => {
      const x = (i-(n-1)/2)*100;
      const base = slab(x, Math.min(0,net), 23, 16);
      const top = slab(x, Math.max(0,net), 23, 16);
      const cls = net > 0 ? 'oer-gain' : net < 0 ? 'oer-loss' : 'oer-flat';
      if (active === i) face('oer-frame', ...slab(x,0,30,25));
      if (net) {
        const a = s < 0 ? 0 : 1, b = 3-a;
        face(cls+' oer-side', base[a], base[b], top[b], top[a]);
        face(cls+' oer-front', base[2], base[3], top[3], top[2]);
      }
      face(cls+' oer-cap', ...top);
    });
    svg.replaceChildren(scene);
  }

  function view(entries, kind, days, saved, body) {
    const panel = node('details', 'oe-rank oer-'+kind);
    const summary = node('summary');
    const netLabel = t('Καθαρές μονάδες', 'Net units');
    const scope = entries.length === 1 ? '#1' : '#1–'+entries.length;
    summary.append(node('span', 'oer-tag', '3D'), node('span', '', netLabel+' · '+scope),
      node('span', 'oer-period', days+t(' ημέρες', ' days')));
    summary.dataset.filter = kind+'-plot';
    panel.append(summary);
    const wrap = node('div', 'oer-wrap'), plot = node('div', 'oer-plot');
    const svg = vector('svg', 'oer-scene');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('preserveAspectRatio', 'none');
    const bars = node('div', 'oer-bars');
    bars.style.width = Math.min(100, entries.length*25)+'%';
    plot.append(svg, bars);
    const info = node('div', 'oer-info');
    const selected = node('div', 'oer-current');
    selected.setAttribute('aria-live', 'polite');
    selected.setAttribute('aria-atomic', 'true');
    const details = node('button', 'oer-open', t('Ανάλυση', 'Breakdown')+' →');
    details.type = 'button';
    info.append(selected, details);
    const rotation = node('label', 'oer-rotation', t('Σύρε για περιστροφή', 'Drag to rotate'));
    const slider = node('input');
    slider.type = 'range';
    slider.min = '-38'; slider.max = '38';
    slider.value = saved.angle ?? '21';
    slider.setAttribute('aria-label', t('Γωνία περιστροφής', 'Rotation angle'));
    slider.dataset.filter = kind+'-angle';
    const degrees = node('span');
    rotation.append(slider, degrees);
    wrap.append(plot, info, rotation);
    panel.append(wrap);

    let active = Math.max(0, entries.findIndex(e => e.key === saved.key));
    function paint() {
      const angle = Number(slider.value);
      degrees.textContent = angle+'°';
      slider.setAttribute('aria-valuetext', degrees.textContent);
      draw(svg, entries, angle, active);
    }
    function select(i) {
      active = i;
      const e = entries[i];
      panel.dataset.selection = e.key;
      [...bars.children].forEach((btn, j) => btn.setAttribute('aria-pressed', String(i===j)));
      selected.replaceChildren(node('span', 'oer-name', '#'+(i+1)+' · '+e.name),
        node('strong', e.cls, unit(e.net)+t(' μον.', ' u')),
        node('span', 'oer-caption', 'ROI '+e.roi+' · '+e.n+t(' αποτελέσματα', ' graded')),
        ...(e.n<30 ? [node('span','oer-note', t('Μικρό δείγμα', 'Small sample'))] : []));
      paint();
    }
    // Let a tap pick a column and a horizontal drag rotate the plot. Leave
    // vertical scrolling and pinch zoom to the browser on small screens.
    let drag = null, moved = false;
    bars.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0) return;
      moved = false;
      drag = {id:e.pointerId, x:e.clientX, angle:Number(slider.value)};
      e.target.closest('button')?.setPointerCapture?.(e.pointerId);
    };
    bars.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX-drag.x;
      if (!moved && Math.abs(dx)<5) return;
      moved = true;
      const before = slider.value;
      slider.value = String(Math.round(drag.angle + dx*.38));
      if (slider.value !== before) paint();
    };
    bars.onpointerup = bars.onpointercancel = bars.onlostpointercapture = e => {
      if (drag?.id === e.pointerId) drag = null;
    };
    entries.forEach((e, i) => {
      const btn = node('button', 'oer-bar '+e.cls);
      btn.type = 'button';
      btn.dataset.filter = kind+'-column-'+i;
      btn.setAttribute('aria-label', '#'+(i+1)+' · '+e.name+' · '+unit(e.net)+t(' μονάδες',' units'));
      btn.append(node('span', '', '#'+(i+1)), node('span','',unit(e.net)));
      btn.onclick = e => { if (!moved || !e.detail) select(i); };
      bars.append(btn);
    });
    slider.oninput = paint;
    details.onclick = () => {
      // The report replaces its DOM on expansion. Focus the replacement row.
      const selector = kind === 'leaders' ? '[data-filter="leader'+active+'"]' : '.rp-row[data-result="'+active+'"]';
      const row = body.querySelector(selector);
      if (row?.getAttribute('aria-expanded') === 'false') row.click();
      const target = body.querySelector(selector);
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:'center'});
    };
    panel.ontoggle = () => {
      if (panel.open && !svg.firstChild) select(active);
    };
    panel.open = saved.open;
    if (panel.open) select(active);
    return panel;
  }

  function render(fragment, body, leaders, groups, options) {
    function attach(kind, anchor, list, days) {
      if (!anchor || !list?.length) return;
      const previous = body.querySelector('.oer-'+kind);
      const saved = {open:!!previous?.open, angle:previous?.querySelector('input')?.value,
        key:previous?.dataset.selection};
      // Pass only the five displayed summaries to the interactive component.
      const entries = list.slice(0,5).map(g => {
        const {n,roi} = g.s;
        const net = Math.abs(g.s.net) <= Number.EPSILON*n ? 0 : g.s.net;
        const band = window.slEnglish ? g.band.replaceAll(',','.') : g.band;
        const name = [g.league, band, kind==='filtered' && g.league && (g.list[0].sport || g.sport)].filter(Boolean).join(' · ');
        return {key:g.key, name, n, roi, net, cls:net>0?'oer-gain':net<0?'oer-loss':'oer-flat'};
      });
      if (entries.every(e=>Number.isFinite(e.net))) anchor.before(view(entries,kind,days,saved,body));
    }
    attach('leaders', fragment.querySelector('.rp-top-head'), leaders, 90);
    attach('filtered', fragment.querySelector('.rp-rows'), groups, options.days);
  }
  return {render};
})();
