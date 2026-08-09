import { test, expect } from '@playwright/test';
import { isConfidentLatinLanguage } from '../../shinkansen/lib/language-confidence.js';

test('English is skipped only when English has strong evidence', () => {
  expect(isConfidentLatinLanguage('This is the article that we have written for you.', 'en')).toBe(true);
  expect(isConfidentLatinLanguage('Cet article est écrit pour vous dans une langue naturelle.', 'en')).toBe(false);
  expect(isConfidentLatinLanguage('Este artículo es para usted y no está en inglés.', 'en')).toBe(false);
});

test('French and Spanish are recognized without conflating them', () => {
  expect(isConfidentLatinLanguage('Cet article est écrit pour vous dans une langue naturelle.', 'fr')).toBe(true);
  expect(isConfidentLatinLanguage('Este artículo es para usted y no está en inglés.', 'es')).toBe(true);
  expect(isConfidentLatinLanguage('A short ambiguous label', 'en')).toBe(false);
});
