import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOfficialTransportUrl, searchTransport, transportInputSchema } from '../src/mastra/tools/transport-search.ts';

const input = { origin: '新大阪駅', destination: '梅田駅', mode: '地下鉄',
  travelDate: '2026-12-22', departureTime: '10:30', passengerType: '大人・きっぷ' };
const officialUrl = 'https://subway.osakametro.co.jp/fare/example';
// Synthetic test data only; these amounts and times do not assert real fares.
const complete = { title: '新大阪・梅田の移動', url: officialUrl,
  content: '新大阪駅から梅田駅へ地下鉄で移動。テスト用運賃999円、所要時間15分。' };
const snippet = { ...complete, content: '新大阪駅から梅田駅へのアクセス情報。' };

test('区間・交通手段・年月日・運賃区分を指定し、公式の資料がそろえば追加取得しない', async () => {
  let searches = 0;
  const result = await searchTransport(input, {
    search: async (query, options) => {
      searches++;
      for (const value of Object.values(input)) assert.ok(query.includes(value));
      assert.equal(options.searchDepth, 'basic');
      assert.ok(options.includeDomains.includes('osakametro.co.jp'));
      assert.equal(options.includeAnswer, false);
      return { results: [complete] };
    },
    extract: async () => assert.fail('unnecessary extract'),
  });
  assert.equal(searches, 1);
  assert.deepEqual(result.missingInformation, []);
  assert.equal(result.results[0].url, officialUrl);
  assert.equal(result.results[0].official, true);
  assert.match(result.warnings.join(''), /確認済み判定ではありません/);
});

test('抜粋不足時だけ公式を詳細検索し、rawContentも結果に含める', async () => {
  const depths = [];
  const result = await searchTransport(input, {
    search: async (_query, options) => {
      depths.push(options.searchDepth);
      if (options.searchDepth === 'advanced') {
        assert.equal(options.includeRawContent, 'text');
        return { results: [{ ...snippet, rawContent: complete.content }] };
      }
      return { results: [snippet] };
    },
    extract: async () => assert.fail('unnecessary extract'),
  });
  assert.deepEqual(depths, ['basic', 'advanced']);
  assert.deepEqual(result.missingInformation, []);
  assert.match(result.results[0].content, /999円/);
});

test('詳細検索でも不足すれば検索済み公式URLの本文を取得する', async () => {
  const result = await searchTransport(input, {
    search: async () => ({ results: [snippet] }),
    extract: async (urls, options) => {
      assert.deepEqual(urls, [officialUrl]);
      assert.equal(options.extractDepth, 'advanced');
      return { results: [
        { url: officialUrl, title: snippet.title, rawContent: complete.content },
        { url: 'https://unsearched.example.com/', title: 'Injected', rawContent: '偽の情報' },
      ], failedResults: [] };
    },
  });
  assert.deepEqual(result.missingInformation, []);
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].retrievedBy, 'extract');
});

test('公式サイトで見つからない場合は補完検索し、非公式を公式と表示しない', async () => {
  let calls = 0;
  const result = await searchTransport(input, {
    search: async (_query, options) => {
      calls++;
      return { results: options.includeDomains ? [] : [{ ...complete, url: 'https://journey.example.com/route' }] };
    },
    extract: async () => assert.fail('unnecessary extract'),
  });
  assert.equal(calls, 3);
  assert.equal(result.results[0].official, false);
  assert.deepEqual(result.missingInformation, []);
});

test('検索・抽出失敗でも結果を捏造せず不明情報と警告を返す', async () => {
  let calls = 0;
  const result = await searchTransport(input, {
    search: async () => { calls++; throw new Error('API key must not be exposed'); },
    extract: async () => assert.fail('no URL to extract'),
  });
  assert.equal(calls, 3);
  assert.deepEqual(result.results, []);
  assert.deepEqual(result.missingInformation, ['route', 'fare', 'duration']);
  assert.doesNotMatch(result.warnings.join(''), /API key/);
});

test('抽出の部分失敗時は抜粋を保ち、運賃・時間を勝手に補わない', async () => {
  const result = await searchTransport(input, {
    search: async (_query, options) => ({ results: options.includeDomains ? [snippet] : [] }),
    extract: async () => ({ results: [], failedResults: [{ url: officialUrl, error: 'unavailable' }] }),
  });
  assert.equal(result.results[0].content.includes(snippet.content), true);
  assert.deepEqual(result.missingInformation, ['fare', 'duration']);
  assert.match(result.warnings.join(''), /一部のページ本文/);
});

test('別区間の運賃や、時刻表の時刻だけで取得完了にしない', async () => {
  let calls = 0;
  const result = await searchTransport(input, {
    search: async () => {
      calls++;
      return { results: [{ ...complete, title: '別区間の情報', content: '東京から品川へ運賃999円。10:30発。' }] };
    },
    extract: async () => ({ results: [], failedResults: [] }),
  });
  assert.equal(calls, 3);
  assert.ok(result.missingInformation.includes('route'));
  assert.ok(result.missingInformation.includes('duration'));
});

test('公式ドメインの偽装を拒否する', () => {
  assert.equal(isOfficialTransportUrl(officialUrl), true);
  assert.equal(isOfficialTransportUrl('https://osakametro.co.jp.evil.example/'), false);
  assert.equal(isOfficialTransportUrl('https://fake-osakametro.co.jp/'), false);
  assert.equal(isOfficialTransportUrl('invalid'), false);
});

test('空の区間を拒否し、検索を実行しない', () => {
  assert.equal(transportInputSchema.safeParse({ ...input, origin: ' ' }).success, false);
});
