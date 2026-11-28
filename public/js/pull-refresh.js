import { $ } from './core.js';

const INTENT_DISTANCE = 10;
const REFRESH_DISTANCE = 76;

export function enablePullToRefresh(screens) {
  const indicator = $('pull-refresh');
  let gesture;
  let refreshing = false;

  function showIndicator(text) {
    if (indicator.textContent !== text) indicator.textContent = text;
    indicator.hidden = false;
  }

  function cancelGesture() {
    gesture = undefined;
    if (!refreshing) indicator.hidden = true;
  }

  document.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return cancelGesture();
    if (refreshing || window.scrollY > 1 || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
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
    showIndicator(dy >= REFRESH_DISTANCE ? 'Отпустите, чтобы обновить' : 'Потяните, чтобы обновить');
  }, { passive: false });

  document.addEventListener('touchend', async (event) => {
    if (!gesture || !Array.from(event.changedTouches).some((touch) => touch.identifier === gesture.id)) return;
    const { screen, refresh, distance } = gesture;
    cancelGesture();
    if (screen.hidden || distance < REFRESH_DISTANCE) return;
    refreshing = true;
    showIndicator('Обновляем…');
    try {
      await refresh();
    } finally {
      refreshing = false;
      indicator.hidden = true;
    }
  }, { passive: true });

  document.addEventListener('touchcancel', cancelGesture, { passive: true });
}
