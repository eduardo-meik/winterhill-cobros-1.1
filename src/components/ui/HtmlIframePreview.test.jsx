import React from 'react';
import { render, screen } from '@testing-library/react';
import { HtmlIframePreview } from './HtmlIframePreview';

test('isolates preview HTML and updates it when the document changes', () => {
  const { rerender } = render(<HtmlIframePreview title="Vista previa" html="<p>Primero</p>" />);
  const frame = screen.getByTitle('Vista previa');
  expect(frame.getAttribute('sandbox')).toBe('');
  expect(frame.getAttribute('srcdoc')).toBe('<p>Primero</p>');

  rerender(<HtmlIframePreview title="Vista previa" html="<p>Segundo</p>" />);
  expect(frame.getAttribute('srcdoc')).toBe('<p>Segundo</p>');
});
