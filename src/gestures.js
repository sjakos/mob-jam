// Ephemeral annotations are scoped to the currently displayed stage.
const LIFETIME = 4000;
const MAX_POINTS = 120;
const colors = ['#ffb454', '#63d5ff', '#ff79b0', '#b2f58d'];

function point(value) {
  return Array.isArray(value) && value.length === 2 &&
    value.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
}

export function validGesture(message) {
  if (!message || message.kind !== 'gestures' || typeof message.stageId !== 'string' ||
      !message.stageId || message.stageId.length > 160) return false;
  if (message.action === 'reaction') return ['👍', '❤️', '👏', '❓', '💡', '🎉'].includes(message.emoji);
  if (!['stroke', 'arrow'].includes(message.action) || !Array.isArray(message.points) ||
      message.points.length < 2 || message.points.length > MAX_POINTS ||
      !message.points.every(point) || !colors.includes(message.color)) return false;
  return message.action !== 'arrow' || message.points.length === 2;
}

export function mountGestures(container, { sendPresence = () => false, getBounds } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'gesture-overlay';
  canvas.setAttribute('aria-hidden', 'true');
  container.append(canvas);
  const ctx = canvas.getContext('2d');
  let stageId = null, tool = null, drawing = null, frame = 0, destroyed = false;
  let width = 0, height = 0;
  const items = [];
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    width = rect.width; height = rect.height;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    schedule();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  function schedule() {
    if (!frame && !destroyed) frame = requestAnimationFrame(render);
  }
  function bounds() {
    const rect = getBounds ? getBounds() : canvas.getBoundingClientRect();
    return rect && rect.width > 0 && rect.height > 0 ? rect : null;
  }
  function render(now) {
    frame = 0;
    ctx.clearRect(0, 0, width, height);
    for (let i = items.length - 1; i >= 0; i--) if (now - items[i].time >= LIFETIME) items.splice(i, 1);
    const area = bounds(), base = canvas.getBoundingClientRect();
    const paint = (item, opacity) => {
      if (!area) return;
      const left = area.left - base.left, top = area.top - base.top;
      ctx.save();
      ctx.globalAlpha = opacity;
      if (item.action === 'reaction') {
        ctx.font = '40px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(item.emoji, left + area.width / 2, top + area.height * 0.42);
      } else {
        const points = item.points.map(([x, y]) => [left + x * area.width, top + y * area.height]);
        ctx.strokeStyle = item.color; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(...points[0]);
        for (const p of points.slice(1)) ctx.lineTo(...p);
        if (item.action === 'arrow') {
          const [x, y] = points[1], [sx, sy] = points[0];
          const angle = Math.atan2(y - sy, x - sx), size = 13;
          ctx.moveTo(x - size * Math.cos(angle - Math.PI / 6), y - size * Math.sin(angle - Math.PI / 6));
          ctx.lineTo(x, y);
          ctx.lineTo(x - size * Math.cos(angle + Math.PI / 6), y - size * Math.sin(angle + Math.PI / 6));
        }
        ctx.stroke();
      }
      ctx.restore();
    };
    for (const item of items) paint(item, Math.min(1, (LIFETIME - (now - item.time)) / 700));
    if (drawing) paint(drawing, 1);
    if (items.length) schedule();
  }
  function coordinates(e) {
    const r = bounds();
    if (!r || e.clientX < r.left || e.clientX > r.left + r.width ||
        e.clientY < r.top || e.clientY > r.top + r.height) return null;
    const clamp = n => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  }
  function add(message) {
    if (!validGesture(message) || message.stageId !== stageId) return false;
    if (items.length >= 40) items.shift();
    items.push({ ...message, time: performance.now() }); schedule(); return true;
  }
  function publish(message) {
    const full = { kind: 'gestures', stageId, ...message };
    if (!add(full)) return false;
    sendPresence(full); return true;
  }
  function down(e) {
    if (!tool || !stageId || drawing || e.button !== 0 || e.target.closest('button, input, select, textarea, a')) return;
    const p = coordinates(e); if (!p) return;
    e.preventDefault(); e.stopPropagation();
    container.setPointerCapture(e.pointerId);
    drawing = { action: tool === 'arrow' ? 'arrow' : 'stroke', points: [p, p], color: colors[0], pointerId: e.pointerId };
    schedule();
  }
  function move(e) {
    if (!drawing || e.pointerId !== drawing.pointerId) return;
    e.stopPropagation();
    const p = coordinates(e); if (!p) return;
    if (drawing.action === 'arrow') drawing.points[1] = p;
    else if (drawing.points.length < MAX_POINTS) drawing.points.push(p);
    else drawing.points[drawing.points.length - 1] = p;
    schedule();
  }
  function up(e) {
    if (!drawing || e.pointerId !== drawing.pointerId) return;
    move(e);
    const { action, points, color } = drawing;
    drawing = null;
    publish({ action, points, color }); schedule();
  }
  function cancel() { drawing = null; schedule(); }
  container.addEventListener('pointerdown', down, true);
  container.addEventListener('pointermove', move, true);
  container.addEventListener('pointerup', up, true);
  container.addEventListener('pointercancel', cancel, true);
  container.addEventListener('lostpointercapture', cancel, true);
  resize();
  return {
    setStage(id) {
      if (stageId === id) return;
      stageId = typeof id === 'string' ? id : null;
      items.length = 0; cancel();
    },
    receive: add,
    setTool(value) {
      tool = ['draw', 'arrow'].includes(value) ? value : null;
      container.classList.toggle('gesture-input', !!tool); cancel();
    },
    react(emoji) { return publish({ action: 'reaction', emoji }); },
    destroy() {
      destroyed = true; observer.disconnect(); cancelAnimationFrame(frame);
      container.removeEventListener('pointerdown', down, true);
      container.removeEventListener('pointermove', move, true);
      container.removeEventListener('pointerup', up, true);
      container.removeEventListener('pointercancel', cancel, true);
      container.removeEventListener('lostpointercapture', cancel, true);
      container.classList.remove('gesture-input');
      canvas.remove(); items.length = 0;
    }
  };
}
