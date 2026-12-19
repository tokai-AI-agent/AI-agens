import { getPersonality, personalities } from '../lib/travel-agent';
import type { Personality } from '../lib/travel-agent';

type Props = {
  value: Personality;
  generatedPersonality: Personality | null;
  isGenerating: boolean;
  canGenerate: boolean;
  onChange: (personality: Personality) => void;
  onGenerate: () => void;
};

export function PersonalitySelector({ value, generatedPersonality, isGenerating, canGenerate, onChange, onGenerate }: Props) {
  return (
    <section className="personality-selector" aria-labelledby="personality-heading">
      <h2 id="personality-heading">エージェントの性格</h2>
      <p>旅行条件を保ったまま、性格を切り替えてプランを比較できます。</p>
      <div className="personality-options" role="group" aria-label="性格の選択">
        {personalities.map(personality => (
          <button
            key={personality.id}
            type="button"
            className={`personality-option personality-option--${personality.id}`}
            aria-pressed={value === personality.id}
            disabled={isGenerating}
            onClick={() => onChange(personality.id)}
          >
            <strong>{personality.label}</strong>
            <span>{personality.description}</span>
          </button>
        ))}
      </div>
      <div className="personality-footer">
        <p role="status">
          {isGenerating
            ? `「${getPersonality(value).label}」で生成中です。`
            : generatedPersonality !== null
              ? `表示中のプラン：${getPersonality(generatedPersonality).label}。別の性格で生成する前に、比較用のプランを保存できます。`
              : '性格を選択し、旅行条件を入力して生成してください。'}
        </p>
        <button className="personality-generate" type="button" disabled={!canGenerate || isGenerating} onClick={onGenerate}>
          {isGenerating ? '生成中…' : `${getPersonality(value).label}で生成`}
        </button>
      </div>
    </section>
  );
}
