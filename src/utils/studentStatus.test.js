import { isRepitente, normalizeRepiteValue } from './studentStatus';

describe('repitencia', () => {
  it('detecta los valores heterogéneos guardados como "sí"', () => {
    ['SI', 'Sí', 'si', ' sí ', 'true', '1', true].forEach(value => {
      expect(isRepitente(value)).toBe(true);
    });
  });

  it('trata el resto como no repitente o sin dato', () => {
    ['NO', 'false', false].forEach(value => {
      expect(normalizeRepiteValue(value)).toBe('NO');
      expect(isRepitente(value)).toBe(false);
    });
    [null, undefined, '', '   '].forEach(value => {
      expect(normalizeRepiteValue(value)).toBe('');
      expect(isRepitente(value)).toBe(false);
    });
  });
});
