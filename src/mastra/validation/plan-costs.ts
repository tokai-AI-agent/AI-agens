import { z } from 'zod';

export const costPatchSchema = z.object({
  patches: z.array(z.object({
    line: z.number().int().nonnegative(),
    cost: z.string().trim().min(1).max(120),
    purchasePlan: z.enum(['purchase-budget', 'no-purchase', 'unknown', 'not-shopping']),
  })),
});
type CostPatch = z.infer<typeof costPatchSchema>['patches'][number];
export type CostIssue = { line: number; text: string; reason: 'missing-cost' | 'ambiguous-shopping' };
const rowPattern = /^\s*-\s*\d{1,2}:\d{2}\s*[-–]/u;
const shoppingPattern = /ショッピング|買い物|お土産|土産|購入枠|購入予算/u;
const noPurchasePattern = /購入(?:予定)?\s*[:：]?\s*なし|見て回るだけ|ウィンドウショッピング/u;
const unknownPurchasePattern = /購入予定[：:]\s*不明|購入額不明|購入有無不明/u;
const costFieldPattern = /^費用\s*[:：]\s*(.*)$/u;

function costValue(line: string) {
  for (const part of line.split(/\s+\/\s+/u).slice(1)) {
    const match = part.trim().match(costFieldPattern);
    if (match) return match[1].trim();
  }
  return '';
}

export function findCostIssues(text: string): CostIssue[] {
  return text.split('\n').flatMap<CostIssue>((text, line) => {
    if (!rowPattern.test(text)) return [];
    const cost = costValue(text);
    if (!cost) return [{ line, text, reason: 'missing-cost' as const }];
    if (shoppingPattern.test(text)) {
      const zero = /^0\s*円/u.test(cost);
      const knownPlan = (noPurchasePattern.test(text) && zero) ||
        (/購入枠|購入予算/u.test(text) && /[1-9][\d,]*\s*円/u.test(cost)) ||
        (unknownPurchasePattern.test(text) && /^不明/u.test(cost));
      if (!knownPlan) return [{ line, text, reason: 'ambiguous-shopping' as const }];
    }
    return [];
  });
}

function setCost(line: string, cost: string): string {
  const parts = line.split(/\s+\/\s+/u);
  let replaced = false;
  const changed = parts.map((part, index) => {
    if (index === 0 || !costFieldPattern.test(part.trim())) return part;
    if (replaced) return '';
    replaced = true;
    return `費用：${cost}`;
  }).filter(Boolean);
  if (!replaced) changed.push(`費用：${cost}`);
  return changed.join(' / ');
}

function applyPatch(line: string, patch: CostPatch): string | null {
  // Only allow a cost field; model output cannot add rows, metadata, or URLs here.
  if (!/^(?:不明|\d[\d,]*[ \t]*円)$/u.test(patch.cost)) return null;
  const shopping = shoppingPattern.test(line);
  if (!shopping) return patch.purchasePlan === 'not-shopping' ? setCost(line, patch.cost) : null;
  if (patch.purchasePlan === 'no-purchase' && /^0\s*円/u.test(patch.cost)) {
    // Do not turn an unspecified purchase into a new zero-cost decision during repair.
    return noPurchasePattern.test(line) ? `${setCost(line, '0円')} / 購入予定なし` : null;
  }
  if (patch.purchasePlan === 'purchase-budget' && /[1-9][\d,]*\s*円/u.test(patch.cost)) {
    // A repair may reuse an existing purchase allowance, but may not invent a new one.
    const amount = patch.cost.match(/\d[\d,]*/u)?.[0].replaceAll(',', '');
    if (!/購入枠|購入予算/u.test(line) || !line.replaceAll(',', '').includes(`${amount}円`)) return null;
    return setCost(line, `${patch.cost}（購入枠）`);
  }
  return patch.purchasePlan === 'unknown' && patch.cost === '不明'
    ? `${setCost(line, '不明')} / 購入予定：不明` : null;
}

export async function completePlanCosts(
  originalText: string,
  repair: (issues: CostIssue[]) => Promise<{ patches: CostPatch[] }>,
) {
  const originalIssues = findCostIssues(originalText);
  const lines = originalText.split('\n');
  let repairResponse: z.infer<typeof costPatchSchema> | null = null;
  let repairFailed = false;
  const modelCorrections: { line: number; before: string; after: string }[] = [];
  if (originalIssues.length) {
    try {
      repairResponse = costPatchSchema.parse(await repair(originalIssues));
      for (const issue of originalIssues) {
        const patches = repairResponse.patches.filter(patch => patch.line === issue.line);
        if (patches.length !== 1) continue;
        const after = applyPatch(lines[issue.line], patches[0]);
        if (after && !findCostIssues(after).length) {
          modelCorrections.push({ line: issue.line, before: lines[issue.line], after });
          lines[issue.line] = after;
        }
      }
    } catch { repairFailed = true; }
  }
  const remainingIssues = findCostIssues(lines.join('\n'));
  const fallbackCorrections = remainingIssues.map(issue => {
    const before = lines[issue.line];
    const after = setCost(before, '不明') + (shoppingPattern.test(before) ? ' / 購入予定：不明' : '');
    lines[issue.line] = after;
    return { line: issue.line, before, after, reason: issue.reason };
  });
  const hasUnconfirmedCosts = originalIssues.some(issue => /^不明/u.test(costValue(lines[issue.line])));
  const summaryCorrections: { line: number; before: string; after: string }[] = [];
  if (hasUnconfirmedCosts) {
    let inCostSummary = false;
    for (let index = 0; index < lines.length; index++) {
      const before = lines[index];
      if (/^##\s/u.test(before)) inCostSummary = /^##\s*費用内訳/u.test(before);
      if (inCostSummary && /^\s*-\s*.*(?:合計|総額).*[:：]/u.test(before)) {
        const after = before.replace(/[:：].*$/u, '：未確定（費用不明の項目があります）');
        summaryCorrections.push({ line: index, before, after });
        lines[index] = after;
      }
    }
  }
  const rowFormatRecognized = originalText.split('\n').some(line => rowPattern.test(line));
  const warning = !rowFormatRecognized
    ? '## 費用に関する未確認事項\n行程の形式を読み取れないため、費用欄を確認できませんでした。\n\n'
    : hasUnconfirmedCosts
      ? '## 費用に関する未確認事項\n一部の行程の費用・購入予定を確認できないため「不明」と表示しています。旅行総額が予算内に収まるかは未確認です。\n\n' : '';
  return { text: warning + lines.join('\n'), originalText, originalIssues, repairResponse,
    repairFailed, modelCorrections, fallbackCorrections, summaryCorrections, rowFormatRecognized };
}
