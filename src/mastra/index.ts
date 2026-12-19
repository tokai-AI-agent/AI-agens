import { Mastra } from '@mastra/core/mastra';
import { LibSQLStore } from '@mastra/libsql';
import { Memory } from '@mastra/memory';
import { travelAgent } from './agents/travel-agent';
import { transportSearchTool } from './tools/transport-search';
import { costCheckedTravelRoute } from './routes/travel-plan';

const storage = new LibSQLStore({
  id: 'travel-storage',
  url: 'file:./mastra.db',
});

export const mastra = new Mastra({
  agents: { travelAgent },
  tools: { transportSearchTool },
  server: { apiRoutes: [costCheckedTravelRoute] },
  storage,
  memory: {
    default: new Memory({ storage }),
  },
});
