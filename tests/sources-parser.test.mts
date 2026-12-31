import assert from 'node:assert/strict';
import test from 'node:test';
import { enrichEuPerson, parseEuList, parseMjspList } from '../src/lib/sources-parser.ts';

const euRow = (fields: Record<string, string>) =>
  `<div class="layout views-row wide">${Object.entries(fields).map(([key, value]) =>
    `<div class="views-field-${key}"><div><span class="field-content">${value}</span></div></div>`
  ).join('')}</div>`;

test('EU list: nested Drupal fields, entities, whitespace, relative URLs, filtering', () => {
  const html = euRow({
    nid: '123',
    title: ' TEST &amp; <b>Example</b> ',
    'view-node': '/test/123',
    'field-picture': '/images/test.jpg',
    'field-enfast-country': ' Test country ',
    'field-status': 'Wanted',
  }) + euRow({ nid: '124', title: 'Arrested', 'view-node': '/test/124' })
    + euRow({ nid: '125', title: 'Incomplete' })
    + euRow({ nid: '126', title: 'TEST No Picture', 'view-node': '/test/126' })
    + '<div class="views-row-not-matching">Ignored</div>';
  const rows = parseEuList(html);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    id: 'eu-most-wanted-123',
    rawId: '123',
    source: 'eu-most-wanted',
    name: 'TEST & Example',
    images: ['https://eumostwanted.eu/images/test.jpg'],
    thumbnailUrl: 'https://eumostwanted.eu/images/test.jpg',
    details: undefined,
    nationality: ['Test country'],
    possibleCountries: ['Test country'],
    originalData: {
      rawId: '123', name: 'TEST & Example', path: '/test/123',
      image: '/images/test.jpg', country: 'Test country', status: 'Wanted',
    },
    detailsUrl: '/person/eu-most-wanted/123',
    sourceUrl: 'https://eumostwanted.eu/test/123',
    classification: 'WANTED_CRIMINAL',
    caseTypeDescription: 'Wanted',
    status: 'Wanted',
  });
  assert.equal(rows[1].thumbnailUrl, 'https://placehold.co/300x400.png?text=TEST%20No%20Picture');
});

test('EU detail: first nested matching field and OG meta, preserves existing fields', () => {
  const [person] = parseEuList(euRow({
    nid: '123', title: 'TEST', 'view-node': '/test/123',
    'field-picture': '/test/original.png', 'field-enfast-country': 'Original',
  }));
  const html = '<meta property="og:image" content="https://eumostwanted.eu/image.png">' +
    '<meta property="og:image" content="https://eumostwanted.eu/ignored.png">' +
    '<div class="field--name-field-nationality"><span class="field__item">Test &amp; detail</span><span class="field__item">Ignored</span></div>' +
    '<div class="field--name-field-crime"><p class="field__item">Test details</p></div>' +
    '<div class="field--name-field-gender"><span class="field__item">Test gender</span></div>' +
    '<div class="field--name-field-date-of-birth"><span class="field__item">01/01/2000</span></div>' +
    '<div class="field--name-field-approximate-height"><span class="field__item">Test height</span></div>' +
    '<div class="field--name-field-eye-colour"><span class="field__item">Test color</span></div>';
  const result = enrichEuPerson(person, html);
  assert.equal(result.thumbnailUrl, 'https://eumostwanted.eu/image.png');
  assert.deepEqual(result.nationality, ['Test & detail']);
  assert.deepEqual(result.charges, ['Test details']);
  assert.equal(result.sex, 'Test gender');
  assert.equal(result.dateOfBirth, '01/01/2000');
  assert.equal(result.height, 'Test height');
  assert.equal(result.eyeColor, 'Test color');
  assert.equal(result.rawId, person.rawId);
  assert.equal(enrichEuPerson(person, '').thumbnailUrl, person.thumbnailUrl);
  assert.deepEqual(enrichEuPerson(person, '').nationality, person.nationality);
});

test('MJSP list: attribute selectors, nearest image ancestor, fallback, filter unrelated links', () => {
  const html =
    '<div class="imagem"><img src="/test/first.png"><div><a href="/lista-de-procurados/example/view">TEST &amp; Example 31/12/2026</a></div><img src="/test/ignored.png"></div>' +
    '<div class="fallback"><img src="/test/second.png"><a href="https://www.gov.br/lista-de-procurados/other/view"><span>TEST Second</span></a></div>' +
    '<div class="imagem"><img src="/test/fallback.png"><div><a href="/lista-de-procurados/empty/view"></a></div></div>' +
    '<a href="/lista-de-procurados/no-view">Ignored</a>' +
    '<a href="/lista-de-procurados/not/view?foo=1">Ignored</a>';
  const rows = parseMjspList(html);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].rawId, 'example');
  assert.equal(rows[0].name, 'TEST & Example 31/12/2026');
  assert.equal(rows[0].thumbnailUrl, 'https://www.gov.br/test/first.png');
  assert.equal(rows[0].details, 'Projeto Captura - publicado em 31/12/2026');
  assert.equal(rows[1].rawId, 'other');
  assert.equal(rows[1].thumbnailUrl, 'https://www.gov.br/test/second.png');
  assert.deepEqual(rows[1].nationality, ['Brasil']);
});

test('deeply nested HTML is traversed iteratively; no recursive CSS selector evaluation', () => {
  const row = euRow({ nid: '123', title: 'TEST', 'view-node': '/test' });
  const html = '<div>'.repeat(4000) + row + '</div>'.repeat(4000);
  assert.equal(parseEuList(html)[0].rawId, '123');
  assert.deepEqual(parseMjspList(''), []);
});
