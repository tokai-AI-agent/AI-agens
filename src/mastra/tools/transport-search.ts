import { createTool } from '@mastra/core/tools';
import { tavily } from '@tavily/core';
import { z } from 'zod';

// A priority list, not a complete list of Japanese transport operators.
export const officialTransportDomains = [
  'osakametro.co.jp', 'westjr.co.jp', 'jr-central.co.jp', 'jreast.co.jp',
  'jrkyushu.co.jp', 'jrhokkaido.co.jp', 'jr-shikoku.co.jp',
  'tokyometro.jp', 'kotsu.metro.tokyo.jp', 'hankyu.co.jp', 'hanshin.co.jp',
  'kintetsu.co.jp', 'nankai.co.jp', 'keihan.co.jp', 'odakyu.jp',
  'tokyu.co.jp', 'keio.co.jp', 'keikyu.co.jp', 'tobu.co.jp', 'seiburailway.jp',
];

export const transportInputSchema = z.object({
  origin: z.string().trim().min(1).max(100).describe('この移動区間の出発地・駅名'),
  destination: z.string().trim().min(1).max(100).describe('この移動区間の到着地・駅名'),
  mode: z.string().trim().min(1).max(80).describe('地下鉄・JR・新幹線・徒歩など、今回使う交通手段'),
  travelDate: z.string().trim().min(1).max(60).describe('利用する年月日。未指定なら「未指定」'),
  departureTime: z.string().trim().max(40).optional().describe('利用予定の出発時刻。未指定なら省略'),
  passengerType: z.string().trim().min(1).max(80).default('大人').describe('検索する運賃区分。大人・子ども・IC・きっぷなど'),
});

const sourceSchema = z.object({
  title: z.string(), url: z.string().url(), content: z.string(),
  official: z.boolean(),
  retrievedBy: z.enum(['basic', 'advanced', 'extract']),
  mentionsRoute: z.boolean(), mentionsFare: z.boolean(), mentionsDuration: z.boolean(),
});
export const transportOutputSchema = z.object({
  origin: z.string(), destination: z.string(), mode: z.string(), travelDate: z.string(),
  retrievedAt: z.string(),
  missingInformation: z.array(z.enum(['route', 'fare', 'duration'])),
  results: z.array(sourceSchema), warnings: z.array(z.string()),
});
type TransportInput = z.infer<typeof transportInputSchema>;
type Source = z.infer<typeof sourceSchema>;
type SearchClient = Pick<ReturnType<typeof tavily>, 'search' | 'extract'>;

export function isOfficialTransportUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return officialTransportDomains.some(domain => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch { return false; }
}

function usableUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      !url.hostname.includes(':') && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/u.test(url.hostname) &&
      url.hostname.includes('.') && !url.hostname.endsWith('.local');
  } catch { return false; }
}

function flags(content: string, input: TransportInput) {
  const normalize = (value: string) => value.normalize('NFKC').replace(/\s/gu, '').replace(/駅$/u, '');
  const normalized = normalize(content);
  const normalizedText = content.normalize('NFKC');
  return {
    mentionsRoute: normalized.includes(normalize(input.origin)) && normalized.includes(normalize(input.destination)),
    mentionsFare: /(?:\d[\d,]*\s*円|[¥￥]\s*\d|無料|運賃不要)/u.test(normalizedText),
    mentionsDuration: /\d+\s*(?:時間|分)/u.test(normalizedText),
  };
}

export async function searchTransport(inputValue: TransportInput, client: SearchClient) {
  const input = transportInputSchema.parse(inputValue);
  const sources = new Map<string, Source>();
  const warnings: string[] = [];
  const query = `${input.origin} から ${input.destination} ${input.mode} ${input.passengerType} 運賃 所要時間 ${input.travelDate} ${input.departureTime ?? ''}`;
  const missing = (rows: Source[] = [...sources.values()]) => {
    // These flags only guide further retrieval; the model must still check the route and fare conditions.
    const routeRows = rows.filter(source => source.mentionsRoute);
    return (['route', 'fare', 'duration'] as const).filter(field =>
      field === 'route' ? !routeRows.length :
        !routeRows.some(source => field === 'fare' ? source.mentionsFare : source.mentionsDuration));
  };
  const add = (title: string, url: string, content: string, retrievedBy: Source['retrievedBy']) => {
    if (!usableUrl(url) || !content.trim()) return;
    const previous = sources.get(url);
    const combined = previous && !content.includes(previous.content) ? `${content}\n${previous.content}` : content;
    const bounded = combined.slice(0, 14000);
    sources.set(url, { title: title || previous?.title || url, url, content: bounded,
      official: isOfficialTransportUrl(url), retrievedBy,
      ...flags(`${title}\n${bounded}`, input) });
  };
  const search = async (depth: 'basic' | 'advanced', officialOnly: boolean) => {
    try {
      const response = await client.search(query + (officialOnly ? ' 公式' : ''), {
        searchDepth: depth, maxResults: 5, includeAnswer: false, includeImages: false,
        ...(officialOnly ? { includeDomains: officialTransportDomains } : {}),
        ...(depth === 'advanced' ? { includeRawContent: 'text' as const, chunksPerSource: 3 } : {}),
        timeout: 25,
      });
      for (const source of response.results) {
        add(source.title, source.url, [source.content, source.rawContent].filter(Boolean).join('\n'), depth);
      }
    } catch {
      warnings.push(`${officialOnly ? '公式サイト優先' : '補完'}の${depth}検索に失敗しました。`);
    }
  };
  const extract = async (officialOnly: boolean) => {
    const urls = [...sources.values()]
      .filter(source => source.official === officialOnly)
      .sort((a, b) => Number(b.mentionsRoute) - Number(a.mentionsRoute))
      .slice(0, 2).map(source => source.url);
    if (!urls.length) return;
    try {
      const response = await client.extract(urls, {
        extractDepth: 'advanced', format: 'text', timeout: 25,
        query, chunksPerSource: 5,
      });
      for (const source of response.results) {
        // Accept extracted text only for URLs actually returned by this request's search.
        if (urls.includes(source.url)) add(source.title ?? '', source.url, source.rawContent, 'extract');
      }
      if (response.failedResults.length) warnings.push('一部のページ本文を取得できませんでした。検索結果の抜粋を保持しています。');
    } catch { warnings.push('ページ本文の取得に失敗しました。検索結果の抜粋を保持しています。'); }
  };

  await search('basic', true);
  if (missing().length) await search('advanced', true);
  if (missing().length) await extract(true);
  if (missing().length) {
    await search('advanced', false);
    if (missing().length) await extract(false);
  }
  const relevance = (source: Source) => Number(source.mentionsRoute) * 4 +
    Number(source.mentionsFare) + Number(source.mentionsDuration);
  const results = [...sources.values()].sort((a, b) => relevance(b) - relevance(a) ||
    Number(b.official) - Number(a.official)).slice(0, 8);
  warnings.push('運賃・時間への言及検出は確認済み判定ではありません。対象区間・路線・料金区分・適用日を本文で照合し、不足情報は不明にしてください。');
  return transportOutputSchema.parse({
    origin: input.origin, destination: input.destination, mode: input.mode, travelDate: input.travelDate,
    retrievedAt: new Date().toISOString(), results, missingInformation: missing(results), warnings,
  });
}

export const transportSearchTool = createTool({
  id: 'transport-search',
  description: '移動区間ごとにTavilyで運賃・所要時間を検索します。公式交通事業者サイトを優先し、不足時だけ詳細検索・本文取得を行い、出典URLと資料を返します。電車・地下鉄・新幹線などの区間ごとに使ってください。',
  inputSchema: transportInputSchema,
  outputSchema: transportOutputSchema,
  execute: async input => searchTransport(input, tavily({ apiKey: process.env.TAVILY_API_KEY! })),
});
