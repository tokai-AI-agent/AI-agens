import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completePlanCosts, findCostIssues } from '../src/mastra/validation/plan-costs.ts';

const shopping = '- 11:30 - 観光：梅田エリアの散策とショッピング / 終了：13:30 / 種別：観光';
const activity = '- 10:00 - 美術館：作品を鑑賞 / 終了：11:00 / 種別：観光';

test('画面例の費用欄の欠落と、曖昧な0円の買い物を検出する', () => {
  assert.equal(findCostIssues(shopping)[0].reason, 'missing-cost');
  assert.equal(findCostIssues(shopping + ' / 費用：0円')[0].reason, 'ambiguous-shopping');
  assert.equal(findCostIssues(activity + ' / 費用： / 住所：東京')[0].reason, 'missing-cost');
});

test('購入枠・購入なし・購入額不明の区別を認める', () => {
  for (const line of [
    shopping + ' / 費用：2,000円（購入枠）',
    shopping + ' / 費用：0円 / 購入予定なし',
    shopping + ' / 費用：不明 / 購入予定：不明',
    activity + ' / 費用：500円',
  ]) assert.deepEqual(findCostIssues(line), []);
});

test('費用がそろっている場合は修正を呼ばず、元出力を変更しない', async () => {
  const original = activity + ' / 費用：500円';
  const result = await completePlanCosts(original, async () => assert.fail('unexpected repair'));
  assert.equal(result.text, original);
  assert.equal(result.originalText, original);
  assert.deepEqual(result.originalIssues, []);
});

test('AI修正は指定された行の費用だけに適用し、元データと別に記録する', async () => {
  const original = `## モデルプラン\n${activity}\n${activity} / 費用：800円`;
  let calls = 0;
  const result = await completePlanCosts(original, async issues => {
    calls++;
    assert.equal(issues[0].line, 1);
    return { patches: [
      { line: 1, cost: '500円', purchasePlan: 'not-shopping' },
      { line: 2, cost: '0円', purchasePlan: 'not-shopping' },
    ] };
  });
  assert.equal(calls, 1);
  assert.equal(result.originalText, original);
  assert.equal(result.modelCorrections.length, 1);
  assert.match(result.text, /費用：500円/);
  assert.match(result.text, /費用：800円/);
  assert.equal(result.fallbackCorrections.length, 0);
});

test('修正失敗時は費用不明を補い、購入の有無を勝手に決めない', async () => {
  const result = await completePlanCosts(shopping, async () => { throw new Error('unavailable'); });
  assert.equal(result.repairFailed, true);
  assert.equal(result.originalText, shopping);
  assert.match(result.text, /費用：不明/);
  assert.match(result.text, /購入予定：不明/);
  assert.doesNotMatch(result.text, /費用：0円/);
  assert.equal(result.fallbackCorrections.length, 1);
  assert.equal(result.fallbackCorrections[0].before, shopping);
});

test('修正が空・重複・不正形式の場合も費用不明で補う', async () => {
  for (const patches of [[],
    [{ line: 0, cost: '500円', purchasePlan: 'not-shopping' }, { line: 0, cost: '800円', purchasePlan: 'not-shopping' }],
    [{ line: 0, cost: '0円 / 別行動を追加', purchasePlan: 'not-shopping' }],
    [{ line: 0, cost: '500\n円', purchasePlan: 'not-shopping' }],
  ]) {
    const result = await completePlanCosts(activity, async () => ({ patches }));
    assert.match(result.text, /費用：不明/);
    assert.equal(result.fallbackCorrections.length, 1);
  }
});

test('曖昧な買い物を、修正で購入なしや新しい購入枠に勝手に変えない', async () => {
  for (const patch of [
    { line: 0, cost: '0円', purchasePlan: 'no-purchase' },
    { line: 0, cost: '2000円', purchasePlan: 'purchase-budget' },
  ]) {
    const result = await completePlanCosts(shopping, async () => ({ patches: [patch] }));
    assert.match(result.text, /費用：不明/);
    assert.equal(result.modelCorrections.length, 0);
  }
});

test('もともと購入なし・購入枠が明示されていれば、その内容で費用欄を補える', async () => {
  const browse = await completePlanCosts(shopping + ' / 購入予定なし', async () => ({
    patches: [{ line: 0, cost: '0円', purchasePlan: 'no-purchase' }],
  }));
  assert.match(browse.text, /費用：0円/);
  const budget = await completePlanCosts(shopping + '（購入枠：2,000円まで）', async () => ({
    patches: [{ line: 0, cost: '2000円', purchasePlan: 'purchase-budget' }],
  }));
  assert.match(budget.text, /費用：2000円（購入枠）/);
});

test('費用不明を補った場合は総額を確定表示せず、その変更も別に残す', async () => {
  const original = `${activity}\n## 費用内訳\n- 合計：10000円\n## 参考にした情報\n- サイト名`;
  const result = await completePlanCosts(original, async () => ({ patches: [] }));
  assert.match(result.text, /合計：未確定/);
  assert.match(result.text, /予算内に収まるかは未確認/);
  assert.equal(result.originalText, original);
  assert.equal(result.summaryCorrections.length, 1);
  assert.match(result.text, /- サイト名/);
});

test('行程形式を認識できない場合は検査済みとせず警告する', async () => {
  const result = await completePlanCosts('形式の異なる旅行プラン', async () => assert.fail('unexpected repair'));
  assert.equal(result.rowFormatRecognized, false);
  assert.match(result.text, /費用欄を確認できませんでした/);
});

test('乗車券購入をお土産ショッピングと取り違えない', () => {
  assert.deepEqual(findCostIssues('- 10:00 - 乗車券購入：券売機を利用 / 終了：10:05 / 種別：移動 / 費用：500円'), []);
});
