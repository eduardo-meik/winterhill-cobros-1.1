import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ChequesDataModal } from '../ChequesDataModal';

describe('ChequesDataModal', () => {
  it('autocompleta monto y series correlativas a partir de la primera', () => {
    render(
      <ChequesDataModal
        isOpen
        onClose={() => {}}
        onSave={() => {}}
        cantidadCuotas={3}
        montoCuota={150000}
        diaVencimiento={5}
        year={2026}
      />
    );

    const series = screen.getAllByPlaceholderText('Ej: 123456789');
    fireEvent.change(series[0], { target: { value: '000123' } });

    fireEvent.click(screen.getByText('↻ Autocompletar'));

    expect(series.map(input => input.value)).toEqual(['000123', '000124', '000125']);
    expect(screen.getAllByRole('spinbutton').map(input => input.value)).toEqual(['150000', '150000', '150000']);
  });
});
