// Тесты пула цитат: запуск — npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUOTES, randomQuote } from '../quotes.js';

test('в пуле достаточно цитат, у каждой есть текст, без повторов', () => {
  assert.ok(QUOTES.length >= 10);
  for (const q of QUOTES) assert.ok(q.text.trim().length > 0);
  assert.equal(new Set(QUOTES.map((q) => q.text)).size, QUOTES.length);
});

test('randomQuote возвращает номер цитаты и никогда не повторяет прошлую', () => {
  for (let i = 0; i < 200; i++) {
    const q = randomQuote(3);
    assert.notEqual(q.id, 3);
    assert.equal(q.text, QUOTES[q.id].text);
  }
});

test('без exclude может выпасть любая, включая первую и последнюю', () => {
  assert.equal(randomQuote(undefined, () => 0).id, 0);
  assert.equal(randomQuote(undefined, () => 0.9999).id, QUOTES.length - 1);
});
