/**
 * Helper functions for Matricula logic
 */

// plan.payment_method (payment_plan.payment_method) -> forma_pago_* flag in enrollment.meta
/** @type {Record<string, string>} */
export const PLAN_PAYMENT_METHOD_FLAG = {
  PAGARE: 'pagare',
  TRANSFERENCIA: 'transferencia',
  CHEQUE: 'cheques',
  TARJETA: 'tarjeta',
  EFECTIVO: 'efectivo',
};

/**
 * Builds the economic data patch object for enrollment updates.
 * Payment method flags are cleared only when every student is prioritario;
 * in a mixed family the sibling who pays keeps the chosen payment method.
 *
 * @param {Object} params
 * @param {Object} params.economic - Raw economic form data
 * @param {number} params.colegiaturaAnual - Calculated annual fee
 * @param {number} params.cantidadCuotas - Number of installments
 * @param {number} params.montoCuota - Amount per installment
 * @param {Object} params.paymentMethod - Payment method flags (cheques, pagare, etc.)
 * @param {boolean} params.descuentoPlanilla - Payroll deduction flag
 * @param {boolean} params.prioritario - True when at least one student is prioritario
 * @param {boolean} [params.allPrioritario] - True when every student is prioritario (defaults to `prioritario`)
 * @param {Object} params.descuentoInfo - Discount information
 * @returns {Object} The sanitized patch object ready for the API
 */
export function buildEconomicPatch({
  economic,
  colegiaturaAnual,
  cantidadCuotas,
  montoCuota,
  paymentMethod,
  descuentoPlanilla,
  prioritario,
  allPrioritario = prioritario,
  descuentoInfo
}) {
  // Only a fully exempt family has no payment method to record.
  const exentoTotal = !!allPrioritario;
  const isPrioritario = !!prioritario;

  return {
    // Economic data
    monto_matricula: Number(economic.monto_matricula) || 0,
    colegiatura_anual: colegiaturaAnual,
    cantidad_cuotas: cantidadCuotas,
    monto_cuota: montoCuota,
    dia_vencimiento: Number(economic.dia_vencimiento) || 0,

    // Payment methods - cleared only if every student is prioritario
    forma_pago_cheques: exentoTotal ? false : (paymentMethod.cheques || false),
    forma_pago_transferencia: exentoTotal ? false : (paymentMethod.transferencia || false),
    forma_pago_efectivo: exentoTotal ? false : (paymentMethod.efectivo || false),
    forma_pago_tarjeta: exentoTotal ? false : (paymentMethod.tarjeta || false),
    forma_pago_pagare: exentoTotal ? false : (paymentMethod.pagare || false),
    forma_pago_descuento_planilla: exentoTotal ? false : (descuentoPlanilla || false),

    prioritario: isPrioritario,
    porcentaje_descuento: descuentoInfo.porcentaje_descuento || 0,
    monto_total_descuento: descuentoInfo.monto_total_descuento || 0
  };
}
