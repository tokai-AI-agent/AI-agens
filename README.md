# 旅行プラン提案AIエージェント

[Mastra](https://mastra.ai/) + [Ollama](https://ollama.com/) + [Tavily](https://tavily.com/) を使った旅行プラン提案AIエージェントのプロトタイプです。

ユーザーが旅行先や条件を入力すると、TavilyでWeb検索を行い、取得した情報をもとに旅行プランをMarkdown形式で提案します。

## 構成

```
src/mastra/
├── index.ts                    # Mastra インスタンス
├── agents/
│   └── travel-agent.ts         # 旅行プラン提案エージェント
└── tools/
    └── tavily-search.ts        # Tavily Web検索ツール
```

## 前提条件

- Node.js 22.13.0 以上
- Ollama がローカルで起動していること
- Tavily API キーを取得済みであること

## セットアップ

### 1. Ollama のセットアップ

Ollama をインストールして `llama3.2:3b` モデルを取得します。

```bash
# Ollama インストール後、モデルを取得
ollama pull llama3.2:3b

# Ollama を起動（別ターミナルで）
ollama serve
```

### 2. Tavily API キーの取得

1. [https://app.tavily.com](https://app.tavily.com) にアクセスしてアカウントを作成
2. API キーをコピー

### 3. 環境変数の設定

```bash
# .env.example をコピーして .env を作成
cp .env.example .env
```

`.env` を開いて `TAVILY_API_KEY` に取得したキーを設定します：

```env
TAVILY_API_KEY=tvly-あなたのAPIキー
OLLAMA_BASE_URL=http://localhost:11434
```

### 4. 依存パッケージのインストール

```bash
npm install
```

## 起動方法

### カスタムUIを使う場合

ターミナルを2つ開き、APIサーバーとフロントエンドを両方起動します。

```bash
# ターミナル1: Mastra API
npm run dev:api
```

```bash
# ターミナル2: React/Vite UI
npm run dev:frontend
```

ブラウザで [http://localhost:5173](http://localhost:5173) を開くと、条件を先に入力できる旅行プラン作成UIが表示されます。

### 性格を切り替えて比較する

カスタムUI上部の「エージェントの性格」で、性格なし・冒険型・慎重型・好奇心型を選択します。
旅行条件を入力し、「○○で生成」を押すと選んだ性格でプランを作成します。
切り替えるだけでは再生成されず、旅行条件と表示中のプランを保持します。
比較したい結果は「プランを保存」で保存してください。性格も一緒に保存・復元します。

性格は各生成リクエストの依頼文に追加します。性格なしでは従来の依頼文をそのまま送ります。
過去のプランや性格は次の生成リクエストには含めません。
Web検索の結果は試行ごとに変わるため、性格以外の情報まで完全に同一になるわけではありません。

送信内容のテスト:

```bash
node --test tests/travel-personality.test.mjs
```

### 交通情報の検索

交通情報は `transport-search` ツールで、出発地・到着地・交通手段・利用日・運賃区分を指定し、区間ごとにTavilyで調べます。公式交通事業者のサイトを優先し、情報が不足するときだけ詳細検索・本文取得を行います。公式で不足する場合は一般の検索結果でも補完します。観光情報の検索には従来の `tavily-search` を使います。

1区間あたり検索は最大3回、本文取得は最大2回（各2ページ）です。結果には出典URL・取得日時・公式サイトかどうか・不足項目を含めます。対応する公式ドメインの優先リストは `src/mastra/tools/transport-search.ts` にあります。

金額・時間への言及検出は追加取得を判断するためのもので、正確性の保証ではありません。エージェントは対象区間・料金区分・適用日を照合してから行程に反映し、確認できない費用や所要時間は「不明」とします。動的な乗換検索ページなど、本文を取得できない場合もあります。追加取得に応じてTavilyの利用量と生成時間が増えます。

```bash
node --test tests/transport-search.test.mjs tests/travel-personality.test.mjs
```

### 費用欄の記載漏れと買い物の扱い

カスタムUIは `POST /travel/generate` を使用します。生成後、モデルプランの各行（`- HH:MM - ...`）の費用欄と、買い物の購入予定を検査します。購入予定がある場合は購入枠を旅行予算に含め、見て回るだけの場合は購入予定なしと0円、未定の場合は購入予定と費用を不明とする共通指示を適用します。

記載漏れ・曖昧な買い物があれば、AIに1回だけ修正を求めます。訪問先や時間は変えず、対象行の費用・購入予定だけを更新します。修正で新しい購入枠や「購入なし」を勝手に作らないよう制限し、埋まらない費用にはプログラムが「不明」を補います。その場合は旅行総額も未確定と表示します。既存の保存プランでも、費用欄がなければ画面上に「費用：不明（未記載）」を表示します。

生成記録は、サーバーの作業ディレクトリから `data/research/travel-cost-audits.jsonl` に自動保存します。1行1生成で、入力全文、モデル名、共通指示、検索ツール結果、元出力、元の記載漏れ、AI修正、プログラム補完、合計欄の変更、最終表示本文を別々の項目に記録します。行番号は元出力の0始まりです。研究用には元出力と補正後の出力を区別してください。このディレクトリはGit管理対象外です。保存に失敗した場合はAPIがエラーを返します。

これは費用の記載形式の検査であり、料金の正確性・全支出の網羅性・予算内への適合を保証する検証ではありません。Mastra Studioの標準エージェントAPIを直接呼ぶ場合、この検査・記録は通りません。

```bash
node --test tests/plan-costs.test.mjs tests/travel-personality.test.mjs tests/transport-search.test.mjs
```

### Mastra Studioを使う場合

```bash
npm run dev
```

ブラウザで [http://localhost:4111](http://localhost:4111) を開くと **Mastra Studio** が起動します。

## Mastra Studio での使い方

1. ブラウザで `http://localhost:4111` を開く
2. 左メニューから **「旅行プラン提案エージェント」** を選択
3. チャット欄に旅行の希望を入力して送信

### 入力例

```
大阪に行きたいからプランを考えて
```
```
京都に2日間旅行したい
```
```
横浜で日帰り旅行のプランを考えて
```
```
福岡でグルメ中心の旅行プランを考えて
```
```
北海道に家族旅行したい
```

## 出力形式

エージェントは以下のMarkdown形式で旅行プランを提案します：

```markdown
## 旅行プラン概要

- 旅行先：
- 想定日数：
- プランのテーマ：

## おすすめスポット

1. スポット名
   - 特徴：
   - おすすめ理由：

## モデルプラン

### 1日目

- 午前：
- 昼：
- 午後：
- 夜：

## 移動・注意点

-

## 参考にした情報

- （Web検索の参照元URL・サイト名）
```

## 技術スタック

| 役割 | ライブラリ |
|------|-----------|
| AIエージェントフレームワーク | [Mastra](https://mastra.ai/) |
| LLM | [Ollama](https://ollama.com/) `llama3.2:3b` |
| Web検索 | [Tavily](https://tavily.com/) |
| Ollamaプロバイダー | [ollama-ai-provider](https://github.com/sgomez/ollama-ai-provider) |
| ストレージ | LibSQL（ローカルファイル） |
