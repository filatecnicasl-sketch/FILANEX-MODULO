import test from "node:test";
import assert from "node:assert/strict";
import { calcularCostesCarpinteria } from "../src/services/costesCarpinteria.js";

test("calcula costes y resultado sin IVA cuando el registro está completo", () => {
  const trabajo = {
    materiales: [{ cantidadPrevista: 4, costeUnitarioPrevisto: 50, cantidadReal: 4, costeUnitarioReal: 55 }],
    costes: [{ cantidadPrevista: 5, costeUnitarioPrevisto: 20, cantidadReal: 6, costeUnitarioReal: 20 }],
    costesRealesCompletos: true,
  };
  const resultado = calcularCostesCarpinteria(trabajo, { baseImponible: 1000 });
  assert.equal(resultado.previsto.totalConocido, 300);
  assert.equal(resultado.real.totalConocido, 340);
  assert.equal(resultado.resultadoSinIva, 660);
});

test("no presenta resultado si faltan costes o no se han confirmado", () => {
  const trabajo = { materiales: [{ cantidadReal: 2, costeUnitarioReal: null }], costesRealesCompletos: true };
  const resultado = calcularCostesCarpinteria(trabajo, { baseImponible: 100 });
  assert.equal(resultado.real.lineasPendientes, 1);
  assert.equal(resultado.real.completo, false);
  assert.equal(resultado.resultadoSinIva, null);
  assert.equal(calcularCostesCarpinteria({}, { baseImponible: 100 }).resultadoSinIva, null);
});

test("suma solo las facturas de compra expresamente contabilizadas", () => {
  const trabajo = { costesRealesCompletos: true };
  const resultado = calcularCostesCarpinteria(trabajo, { baseImponible: 1000 }, [{ baseImponible: 125.25 }]);
  assert.equal(resultado.real.comprasVinculadas, 125.25);
  assert.equal(resultado.real.totalConocido, 125.25);
  assert.equal(resultado.resultadoSinIva, 874.75);
  assert.equal(calcularCostesCarpinteria(trabajo, { baseImponible: 1000 }, []).resultadoSinIva, 1000);
});

test("no suma costes introducidos y compras cuando pueden estar duplicados", () => {
  const trabajo = { materiales: [{ cantidadReal: 2, costeUnitarioReal: 50 }], costesRealesCompletos: true };
  const resultado = calcularCostesCarpinteria(trabajo, { baseImponible: 1000 }, [{ baseImponible: 100 }]);
  assert.equal(resultado.real.costesIntroducidos, 100);
  assert.equal(resultado.real.comprasVinculadas, 100);
  assert.equal(resultado.real.posibleDuplicidad, true);
  assert.equal(resultado.real.totalConocido, null);
  assert.equal(resultado.real.completo, false);
  assert.equal(resultado.resultadoSinIva, null);
});

test("distingue ceros explícitos de datos ausentes", () => {
  const trabajo = { materiales: [{ cantidadReal: 0, costeUnitarioReal: null }], costesRealesCompletos: true };
  const resultado = calcularCostesCarpinteria(trabajo, { baseImponible: 0 });
  assert.equal(resultado.real.lineasPendientes, 0);
  assert.equal(resultado.resultadoSinIva, 0);
  assert.equal(calcularCostesCarpinteria(trabajo).resultadoSinIva, null);
});
