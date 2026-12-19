import { buildEconomicPatch } from '../matriculaHelpers';

const base = {
  economic: { monto_matricula: 0, dia_vencimiento: 5 },
  colegiaturaAnual: 1075320,
  cantidadCuotas: 10,
  montoCuota: 107532,
  paymentMethod: { cheques: false, transferencia: false, efectivo: false, tarjeta: false, pagare: true },
  descuentoPlanilla: false,
  descuentoInfo: { porcentaje_descuento: 0, monto_total_descuento: 0 },
};

describe('buildEconomicPatch', () => {
  it('familia mixta: conserva la forma de pago del hermano que paga', () => {
    const patch = buildEconomicPatch({ ...base, prioritario: true, allPrioritario: false });
    expect(patch.forma_pago_pagare).toBe(true);
    expect(patch.prioritario).toBe(true);
  });

  it('todos prioritarios: borra las formas de pago', () => {
    const patch = buildEconomicPatch({ ...base, descuentoPlanilla: true, prioritario: true, allPrioritario: true });
    expect(patch.forma_pago_pagare).toBe(false);
    expect(patch.forma_pago_descuento_planilla).toBe(false);
  });

  it('sin prioritarios: conserva la forma de pago', () => {
    const patch = buildEconomicPatch({ ...base, prioritario: false });
    expect(patch.forma_pago_pagare).toBe(true);
    expect(patch.prioritario).toBe(false);
  });
});
