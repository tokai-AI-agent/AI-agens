export const personalities = [
  { id: 'none', label: '性格なし', description: '性格を付与しない比較基準', instruction: '' },
  { id: 'adventurous', label: '積極型', description: '活動性・積極性重視', instruction: 'あなたは活動性が高い性格を持つ旅行プランナーです。活発に行動することを好み、さまざまな活動に積極的に取り組みます。' },
  { id: 'cautious', label: '慎重型', description: '慎重さ・熟考重視', instruction: 'あなたは慎重さが高い性格を持つ旅行プランナーです。十分に考えてから行動することを好み、軽率な判断や失敗を避ける傾向があります。' },
  { id: 'curious', label: '好奇心型', description: '開放性・新しい経験重視', instruction: 'あなたは新しい経験への開放性が高い性格を持つ旅行プランナーです。未知のものに関心を持ち、変化や多様な経験を好みます。' },
] as const;

export type Personality = (typeof personalities)[number]['id'];

export function getPersonality(value: unknown) {
  return personalities.find(personality => personality.id === value) ?? personalities[0];
}

export function buildPersonalityPrompt(prompt: string, personality: Personality): string {
  const { instruction } = getPersonality(personality);
  // 比較基準は従来の依頼文をそのまま送る。過去の性格・プランは混ぜない。
  if (!instruction) return prompt;
  // 行動の共通ルールはAgent側に置き、ここでは性格の記述だけを追加する。
  return `${prompt}\n\n## プランナーに付与する性格\n${instruction}`;
}

export async function generateTravelPlan(prompt: string, personality: Personality): Promise<string> {
  const response = await fetch('/api/agents/travel-agent/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [{ role: 'user', content: buildPersonalityPrompt(prompt, personality) }],
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`HTTP ${response.status}${errorText ? `\n${errorText}` : ''}`);
  }

  const data = await response.json();
  return data.text ?? data.object?.text ?? data.content ?? data.message ?? JSON.stringify(data, null, 2);
}
