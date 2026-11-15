// Иконки приложения (экран «Домой», манифест): node scripts/make-icons.mjs
// Рисуем эмодзи 📒 на акцентном фоне в браузере и снимаем скриншоты нужных размеров.
import { chromium } from '@playwright/test';

const SIZES = { 'icon-512.png': 512, 'icon-192.png': 192, 'apple-touch-icon.png': 180 };
const browser = await chromium.launch();
for (const [file, size] of Object.entries(SIZES)) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  // Квадрат без скруглений: iOS и Android сами скругляют иконку своей маской
  await page.setContent(`<body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;
    background:linear-gradient(160deg,#5a7cf0,#3b63e0)">
    <span style="font-size:${Math.round(size * 0.58)}px;line-height:1">📒</span></body>`);
  await page.screenshot({ path: `public/icons/${file}` });
}
await browser.close();
console.log('Готово: public/icons/');
