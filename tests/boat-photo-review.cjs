const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createPhotoReviewBaseline, measurePhotoReview} = require('../lib/boat-photo-review.ts');
const first = {name:'Café',quantity:3,unit:'kg',unitCost:2,lineTotal:6,receiptCategory:'comida'};
const second = {...first,name:'Té'};
const version = 'a'.repeat(40);
const scan = rows => createPhotoReviewBaseline('fixture-only','boat','nomade',version,rows);
const measure = (proof, rows) => measurePhotoReview('fixture-only','boat','nomade',proof,rows);

test('confirmación compara filas como multiconjunto y conserva el resultado de un reintento', () => {
  const proof=scan([first,first,second]);
  const final=[second,{...first,name:'  CAFE\u0301 '}, {...first,quantity:4}, {...first,unit:'lb'}];
  const observed={schema:1,version,corrected:2,confirmed:4};
  assert.deepEqual(measure(proof,final),observed);
  assert.deepEqual(measure(proof,final),observed);
  assert.equal(measure(scan([first,first]),[first,first,first]).corrected,1);
  assert.equal(measure(scan([first,second]),[second]).corrected,0);
  assert.equal(measure(scan([first]),[]),null);
  assert.equal(measure(scan([]),[first]).corrected,1);
  assert.doesNotMatch(JSON.stringify(proof), /café|comida|nomade/i);
});
test('rechaza firmas, barcos y destinos distintos sin impedir la operación de negocio', () => {
  const proof=scan([first]);
  assert.equal(measure({...proof,version:'b'.repeat(40)},[first]),null);
  assert.equal(measure({...proof,rows:[]},[first]),null);
  assert.equal(measurePhotoReview('fixture-only','otro','nomade',proof,[first]),null);
  assert.equal(measurePhotoReview('fixture-only','boat','logistica',proof,[first]),null);
  assert.equal(measure(null,[first]),null);
  assert.equal(createPhotoReviewBaseline('fixture-only','boat','nomade',undefined,[first]),undefined);
});
test('el flujo congela el comprobante y almacena solo los contadores dentro de la confirmación', () => {
  const route=fs.readFileSync('app/api/boat-intake/[operation]/route.ts','utf8');
  const ui=fs.readFileSync('public/a-bordo/intake.js','utf8');
  assert.match(route,/delete payload\.reviewBaseline/);
  assert.match(route,/if\(payload\.source\.photos\.length && payload\.data\.receipt\)/);
  assert.match(route,/payload\.data\.receipt\.reviewMetric=measured/);
  assert.match(ui,/operation==='ticket_confirm'&&doc\.reviewBaseline/);
  assert.match(ui,/const pending=doc\.pending\|\|/);
});
