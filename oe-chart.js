// A second view of the exact series returned by loadHistory(). The existing
// chart, bookmaker selector, recording table and data requests remain intact.
globalThis.OEChart = (() => {
  'use strict';
  const t = (el, en) => globalThis.slEnglish ? en : el;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const camera = { yaw: 19, pitch: 19 };
  const fullClock = new Intl.DateTimeFormat('en-GB', {
    day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit',
    timeZone:'Europe/Athens', hourCycle:'h23'
  });
  const decimal = new Intl.NumberFormat('en-GB', {
    minimumFractionDigits:2, maximumFractionDigits:10, useGrouping:false
  });
  let useDepth = false;

  function prepare(ticks, start, end, changes) {
    const points = [], streams = new Map(), lanes = new Map(), breaks = new Map();
    let low = Infinity, high = -Infinity;
    function add(row, time, price) {
      const key = JSON.stringify([row.event_id, row.book]);
      if (!lanes.has(key)) {
        const name = bookName(row.book), feed = typeof bookFeed === 'function' && bookFeed(row.book);
        lanes.set(key, {
          key, color:bookColor(row.book),
          name:feed && !name.includes(feed) ? name+' · '+feed : name, points:[]
        });
      }
      const lane = lanes.get(key);
      const point = {row, lane, time, price};
      lane.points.push(point);
      points.push(point);
      return point;
    }
    for (const tick of ticks) {
      const time = Date.parse(tick.ts), price = Number(tick.odds);
      if (!tick.book || !(time >= start && time <= end) || !Number.isFinite(price) || price <= 1) continue;
      const p = add(tick, time, price);
      low = Math.min(price, low);
      high = Math.max(price, high);
      const id = JSON.stringify([tick.event_id, tick.book, tick.period, tick.mtype, tick.selection, tick.line, tick.stage]);
      if (!streams.has(id)) streams.set(id, []);
      streams.get(id).push(p);
    }
    if (!points.length) return null;
    for (const event of changes) {
      if (!event.book || !(event.time >= start && event.time <= end)) continue;
      const p = add(event, event.time, null);
      if (!breaks.has(p.lane)) breaks.set(p.lane, []);
      breaks.get(p.lane).push(event.time);
    }

    // Same adjacency rules as paintTicks. Sparse captures and interruptions
    // are shown as separate points, never reconstructed with invented prices.
    const byTime = (a,b) => a.time-b.time;
    for (const stream of streams.values()) {
      stream.sort(byTime);
      for (let i=1; i<stream.length; i++) {
        const a = stream[i-1], b = stream[i], gap = b.time - a.time;
        if (gap <= 0 || gap > 90000 || stream[i-2]?.time === a.time || stream[i+1]?.time === b.time ||
            a.row.event_id == null || a.row.id == null || b.row.previousTickId == null ||
            String(a.row.id) !== String(b.row.previousTickId) ||
            breaks.get(a.lane)?.some(time => time >= a.time && time <= b.time)) continue;
        b.prev = a;
      }
    }
    points.sort(byTime);
    const first = points[0].time, last = points[points.length-1].time;
    const span = last-first, pad = Math.max((high-low)*.1, .01);
    const min = Math.max(1, low-pad), max = high+pad;
    const ordered = [...lanes.values()].sort((a,b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    ordered.forEach((lane,i) => { lane.z = ordered.length === 1 ? 0 : .49 - .98*i/(ordered.length-1); });
    points.forEach((p,i) => {
      p.index = i;
      p.x = span ? 2*(p.time-first)/span - 1 : 0;
      p.y = p.price == null ? 0 : (p.price-min)/(max-min);
    });
    return {points, lanes:ordered, first, last, min, max};
  }

  // Perspective camera. Fit the eight corners of the recording volume
  // inside the available canvas, leaving space for the two numerical axes.
  function project(width, height, left) {
    const yaw = camera.yaw*Math.PI/180, pitch = camera.pitch*Math.PI/180;
    const c = Math.cos(yaw), s = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const h = clamp((height-51)*2/(width-left-34), .55, 1.8);
    const raw = (x,y,z) => {
      const u = (y-.5)*h, depth = z*c - x*s;
      const scale = 6 / (6 + depth*cp - u*sp);
      return {x:(x*c + z*s)*scale, y:-(u*cp + depth*sp)*scale};
    };
    const corners = [];
    for (const x of [-1,1]) for (const y of [0,1]) for (const z of [-.5,.5]) corners.push(raw(x,y,z));
    const xs = corners.map(p=>p.x), ys = corners.map(p=>p.y);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    const sx = (width-left-32)/(Math.max(...xs)-x0), sy = (height-49)/(Math.max(...ys)-y0);
    return (x,y,z) => {
      const p = raw(x,y,z);
      return {x:left+(p.x-x0)*sx, y:15+(p.y-y0)*sy};
    };
  }

  function paint(plot, ctx, data, selected) {
    const w = plot.clientWidth, h = plot.clientHeight;
    if (w < 115 || h < 90) return;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = Math.round(w*ratio), height = Math.round(h*ratio);
    if (plot.width !== width || plot.height !== height) {
      plot.width = width;
      plot.height = height;
    }
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,w,h);
    const css = getComputedStyle(plot);
    const color = (key, fallback) => css.getPropertyValue('--oe-'+key).trim() || fallback;
    const muted = color('muted','#858888'), rule = color('line','#aaa'), accent = color('accent','#bb9353');
    const ink = color('ink','#777'), green = color('green','#549777'), paper = color('paper','#fff');
    const {points, lanes, min, max, first, last} = data;
    const labels = w < 360 ? 2 : 4;
    const digits = max-min < .04 ? 3 : 2;
    ctx.font = '11px ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    const screen = project(w,h,Math.ceil(ctx.measureText(max.toFixed(digits)).width)+10);
    const path = (a,b) => { ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); };
    const disk = (p,r) => { ctx.moveTo(p.x+r,p.y);ctx.arc(p.x,p.y,r,0,Math.PI*2); };
    const floor = (x,z) => screen(x,0,z);
    const origin = floor(-1,-.5);
    ctx.beginPath();
    for (const v of [origin,floor(1,-.5),floor(1,.5),floor(-1,.5)]) ctx.lineTo(v.x,v.y);
    ctx.fillStyle = green;
    ctx.globalAlpha = .06;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = rule;
    ctx.fillStyle = muted;
    ctx.textAlign = 'right';
    ctx.lineWidth = .85;
    ctx.beginPath();
    for (let i=0; i<=labels; i++) {
      const y = i/labels;
      const a = screen(-1,y,-.5), b = screen(-1,y,.5);
      path(a,b);
      path(b,screen(1,y,.5));
      // The visible left edge changes as the camera passes the centre.
      const edge = a.x <= b.x ? a : b;
      ctx.fillText((min+(max-min)*y).toFixed(digits),edge.x-7,edge.y);
    }
    path(origin,screen(-1,1,-.5));
    path(floor(-1,.5),screen(-1,1,.5));
    path(floor(1,.5),screen(1,1,.5));
    path(origin,floor(1,-.5));
    const timeLabel = ms => fullClock.format(ms).split(' ').pop().slice(0, last-first < 300000 ? 8 : 5);
    ctx.textAlign = 'center';
    for (let i=0; i<=4; i++) {
      const x = i/2-1, a = floor(x,-.5);
      path(a,floor(x,.5));
      if (first === last ? i===2 : i===0 || i===4 || (i===2 && w>=390 && last-first>=2000)) {
        ctx.fillText(timeLabel(first+(last-first)*i/4),a.x,a.y+17);
      }
    }
    ctx.stroke();
    const dense = points.length > w*1.5;
    const radius = dense ? 2 : 3.2;
    for (const lane of lanes) {
      const z = lane.z;
      ctx.strokeStyle = lane.color;
      ctx.beginPath();
      path(floor(-1,z),floor(1,z));
      for (const p of lane.points) {
        p.screen = screen(p.x,p.y,z);
        if (!dense && p.price != null) path(p.screen, floor(p.x,z));
      }
      ctx.globalAlpha = .24;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.65;
      ctx.beginPath();
      for (const p of lane.points) if (p.prev) path(p.prev.screen,p.screen);
      ctx.stroke();
      ctx.lineWidth = .85;
      ctx.beginPath();
      for (const p of lane.points) if (p.price != null) disk(p.screen,radius);
      ctx.strokeStyle = paper;
      ctx.fillStyle = lane.color;
      ctx.fill();
      if (!dense) ctx.stroke();
      for (const p of lane.points) {
        if (p.price != null) continue;
        const {x,y} = p.screen;
        const paused = p.row.kind==='suspended', sign = paused ? 1 : -1;
        ctx.fillStyle = paused ? accent : green;
        ctx.beginPath();
        ctx.moveTo(x,y+5*sign);
        ctx.lineTo(x-5,y-4*sign);
        ctx.lineTo(x+5,y-4*sign);
        ctx.closePath();
        ctx.fill();
      }
    }
    const p = points[selected], pos = p.screen;
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = ink;
    ctx.setLineDash([3,3]);
    ctx.beginPath();
    path(pos, floor(p.x,p.lane.z));
    path(floor(p.x,p.lane.z),floor(p.x,-.5));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = p.lane.color;
    ctx.lineWidth = 2.5;
    ctx.beginPath();disk(pos,7);ctx.stroke();
    if (p.price != null) {
      ctx.fillStyle = ink;
      ctx.beginPath();disk(pos,3.8);ctx.fill();
    }
  }

  function element(tag, cls, text) {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  function button(text) {
    const node = element('button','',text);
    node.type = 'button';
    return node;
  }

  function mount(flat, ticks, start, end, changes) {
    const area = flat.parentElement;
    const label = area.querySelector('.history-book');
    if (!label || !ticks.length || !ticks.some(r => {
      const ms = Date.parse(r.ts);
      return r.book && ms >= start && ms <= end && Number.isFinite(+r.odds) && +r.odds > 1;
    })) return;
    const toolbar = element('div','oe-depth-controls');
    const modes = element('div','oe-depth-modes');
    modes.setAttribute('role','group');
    modes.setAttribute('aria-label',t('Προβολή γραφήματος','Chart view'));
    const two = button('2D'), three = button('3D');
    modes.append(two,three);
    label.before(toolbar);
    toolbar.append(label,modes);
    const panel = element('div','oe-depth');
    panel.hidden = true;
    panel.setAttribute('aria-live','off');
    flat.after(panel);
    const meta = element('div','oe-depth-meta');
    const source = element('span','oe-depth-source');
    const value = element('strong','oe-depth-quote');
    const time = element('time','oe-depth-time');
    meta.append(source,time,value);
    const plot = element('canvas','oe-depth-plot');
    const ctx = plot.getContext('2d');
    if (!ctx) { modes.remove();panel.remove();return; }
    plot.tabIndex = 0;
    plot.setAttribute('role','img');
    plot.setAttribute('aria-label',t(
      'Χρόνος, απόδοση και πηγή. Περιστροφή με τα βέλη, επαναφορά με Home.',
      'Time, odds and source. Rotate with arrow keys. Press Home to reset.'));
    const slider = element('input','oe-depth-index');
    slider.type = 'range';
    slider.min = '0';
    slider.setAttribute('aria-label',t('Επιλογή καταγραφής','Select a recording'));
    const footer = element('div','oe-depth-foot');
    const reset = button(t('Επαναφορά','Reset view'));
    footer.append(element('span','',t('Σύρε για περιστροφή · Ώρα Ελλάδας','Drag to rotate · Athens time')),reset);
    panel.append(meta,plot,slider,footer);
    let data, selected, raf = 0, drag = null;
    const active = on => {
      two.setAttribute('aria-pressed',String(!on));
      three.setAttribute('aria-pressed',String(on));
      panel.hidden = !on;
      flat.hidden = on;
      useDepth = on;
      if (!on) drag = null;
    };
    const fail = () => {
      active(false);
      three.disabled = true;
      three.title = t('Η προβολή 3D δεν είναι διαθέσιμη.','3D view unavailable.');
    };
    function requestPaint() {
      if (panel.hidden || raf) return;
      raf = requestAnimationFrame(() => {
        raf=0;
        if (!panel.isConnected || panel.hidden) return;
        try { paint(plot,ctx,data,selected); } catch { fail(); }
      });
    }
    function select(i) {
      const p = data.points[i];
      if (!p || selected===i) return;
      selected = i;
      slider.value = String(i);
      time.dateTime = new Date(p.time).toISOString();
      time.textContent = fullClock.format(p.time).replace(',','');
      source.textContent = p.lane.name;
      source.style.setProperty('--oe-point',p.lane.color);
      value.textContent = p.price != null ? decimal.format(p.price)
        : p.row.kind==='suspended' ? t('Έκλεισε','Suspended') : t('Άνοιξε ξανά','Reopened');
      slider.setAttribute('aria-valuetext',[source.textContent,time.textContent,value.textContent].join(' · '));
      requestPaint();
    }
    function enable() {
      try {
        if (!data) {
          data = prepare(ticks,start,end,changes);
          if (!data) { fail();return; }
          slider.max = String(data.points.length-1);
          slider.hidden = data.points.length===1;
          select(data.points.length-1);
        }
        active(true);
        requestPaint();
      } catch { fail(); }
    }
    function orient(yaw,pitch) {
      camera.yaw = clamp(yaw,-43,43);
      camera.pitch = clamp(pitch,6,36);
      requestPaint();
    }
    function nearest(ev) {
      if (!data || !data.points[0]?.screen) return;
      const rect = plot.getBoundingClientRect();
      const x = ev.clientX-rect.left, y = ev.clientY-rect.top;
      let best = Infinity, ix;
      for (const p of data.points) {
        const d = (p.screen.x-x)**2 + (p.screen.y-y)**2;
        if (d <= best) { best=d; ix=p.index; }
      }
      select(ix);
    }
    slider.oninput = () => select(slider.valueAsNumber);
    plot.onpointerdown = e => {
      if (!e.isPrimary || e.button!==0) return;
      plot.setPointerCapture?.(e.pointerId);
      drag = {id:e.pointerId,x:e.clientX,y:e.clientY,...camera};
    };
    plot.onpointermove = e => {
      if (!drag) { if (e.pointerType==='mouse') nearest(e); return; }
      if (drag.id!==e.pointerId) return;
      const dx=e.clientX-drag.x, dy=e.clientY-drag.y;
      if (Math.abs(dx)+Math.abs(dy)>4) drag.moving=true;
      if (drag.moving) orient(drag.yaw+dx*.32,drag.pitch-dy*.2);
    };
    plot.onpointerup = e => {
      if (drag?.id!==e.pointerId) return;
      if (!drag.moving) nearest(e);
      drag=null;
    };
    plot.onpointercancel = plot.onlostpointercapture = e => { if (drag?.id===e.pointerId) drag=null; };
    plot.onkeydown = e => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const {yaw,pitch} = camera;
      if (e.key==='ArrowLeft') orient(yaw-5,pitch);
      else if (e.key==='ArrowRight') orient(yaw+5,pitch);
      else if (e.key==='ArrowUp') orient(yaw,pitch+4);
      else if (e.key==='ArrowDown') orient(yaw,pitch-4);
      else if (e.key==='Home') orient(19,19);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    two.onclick = () => active(false);
    three.onclick = enable;
    reset.onclick = () => orient(19,19);
    plot.addEventListener('oe-tone',requestPaint);
    const resize = new ResizeObserver(requestPaint);
    resize.observe(plot);
    if (useDepth) enable();
    else active(false);
  }

  if (typeof MutationObserver !== 'undefined') {
    const theme = new MutationObserver(() => {
      document.querySelector('#desk-history .oe-depth-plot')?.dispatchEvent(new Event('oe-tone'));
    });
    theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  }
  return {
    attach(canvas, ticks, start, end, changes=[]) {
      // Optional enhancement. A missing browser capability must never replace
      // the board's normal chart or its accessible history table with an error.
      try { mount(canvas,ticks,start,end,changes); }
      catch { canvas.hidden = false; }
    }
  };
})();

