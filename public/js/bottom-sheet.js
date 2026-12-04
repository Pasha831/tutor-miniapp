function isBackdrop(dialog, event) {
  if (event.target !== dialog) return false;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
}

export function bindBottomSheet(dialog) {
  async function dismiss() {
    if (!dialog.open || 'closing' in dialog.dataset || 'saving' in dialog.dataset) return;
    const { transform, opacity } = getComputedStyle(dialog);
    dialog.style.setProperty('--lesson-dialog-exit-from', transform);
    dialog.style.setProperty('--lesson-dialog-exit-opacity', opacity);
    dialog.style.setProperty('--lesson-backdrop-exit-opacity', getComputedStyle(dialog, '::backdrop').opacity);
    dialog.dataset.closing = '';
    const exit = dialog.getAnimations().find((animation) => animation.animationName === 'lesson-dialog-exit');
    await exit?.finished.catch(() => {});
    if ('closing' in dialog.dataset) {
      if (dialog.open) dialog.close();
      delete dialog.dataset.closing;
    }
  }

  let backdropPressed = false;
  dialog.addEventListener('pointerdown', (event) => {
    backdropPressed = event.isPrimary && event.button === 0 && isBackdrop(dialog, event);
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener('click', (event) => {
    if (backdropPressed && isBackdrop(dialog, event)) dismiss();
    backdropPressed = false;
  });
  return dismiss;
}
