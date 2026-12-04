import { $ } from './core.js';

const INTENT_DISTANCE = 10;
const REFRESH_DISTANCE = 76;
const MIN_INDICATOR_TIME = 300;

export function enablePullToRefresh(screens) {
  const indicator = $('pull-refresh');
  const status = $('pull-refresh-status');
  let gesture;
  let refreshing = false;

  function moveIndicator(distance) {
    const progress = Math.min(1, Math.max(0, distance) / REFRESH_DISTANCE);
    const offset = Math.min(46, Math.max(0, distance) * .55) - 8;
    indicator.style.setProperty('--pull-offset', `${offset}px`);
    indicator.style.setProperty('--pull-opacity', Math.min(1, progress * 2));
    indicator.style.setProperty('--pull-turn', `${progress * 180}deg`);
    indicator.dataset.phase = progress === 1 ? 'ready' : 'pulling';
  }

  function cancelGesture() {
    gesture = undefined;
    if (!refreshing) delete indicator.dataset.phase;
  }

  document.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return cancelGesture();
    if (refreshing || window.scrollY > 1 || event.target.closest?.('dialog[open], input, textarea, select, [contenteditable]')) return;
    const active = screens.find(([screen]) => !screen.hidden);
    if (!active) return;
    const touch = event.touches[0];
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, screen: active[0], refresh: active[1], distance: 0 };
  }, { passive: true });

  document.addEventListener('touchmove', (event) => {
    if (!gesture) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== gesture.id || gesture.screen.hidden) return cancelGesture();
    const dx = Math.abs(touch.clientX - gesture.x);
    const dy = touch.clientY - gesture.y;
    if (!gesture.pulling) {
      if (Math.max(dx, Math.abs(dy)) < INTENT_DISTANCE) return;
      if (dy <= dx || window.scrollY > 1 || !event.cancelable) return cancelGesture();
      gesture.pulling = true;
    }
    if (event.cancelable) event.preventDefault();
    gesture.distance = dy;
    moveIndicator(dy);
  }, { passive: false });

  document.addEventListener('touchend', async (event) => {
    if (!gesture || !Array.from(event.changedTouches).some((touch) => touch.identifier === gesture.id)) return;
    const { screen, refresh, distance } = gesture;
    if (screen.hidden || distance < REFRESH_DISTANCE) return cancelGesture();
    gesture = undefined;
    refreshing = true;
    indicator.dataset.phase = 'refreshing';
    status.textContent = 'Обновляем…';
    try {
      await Promise.all([refresh(), new Promise((resolve) => setTimeout(resolve, MIN_INDICATOR_TIME))]);
    } finally {
      refreshing = false;
      delete indicator.dataset.phase;
      status.textContent = '';
    }
  }, { passive: true });

  document.addEventListener('touchcancel', cancelGesture, { passive: true });
}
