import { Agent } from '@mastra/core/agent';
import { google } from '@ai-sdk/google';
import { tavilySearchTool } from '../tools/tavily-search';
import { transportSearchTool } from '../tools/transport-search';
import {
  commonTravelInstructions,
  liveSearchInstructions,
} from './travel-instructions';

// 性格によってモデルを変更しない。
const model = google('gemini-3.1-flash-lite');

export const travelAgent = new Agent({
  id: 'travel-agent',
  name: '旅行プラン提案エージェント',
  instructions: `${commonTravelInstructions}\n\n${liveSearchInstructions}`,
  model,
  tools: { tavilySearchTool, transportSearchTool },
  defaultOptions: { maxSteps: 12 },
});
