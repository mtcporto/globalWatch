import { enrichEuPerson, parseEuList, parseMjspList, EU_BASE_URL } from './sources-parser';
import { getCachedRecord, getCachedRecords, saveRecords } from './db';
import type { WantedPerson, WantedSource } from './types';

const MJSP_BASE_URL = 'https://www.gov.br/mj/pt-br/assuntos/sua-seguranca/seguranca-publica/operacoes-integradas/projeto-captura/lista-de-procurados';
const SOURCE_TTL_MS = 12 * 60 * 60 * 1000;

async function fetchHtml(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: { Accept: 'text/html,application/xhtml+xml' },
      next: { revalidate: 43200 },
    });
    if (!response.ok) {
      console.error(`[sources] ${url} returned ${response.status}`);
      return null;
    }
    return response.text();
  } catch (error) {
    console.error(`[sources] Failed to fetch ${url}`, error);
    return null;
  }
}

function isFresh(records: { updatedAt: number }[]): boolean {
  const newest = records.reduce((latest, record) => Math.max(latest, record.updatedAt), 0);
  return records.length > 0 && Date.now() - newest < SOURCE_TTL_MS;
}

export async function getEuMostWantedData(): Promise<WantedPerson[]> {
  const cached = await getCachedRecords<WantedPerson>('eu-most-wanted');
  if (isFresh(cached)) return cached.map(record => record.payload);
  const html = await fetchHtml(EU_BASE_URL);
  const records = html ? parseEuList(html) : [];
  if (records.length > 0) await saveRecords('eu-most-wanted', records);
  return records;
}

export async function getMjspCapturaData(): Promise<WantedPerson[]> {
  const cached = await getCachedRecords<WantedPerson>('mjsp-captura');
  if (isFresh(cached)) return cached.map(record => record.payload);
  const records: WantedPerson[] = [];
  for (let offset = 0; offset <= 300; offset += 15) {
    const html = await fetchHtml(offset ? `${MJSP_BASE_URL}?b_start:int=${offset}` : MJSP_BASE_URL);
    const pageRecords = html ? parseMjspList(html) : [];
    if (pageRecords.length === 0) break;
    records.push(...pageRecords);
    if (pageRecords.length < 15) break;
  }
  const unique = Array.from(new Map(records.map(record => [record.id, record])).values());
  if (unique.length > 0) await saveRecords('mjsp-captura', unique);
  return unique;
}

export async function getPersonFromSource(source: WantedSource, rawId: string): Promise<WantedPerson | null> {
  if (source === 'eu-most-wanted' || source === 'mjsp-captura') {
    const cached = await getCachedRecord<WantedPerson>(source, rawId);
    const records = cached
      ? [cached.payload]
      : (source === 'eu-most-wanted' ? await getEuMostWantedData() : await getMjspCapturaData());
    const person = records.find(record => record.rawId === rawId) || null;
    if (!person) return null;

    if (source === 'eu-most-wanted') {
      const originalData = person.originalData && typeof person.originalData === 'object'
        ? person.originalData as { path?: string }
        : {};
      const sourceUrl = person.sourceUrl || (originalData.path ? new URL(originalData.path, EU_BASE_URL).toString() : null);
      if (sourceUrl) {
        const html = await fetchHtml(sourceUrl);
        if (html) {
          const enrichedPerson = enrichEuPerson({ ...person, sourceUrl }, html);
          await saveRecords(source, [enrichedPerson]);
          return enrichedPerson;
        }
      }
    }

    return person;
  }
  return null;
}
