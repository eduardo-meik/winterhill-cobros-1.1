import React from 'react';

export function HtmlIframePreview({ html, title, height = 600 }) {
  return (
    <iframe
      title={title}
      style={{ width: '100%', height, border: 0, background: 'white' }}
      sandbox=""
      srcDoc={html || ''}
    />
  );
}
