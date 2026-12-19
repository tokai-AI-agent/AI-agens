import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPersonalityPrompt, generateTravelPlan, getPersonality, personalities } from '../frontend/src/lib/travel-agent.ts';

const prompt = '東京駅発着・京都1泊2日・成人1人・予算60000円。追加要望：昼食は和食。';

test('4条件を順に切り替えても、共通条件を保ち、他の性格を混入させずAPIに送る', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ text: '旅行プラン' }), { status: 200 });
  });
  for (const personality of [...personalities, personalities[0]]) {
    assert.equal(await generateTravelPlan(prompt, personality.id), '旅行プラン');
    const { url, body } = requests.at(-1);
    assert.equal(url, '/api/agents/travel-agent/generate');
    assert.deepEqual(Object.keys(body), ['messages']);
    assert.equal(body.messages.length, 1);
    assert.equal(body.messages[0].role, 'user');
    const content = body.messages[0].content;
    assert.ok(content.startsWith(prompt));
    if (personality.id === 'none') assert.equal(content, prompt);
    else assert.equal(content, `${prompt}\n\n## プランナーに付与する性格\n${personality.instruction}`);
    for (const other of personalities.filter(other => other.id !== personality.id && other.instruction)) {
      assert.ok(!content.includes(other.instruction));
    }
  }
});

test('旧保存データは性格なしとして復元できる', () => {
  assert.equal(getPersonality(undefined).id, 'none');
  assert.equal(getPersonality('cautious').id, 'cautious');
  assert.equal(buildPersonalityPrompt(prompt, 'none'), prompt);
});

test('APIが失敗した場合は生成成功と扱わず、元のエラーを返す', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'provider unavailable' }), { status: 500 }));
  await assert.rejects(generateTravelPlan(prompt, 'adventurous'), /HTTP 500[\s\S]*provider unavailable/);
});
