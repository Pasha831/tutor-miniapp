// Фото к заданиям: сжатие в браузере, загрузка, показ сеткой и на весь экран.

import { $, h, tg, inTelegram } from './core.js';

// Фото сжимаем в браузере: снимок с iPhone весит 3–5 МБ, а для задания хватает
// 1600 px по большей стороне (~300 КБ). Заодно HEIC превращается в JPEG.
export async function compressImage(file, max = 1600) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Не удалось открыть фото'));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Не удалось обработать фото'))), 'image/jpeg', 0.82,
    ));
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Загрузка одного фото: тело запроса — сама картинка
export async function uploadPhoto(path, blob) {
  const headers = { 'Content-Type': 'image/jpeg' };
  if (inTelegram) headers.Authorization = `tma ${tg.initData}`;
  const res = await fetch(`/api${path}`, { method: 'POST', headers, body: blob });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

// Картинка с сервера. В браузере хватает src (cookie уходит сама),
// в Telegram нужен заголовок Authorization — тогда качаем через fetch.
function setPhotoSrc(img, id) {
  if (!inTelegram) { img.src = `/api/photos/${id}`; return; }
  fetch(`/api/photos/${id}`, { headers: { Authorization: `tma ${tg.initData}` } })
    .then((r) => r.blob()).then((b) => { img.src = URL.createObjectURL(b); });
}

function openLightbox(src) {
  $('lightbox-img').src = src;
  $('lightbox').hidden = false;
}
$('lightbox').onclick = () => { $('lightbox').hidden = true; $('lightbox-img').removeAttribute('src'); };

// Сетка превью. items: [{ id?, src?, onDelete? }] — фото с сервера (id) или ещё не
// загруженное (src = objectURL). onDelete — показать ✕.
export function renderPhotos(container, items) {
  container.hidden = items.length === 0;
  container.replaceChildren(...items.map((item) => {
    const img = h('img', { alt: 'Фото', loading: 'lazy' });
    if (item.src) img.src = item.src; else setPhotoSrc(img, item.id);
    const cell = h('div', { className: 'photo', onclick: () => openLightbox(img.src) }, img);
    if (item.onDelete) {
      cell.append(h('button', {
        type: 'button', className: 'photo-del', textContent: '✕', ariaLabel: 'Удалить фото',
        onclick: (e) => { e.stopPropagation(); item.onDelete(); },
      }));
    }
    return cell;
  }));
}
