import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convertCost, convertQuantity, costLosesPrecision, unitFactor } from '../src/lib/unitCorrection';
import { correctRecipe } from '../server/src/lib/unit-correction';

test('factores automáticos solo dentro de la misma magnitud', () => {
  assert.equal(unitFactor('kg', 'g'), 1000); assert.equal(unitFactor('ml', 'L'), 0.001);
  for (const [a, b] of [['kg', 'L'], ['bot', 'ml'], ['un', 'Porción']]) assert.equal(unitFactor(a, b), undefined);
});
test('convertir y conservar números', () => {
  assert.equal(convertQuantity(0.2, 'convert', 1000), 200); assert.equal(convertQuantity(200, 'label', 1000), 200);
  assert.equal(convertCost(28, 'convert', 1000), 0.028); assert.equal(convertCost(28, 'label', 1000), 28);
  assert.equal(convertQuantity(5, 'convert', 0.001), 0.005);
  assert.equal(costLosesPrecision(0.04, 1000), true); assert.equal(costLosesPrecision(28, 1000), false);
});
test('la ficha conserva el costo de los demás insumos', () => {
  const recipe = { salePrice: 20, totalCost: 12.6, ingredients: [{ id: 'a', quantity: 0.2, subtotalCost: 5.6 }] };
  assert.deepEqual(correctRecipe(recipe, { a: 200 }, 0.028), { ingredients: [{ id: 'a', quantity: 200, subtotalCost: 5.6 }], totalCost: 12.6, foodCostPct: 63 });
  assert.equal(correctRecipe(recipe, { a: 100 }, 0.028).totalCost, 9.8);
});
