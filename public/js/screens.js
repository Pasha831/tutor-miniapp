// Экраны приложения: показ одного из них с плавным переходом.

import { $ } from './core.js';

// Все экраны и их «глубина»: по ней выбираем направление перехода.
// Глубже — новый экран въезжает справа, мельче — слева (как в iOS).
const SCREEN_DEPTH = {
  'screen-login': 0,
  'screen-list': 1, 'screen-schedule': 1, 'screen-student': 2, 'screen-task': 3, 'screen-categories': 2, // репетитор
  'screen-me': 1, 'screen-my-grades': 2, 'screen-my-tasks': 2, 'screen-my-task': 3, // ученик
};
const SCREENS = Object.keys(SCREEN_DEPTH);
const TUTOR_SCREENS = new Set(['screen-list', 'screen-schedule', 'screen-student', 'screen-task', 'screen-categories']);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let skipNextAnimation = false; // свайп назад в Safari уже анимирован системой

// Следующий show() — без анимации (вызывается из обработчика «назад», см. app.js)
export function skipNextTransition() { skipNextAnimation = true; }

// show('screen-me') показывает один экран и прячет остальные, с плавным переходом.
export function show(id) {
  const current = SCREENS.find((s) => !$(s).hidden);
  if (current === id) return; // перерисовка того же экрана — без перехода
  for (const s of SCREENS) $(s).hidden = s !== id;
  $('tutor-nav').hidden = !TUTOR_SCREENS.has(id);
  $('journal-add').hidden = id !== 'screen-list';
  document.body.classList.toggle('has-tutor-nav', TUTOR_SCREENS.has(id));
  const activeTab = id === 'screen-schedule' ? 'nav-schedule' : 'nav-journal';
  for (const tab of $('tutor-nav').querySelectorAll('button')) {
    if (tab.id === activeTab) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
  for (const dialogId of ['schedule-dialog', 'journal-add-sheet']) {
    if ($(dialogId).open) $(dialogId).close();
  }
  const el = $(id);
  el.classList.remove('enter-forward', 'enter-back', 'enter-fade');
  const skip = skipNextAnimation || reducedMotion.matches || !current;
  skipNextAnimation = false;
  if (skip) return; // первый показ или «меньше движения»

  // Вход/выход — просто проявление; внутри приложения — сдвиг по направлению
  let kind = 'fade';
  if (current !== 'screen-login' && id !== 'screen-login') {
    kind = SCREEN_DEPTH[id] > SCREEN_DEPTH[current] ? 'forward' : SCREEN_DEPTH[id] < SCREEN_DEPTH[current] ? 'back' : 'fade';
  }
  void el.offsetWidth; // перезапуск CSS-анимации, если класс уже был
  el.classList.add(`enter-${kind}`);
}
