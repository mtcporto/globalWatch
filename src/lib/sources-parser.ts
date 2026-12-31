import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { PersonClassification, WantedPerson, WantedSource } from './types';

export const EU_BASE_URL = 'https://eumostwanted.eu';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type Predicate = (element: Element) => boolean;

function children(node: Node): Node[] {
  return 'childNodes' in node ? node.childNodes : [];
}

function isElement(node: Node): node is Element {
  return 'tagName' in node;
}

function attr(element: Element | undefined, name: string): string | undefined {
  return element?.attrs.find(attribute => attribute.name === name)?.value;
}

function hasClass(element: Element, name: string): boolean {
  return (attr(element, 'class') || '').split(/[\t\n\f\r ]+/).includes(name);
}

// Iterative tree traversal limits call-stack use on deeply nested remote HTML.
// No general CSS selectors or untrusted selector strings are evaluated.
function* descendants(root: Node): Generator<Node> {
  const stack = children(root).slice().reverse();
  for (let node = stack.pop(); node; node = stack.pop()) {
    yield node;
    const nested = children(node);
    for (let i = nested.length - 1; i >= 0; i--) stack.push(nested[i]);
  }
}

function* matching(root: Node, predicate: Predicate): Generator<Element> {
  for (const node of descendants(root)) {
    if (isElement(node) && predicate(node)) yield node;
  }
}

function first(root: Node | undefined, predicate: Predicate): Element | undefined {
  if (!root) return undefined;
  return matching(root, predicate).next().value;
}

function textContent(root: Node | undefined): string {
  if (!root) return '';
  const chunks: string[] = [];
  for (const node of descendants(root)) {
    if (node.nodeName === '#text' && 'value' in node) chunks.push(node.value);
  }
  return chunks.join('');
}

function closest(element: Element, predicate: Predicate): Element | undefined {
  let current: Node | null = element;
  while (current && isElement(current)) {
    if (predicate(current)) return current;
    current = current.parentNode;
  }
  return undefined;
}

function text(value: string | undefined): string | null {
  const normalized = value?.replace(/\s+/g, ' ').trim();
  return normalized || null;
}

function normalizePerson(input: {
  source: WantedSource;
  rawId: string;
  name: string;
  image?: string | null;
  sourceUrl: string;
  country?: string | null;
  status?: string | null;
  description?: string | null;
  originalData: unknown;
}): WantedPerson {
  const classification: PersonClassification = input.status?.toLowerCase().includes('arrest') || input.status?.toLowerCase().includes('captur')
    ? 'CAPTURED'
    : 'WANTED_CRIMINAL';
  const image = input.image || `https://placehold.co/300x400.png?text=${encodeURIComponent(input.name)}`;

  return {
    id: `${input.source}-${input.rawId}`,
    rawId: input.rawId,
    source: input.source,
    name: input.name,
    images: [image],
    thumbnailUrl: image,
    details: input.description,
    nationality: input.country ? [input.country] : null,
    possibleCountries: input.country ? [input.country] : null,
    originalData: input.originalData,
    detailsUrl: `/person/${input.source}/${encodeURIComponent(input.rawId)}`,
    sourceUrl: input.sourceUrl,
    classification,
    caseTypeDescription: input.status || 'Wanted person',
    status: input.status || undefined,
  };
}

function descendantField(root: Node, wrapperClass: string, fieldClass: string): string | null {
  for (const wrapper of matching(root, el => hasClass(el, wrapperClass))) {
    const field = first(wrapper, el => hasClass(el, fieldClass));
    if (field) return text(textContent(field));
  }
  return null;
}

function fieldValue(document: Node, fieldName: string): string | null {
  return descendantField(document, `field--name-${fieldName}`, 'field__item');
}

export function enrichEuPerson(person: WantedPerson, html: string): WantedPerson {
  const document = parse(html);
  const nationality = fieldValue(document, 'field-nationality');
  const crime = fieldValue(document, 'field-crime');
  const dateOfBirth = fieldValue(document, 'field-date-of-birth');
  const gender = fieldValue(document, 'field-gender');
  const height = fieldValue(document, 'field-approximate-height');
  const eyeColor = fieldValue(document, 'field-eye-colour');
  const image = text(attr(first(document, el => el.tagName === 'meta' && attr(el, 'property') === 'og:image'), 'content')) || person.thumbnailUrl;

  return {
    ...person,
    images: image ? [image] : person.images,
    thumbnailUrl: image,
    sex: gender,
    dateOfBirth,
    height,
    eyeColor,
    nationality: nationality ? [nationality] : person.nationality,
    possibleCountries: nationality ? [nationality] : person.possibleCountries,
    charges: crime ? crime.split(/\s{2,}/).map(value => value.trim()).filter(Boolean) : person.charges,
    originalData: { ...((person.originalData && typeof person.originalData === 'object') ? person.originalData : {}), gender, height, eyeColor, dateOfBirth, nationality, crime },
  };
}

export function parseEuList(html: string): WantedPerson[] {
  const document = parse(html);
  const records: WantedPerson[] = [];
  for (const row of matching(document, el => hasClass(el, 'views-row'))) {
    const field = (name: string) => descendantField(row, `views-field-${name}`, 'field-content');
    const rawId = field('nid');
    const name = field('title');
    const path = field('view-node');
    if (!rawId || !name || !path || name.toLowerCase() === 'arrested') continue;

    const image = field('field-picture');
    const country = field('field-enfast-country');
    const status = field('field-status');
    records.push(normalizePerson({
      source: 'eu-most-wanted',
      rawId,
      name,
      image: image ? new URL(image, EU_BASE_URL).toString() : null,
      sourceUrl: new URL(path, EU_BASE_URL).toString(),
      country,
      status,
      originalData: { rawId, name, path, image, country, status },
    }));
  }
  return records;
}

export function parseMjspList(html: string): WantedPerson[] {
  const document = parse(html);
  const records: WantedPerson[] = [];
  for (const link of matching(document, el => {
    const href = attr(el, 'href');
    return el.tagName === 'a' && !!href && href.includes('/lista-de-procurados/') && href.endsWith('/view');
  })) {
    const sourceUrl = new URL(attr(link, 'href') || '', 'https://www.gov.br').toString();
    const name = text(textContent(link))?.split(/\s{2,}/)[0];
    if (!name) continue;
    const rawId = sourceUrl.split('/').slice(-2, -1)[0];
    const image = attr(first(closest(link, el => el.tagName === 'div' && hasClass(el, 'imagem')), el => el.tagName === 'img'), 'src') ||
      attr(first(closest(link, el => el.tagName === 'div'), el => el.tagName === 'img'), 'src');
    const date = text(textContent(link))?.match(/\d{2}\/\d{2}\/\d{4}/)?.[0] || null;
    records.push(normalizePerson({
      source: 'mjsp-captura',
      rawId,
      name,
      image: image ? new URL(image, sourceUrl).toString() : null,
      sourceUrl,
      country: 'Brasil',
      status: 'Wanted',
      description: date ? `Projeto Captura - publicado em ${date}` : 'Projeto Captura',
      originalData: { rawId, name, sourceUrl, image, date },
    }));
  }
  return records;
}
