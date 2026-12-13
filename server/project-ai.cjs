"use strict";

const createCodexRoutes = require("./codexHarness/index.cjs");
const { BusinessProjectStore } = require("./codexHarness/business-project-store.cjs");

// The official project/link audit verified this exact root for eggist测试联动.
const verifiedWorkCwd = "D:/1 Codex/Test";

module.exports = function createProjectAiRoutes({ dataDir, workCwd = verifiedWorkCwd, now, ...options }) {
  const business = new BusinessProjectStore({ dataDir, workCwd, now });
  const routes = createCodexRoutes({ ...options, projects: business, business, prefix: "/workspace/ai/" });
  return { ...routes, ownsThread: threadId => business.ownsThread(threadId) };
};
