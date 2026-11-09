/* =========================================================
   mock.js · 原型唯一的模拟数据源
   说明：所有页面均从这里取数；后续接后端时只需替换 api.js 内部实现
   ========================================================= */
const DB = {
  user: {
    id: "u_lin",
    name: "林深",
    role: "个人工作者",
    plan: "Solo · 本地优先",
    joined: "2026-03-12",
    avatarText: "林"
  },

  /* 可用模型 */
  models: [
    { id: "deepseek-v4-flash", name: "DeepSeek V4 Flash", short: "DeepSeek V4", provider: "DS", color: "#3D6BDA", note: "默认 · 快速验证" },
    { id: "gpt-5", name: "GPT-5", short: "GPT-5", provider: "GP", color: "#10A37F", note: "长文推理" },
    { id: "claude-4-5-sonnet", name: "Claude 4.5 Sonnet", short: "Claude 4.5", provider: "CL", color: "#C15F3C", note: "严谨写作" },
    { id: "gemini-2-5-pro", name: "Gemini 2.5 Pro", short: "Gemini 2.5", provider: "GM", color: "#4285F4", note: "多模态" },
    { id: "qwen3-max", name: "Qwen3 Max", short: "Qwen3", provider: "QW", color: "#6B4DE6", note: "中文语料" }
  ],

  /* 智能体（Agent） */
  agents: [
    { id: "explorer", name: "项目开罐器", icon: "i-lightbulb", color: "#7A5AE0", note: "把模糊想法拆成可调研的问题" },
    { id: "researcher", name: "调研员", icon: "i-compass", color: "#3D6BDA", note: "联网检索并整理资料" },
    { id: "critic", name: "批判者", icon: "i-eye", color: "#D2543C", note: "从反方视角挑刺，验证结论" },
    { id: "analyst", name: "商业分析师", icon: "i-chart", color: "#2D9B6C", note: "市场、竞品与盈利测算" },
    { id: "writer", name: "写作者", icon: "i-edit", color: "#8B6B2E", note: "把过程整理成可交付成果" }
  ],

  skills: [
    { id: "web", name: "联网搜索", icon: "i-globe" },
    { id: "deep", name: "深度调研", icon: "i-compass" },
    { id: "compare", name: "竞品对比", icon: "i-layers" },
    { id: "sticker", name: "表情包", icon: "i-sparkles" },
    { id: "mindmap", name: "思维导图", icon: "i-branch" }
  ],

  quickPrompts: [
    { icon: "i-map", title: "规划一张调研地图", sub: "从一个问题出发，铺开分支" },
    { icon: "i-layers", title: "比较两个设计方案", sub: "让多个 Agent 互相挑刺" },
    { icon: "i-folder", title: "整理你的研究资料", sub: "归档为可导出的成果" },
    { icon: "i-sparkles", title: "随机打开一个想法", sub: "从旧对话里找回灵感" }
  ],

  stickers: ["🐣", "🥚", "🍳", "🫠", "😵‍💫", "🤔", "🎉", "🫡", "🫥", "😼", "🔍", "🧠", "✨", "🫧", "🍞"],

  /* 联网检索的模拟结果 */
  webSources: [
    { id: "w1", domain: "cnki.net", fav: "知", color: "#B03A2E", title: "明清屯田制度与闽西客家聚落的形成", snippet: "屯田、卫所与宗族组织共同塑造了闽西土楼的聚居边界，形成“制度—宗族—空间”的耦合关系。", reading: true },
    { id: "w2", domain: "douban.com", fav: "豆", color: "#2E7D32", title: "福建土楼：被误读的“东方城堡”", snippet: "土楼的防御性常被过度强调，实际上其朝向、门位与祠堂布局更多服从于宗族礼制与风水观念。", reading: true },
    { id: "w3", domain: "zhihu.com", fav: "知", color: "#1769AA", title: "为什么土楼要建成圆形？一个建筑人类学的解释", snippet: "圆形并非唯一形制，方楼、五凤楼同样普遍；形制差异与地形、宗族规模及防御需求相关。", reading: false },
    { id: "w4", domain: "cnki.net", fav: "CN", color: "#B03A2E", title: "南靖田螺坑土楼群的聚落形态研究", snippet: "以田螺坑“四菜一汤”为例，讨论地形约束下的聚落选址与宗族分房逻辑。", reading: false },
    { id: "w5", domain: "wikipedia.org", fav: "W", color: "#5C6B73", title: "Fujian Tulou · 世界文化遗产", snippet: "福建土楼于 2008 年列入世界遗产名录，包含 46 座建筑，跨越 10 至 20 世纪。", reading: false },
    { id: "w6", domain: "thepaper.cn", fav: "湃", color: "#C0392B", title: "土楼之后：乡村社区如何在旅游中被重新组织", snippet: "旅游开发改变了土楼的居住功能，也重塑了村民与宗族、土地之间的关系。", reading: false }
  ],

  usage: {
    today: { rounds: 18, results: 3, tokens: 128400, streak: 6 },
    delta: { rounds: 12, results: 1, tokens: 8, streak: 0 },
    week: [
      { day: "11/02", label: "周日", rounds: 9, results: 1, tokens: 51200 },
      { day: "11/03", label: "周一", rounds: 14, results: 2, tokens: 74200 },
      { day: "11/04", label: "周二", rounds: 7, results: 0, tokens: 38600 },
      { day: "11/05", label: "周三", rounds: 21, results: 4, tokens: 156800 },
      { day: "11/06", label: "周四", rounds: 12, results: 1, tokens: 89400 },
      { day: "11/07", label: "周五", rounds: 16, results: 2, tokens: 108600 },
      { day: "11/08", label: "今天", rounds: 18, results: 3, tokens: 128400 }
    ],
    activities: [
      { icon: "i-sparkles", tone: "violet", title: "「项目开罐器」拆解了 3 条研究主线", sub: "地图类调研 · 研究问题拆解", time: "刚刚" },
      { icon: "i-file", tone: "green", title: "生成了成果《福建土楼：土地制度与聚落形态》", sub: "调研文档 · 4,280 字", time: "12 分钟前" },
      { icon: "i-globe", tone: "blue", title: "联网检索命中 6 个来源，读取 4 篇", sub: "关键词：土楼 土地制度 宗族", time: "26 分钟前" },
      { icon: "i-branch", tone: "violet", title: "从「土地制度与聚落形态」创建了分支", sub: "地图类调研 · 白板", time: "48 分钟前" },
      { icon: "i-check", tone: "green", title: "「批判者」完成了一次反方验证", sub: "竞品结论可信度 · 中高", time: "1 小时前" }
    ]
  },

  notifications: [
    { id: "n1", icon: "i-check", title: "调研任务完成", desc: "「竞品扫描」已生成成果，可在成果库查看。", time: "刚刚", unread: true },
    { id: "n2", icon: "i-sparkles", title: "批判者 Agent 有新回复", desc: "对「先有蛋」的价值主张提出了 3 点质疑。", time: "8 分钟前", unread: true },
    { id: "n3", icon: "i-lock", title: "本地快照已保存", desc: "全部对话与白板数据保存在本机，未上传云端。", time: "20 分钟前", unread: false },
    { id: "n4", icon: "i-globe", title: "网页读取完成", desc: "AI 已完成 4 个网页的实时读取。", time: "26 分钟前", unread: false }
  ],

  updates: [
    { version: "v0.9.4", date: "2026-11-06", title: "白板分支与成果文件夹", desc: "支持从任意节点创建分支，成果自动归档为文件夹。" },
    { version: "v0.9.2", date: "2026-10-28", title: "本地优先存储", desc: "对话、白板与成果全部写入本机，支持导出快照。" },
    { version: "v0.9.0", date: "2026-10-15", title: "多 Agent 协作", desc: "可同时调用多个模型与智能体，对比同一问题的不同答案。" }
  ],

  projects: [
    {
      id: "p1",
      name: "地图类调研",
      desc: "从土地研究到聚落传统",
      icon: "i-map",
      updated: "刚刚",
      board: { view: null, cards: [], links: [] },
      chats: [],
      results: []
    },
    {
      id: "p2",
      name: "AI 唠嗑平台",
      desc: "agent 人格实验与玩法",
      icon: "i-message",
      updated: "昨天",
      board: { view: null, cards: [], links: [] },
      chats: [],
      results: []
    },
    {
      id: "p3",
      name: "旅行灵感库",
      desc: "城市漫游与路线收集",
      icon: "i-compass",
      updated: "10/30",
      board: { view: null, cards: [], links: [] },
      chats: [],
      results: []
    }
  ]
};

/* ---------------- 项目 1：地图类调研 · 白板 ---------------- */
(function seedProjectOne() {
  const p = DB.projects[0];

  p.board.cards = [
    {
      id: "c1", type: "chat", x: 40, y: 148, w: 212, mini: true, expand: 0,
      kicker: "对话集", title: "从土地研究到聚落传统",
      desc: "探索地方文化区与社区生活的联系。",
      meta: { rounds: 4, branches: 2 },
      model: "deepseek-v4-flash",
      messages: [
        { role: "user", text: "我想从土地研究切入，理解聚落传统是怎么被塑造出来的。", time: "09:42" },
        { role: "ai", text: "可以先把「土地」拆成三层：**制度层**（屯田、赋税、地权）、**组织层**（宗族、房派）、**空间层**（选址、朝向、边界）。三者叠在一起，才解释得通聚落的形态。", time: "09:42" },
        { role: "user", text: "那地方文化区在这个框架里是什么位置？", time: "09:44" },
        { role: "ai", text: "文化区更像一层「解释性滤镜」：同样的制度在不同文化区会落成不同的空间。建议把文化区当作对照变量，而不是起点。", time: "09:44" }
      ]
    },
    {
      id: "c2", type: "agent", x: 300, y: 118, w: 252, expand: 1, selected: true,
      agent: "explorer",
      kicker: "项目开罐器",
      title: "研究问题拆解",
      desc: "从土地制度、聚落形态与地方记忆三个维度展开，梳理典型聚落及其对现阶段设定的影响。",
      tags: [{ text: "进行中", tone: "live" }],
      meta: { rounds: 4, branches: 2 },
      model: "deepseek-v4-flash",
      excerpt: {
        hidden: { from: "土地制度", to: "聚落形态", count: 6 },
        marked: "文化区是解释性滤镜，不是起点。",
        branchTitles: ["龙岩客家土楼呢？", "把宗族单独拆出来"]
      },
      messages: [
        { role: "user", text: "我想研究福建土楼背后，土地制度、宗族结构与聚落形态之间的关系。", time: "09:46" },
        {
          role: "ai",
          text: "先给一个可验证的入口：**从「制度—宗族—空间」三段式出发**，把土楼看成一套被制度约束、由宗族组织、最终落在空间上的解决方案。\n\n- 制度：明清屯田与卫所如何改变闽西的地权结构\n- 宗族：分房逻辑如何决定土楼的朝向与门位\n- 空间：方楼、圆楼、五凤楼的形制差异对应什么约束",
          steps: [
            { icon: "i-globe", label: "联网检索「福建土楼 土地制度 宗族」", detail: "命中 6 个网页", done: true },
            { icon: "i-compass", label: "读取 4 篇文献与 2 份田野笔记", detail: "约 1.8 万字", done: true },
            { icon: "i-branch", label: "归纳出 3 条研究主线", detail: "制度 / 宗族 / 空间", done: true }
          ],
          sources: ["w1", "w2", "w4"],
          sticker: "🔍",
          model: "deepseek-v4-flash",
          time: "09:47"
        },
        { role: "user", text: "如果范围缩小到南靖和永定，应该先拆哪几个研究问题？", time: "09:51" },
        {
          role: "ai",
          text: "建议按「可验证性」排序：\n\n1. **南靖田螺坑**：地形约束下的聚落选址，最容易做空间分析。\n2. **永定洪坑**：宗族分房与土楼朝向的对应关系，需要族谱与口述史。\n3. **两地对照**：同一制度在不同地形下的空间差异，适合做成对照表。\n\n我先把这三条写成新的分支，方便你分别验证。",
          time: "09:52"
        }
      ]
    },
    {
      id: "c3", type: "user", x: 612, y: 108, w: 250, expand: 0,
      kicker: "用户",
      title: "土地制度与聚落形态",
      desc: "用户想了解福建土楼背后的土地制度、宗族结构与聚落形态之间的关系，希望先从明清时期看起。",
      tags: [{ text: "好的", tone: "user" }],
      meta: { rounds: 1, branches: 0 },
      model: "deepseek-v4-flash",
      messages: [
        { role: "user", text: "先从明清时期的屯田制度看起，重点关注闽西。", time: "09:53" }
      ]
    },
    {
      id: "c4", type: "agent", x: 912, y: 88, w: 250, expand: 0,
      agent: "explorer",
      kicker: "项目开罐器",
      title: "研究问题拆解",
      desc: "用户想了解闽西客家土楼的土地制度演变，典型聚落及其对当代乡村社区发展的影响。",
      tags: [{ text: "DeepSeek V4", tone: "blue" }, { text: "已归档", tone: "" }],
      meta: { rounds: 3, branches: 1 },
      model: "deepseek-v4-flash",
      messages: [
        { role: "user", text: "再把当代乡村社区的影响补进来。", time: "09:55" },
        { role: "ai", text: "可以加一条「遗产化」线索：土楼从居住空间变成遗产空间之后，宗族组织与土地关系被重新组织，这会直接影响今天的社区结构。", time: "09:56" }
      ]
    },
    {
      id: "c5", type: "passage", x: 40, y: 428, w: 212, mini: true, expand: 0,
      kicker: "对话片段", title: "从土地研究到聚落传统",
      desc: "用制度、宗族、空间三层框架解释聚落形态，文化区作为对照变量。",
      meta: { rounds: 4, branches: 2 }, model: "deepseek-v4-flash",
      messages: [
        { role: "user", text: "把刚才的三层框架压缩成一句话。", time: "10:02" },
        { role: "ai", text: "制度定边界，宗族定秩序，空间把两者固化下来。", time: "10:02" }
      ]
    },
    {
      id: "c6", type: "passage", x: 300, y: 428, w: 252, expand: 1,
      kicker: "对话片段", title: "土地制度与聚落形态",
      desc: "用一句话把土地制度、聚落形态与地方记忆串起来，先做一个可验证的假设。",
      tags: [{ text: "已标记", tone: "user" }],
      meta: { rounds: 4, branches: 2 }, model: "deepseek-v4-flash",
      excerpt: {
        hidden: { from: "屯田", to: "祠堂", count: 5 },
        marked: "假设：宗族分房逻辑比地形更决定土楼朝向。",
        branchTitles: ["反方：地形优先"]
      },
      messages: [
        { role: "user", text: "给我一个能被证伪的假设。", time: "10:05" },
        { role: "ai", text: "**假设：在闽西土楼中，宗族分房逻辑比地形约束更能解释土楼朝向的差异。** 如果抽样 20 座土楼后发现朝向与地形高度相关、与房派分布无关，则假设被证伪。", time: "10:06" }
      ]
    },
    {
      id: "c7", type: "result", x: 612, y: 428, w: 250, expand: 0,
      kicker: "成果", title: "福建土楼海村传统研究",
      desc: "从制度、宗族与空间三层框架出发，梳理闽西土楼的聚落形态与当代社区影响。",
      meta: { rounds: 0, branches: 0 }, model: "deepseek-v4-flash",
      result: { type: "调研文档", refId: "r1", cover: "landscape", words: 4280, updated: "12 分钟前" },
      messages: []
    },
    {
      id: "c8", type: "folder", x: 912, y: 428, w: 250, expand: 0,
      kicker: "成果文件夹", title: "福建土楼 · 成果集",
      desc: "本项目的 3 份成果已归档，可一键导出为 Markdown 或 PDF。",
      meta: { rounds: 0, branches: 0 }, model: "deepseek-v4-flash",
      folder: { count: 3, items: ["调研文档 · 福建土楼", "竞品报告 · 可视化协作", "IDEA · 对话树工作台"] },
      messages: []
    },
    {
      id: "c9", type: "note", x: 40, y: 690, w: 212, expand: 0,
      kicker: "便签", title: "下一步",
      desc: "补一组南靖田螺坑的田野笔记，重点看宗族祠堂与土楼朝向的关系。",
      meta: { rounds: 0, branches: 0 }, model: "deepseek-v4-flash",
      messages: []
    },
    {
      id: "c10", type: "chat", x: 912, y: 690, w: 250, expand: 0,
      kicker: "对话片段", title: "龙岩客家土楼呢？",
      desc: "分支：如果换到龙岩，宗族结构与地形约束的权重会怎么变化？",
      tags: [{ text: "分支", tone: "blue" }],
      meta: { rounds: 2, branches: 0 }, model: "deepseek-v4-flash",
      messages: [
        { role: "user", text: "如果换到龙岩，结论会变吗？", time: "10:12" },
        { role: "ai", text: "龙岩的客家土楼更强调防御与宗族聚居，地形约束的权重更高。假设需要加一个地域限定。", time: "10:13" }
      ]
    }
  ];

  p.board.links = [
    { id: "l1", from: "c1", to: "c2" },
    { id: "l2", from: "c2", to: "c3" },
    { id: "l3", from: "c3", to: "c4" },
    { id: "l4", from: "c2", to: "c6" },
    { id: "l5", from: "c5", to: "c6" },
    { id: "l6", from: "c6", to: "c7" },
    { id: "l7", from: "c7", to: "c8" },
    { id: "l8", from: "c6", to: "c10" }
  ];

  p.results = [
    {
      id: "r1", type: "调研文档", title: "福建土楼：土地制度与聚落形态",
      summary: "以「制度—宗族—空间」三层框架，解释闽西土楼聚落形态的形成机制，并给出三个可验证的研究假设。",
      words: 4280, updated: "12 分钟前", starred: true, cover: "landscape", sourceCard: "c7",
      body: `# 福建土楼：土地制度与聚落形态

## 一、问题从哪来
福建土楼常被当作「防御性建筑」来讲，但防御只能解释外墙，解释不了朝向、门位与祠堂的位置。真正决定聚落形态的，是土地制度与宗族组织共同构成的约束。

## 二、三层框架
- **制度层**：明清屯田、卫所与赋税制度改变了闽西的地权结构，使宗族成为土地的实际组织者。
- **组织层**：宗族分房逻辑决定了谁住在哪一侧、门开向哪里、祠堂放在什么位置。
- **空间层**：方楼、圆楼、五凤楼的形制差异，是前两层约束在地形上的具体解。

## 三、三个可验证的假设
1. 在闽西土楼中，宗族分房逻辑比地形约束更能解释土楼朝向差异。
2. 南靖田螺坑的聚落选址主要由地形约束决定，宗族因素次之。
3. 土楼从居住空间转为遗产空间后，宗族组织对空间的决定权显著下降。

## 四、下一步
补一组南靖田螺坑的田野笔记，重点记录祠堂位置、门位朝向与房派分布，用 20 座土楼做一次对照。

> 结论：土楼不是一种建筑样式，而是一套被制度与宗族共同写进空间的解决方案。`
    },
    {
      id: "r2", type: "竞品报告", title: "可视化 AI 协作平台竞品扫描",
      summary: "对比 Lovart、flowith、CherryStudio、Heptabase 的交互模式，找出「对话树 + 白板」的空白地带。",
      words: 3120, updated: "昨天", starred: false, cover: "abstract", sourceCard: null,
      body: `# 可视化 AI 协作平台竞品扫描

## 样本
- Lovart / flowith：云端可视化工作流，偏图像与视频生成。
- CherryStudio：本地模型中转站，支持对话分支，但可视化交互弱。
- Heptabase：面向已有文档的知识整理，不负责从对话中发现新内容。

## 结论
四类产品分别覆盖了「生成」「调用」「整理」，但都缺少一个以**对话树**为骨架、可自由拖拽编辑的项目前期工作台。

## 机会点
1. 用白板承载对话，而不是用列表承载对话。
2. 让成果从卡片中被「框选生成」，而不是事后手动整理。
3. 本地优先，解决关键提问被上传云端的顾虑。`
    },
    {
      id: "r3", type: "痛点观察", title: "个人研究者的「对话找回」难题",
      summary: "访谈 6 位个人工作者后发现：真正的痛点不是找不到答案，而是找不到当初为什么这样问。",
      words: 1860, updated: "10/30", starred: false, cover: "portrait", sourceCard: null,
      body: `# 个人研究者的「对话找回」难题

## 观察
6 位访谈对象中，有 5 位表示「记得 AI 给过答案，但想不起当时为什么问」。

## 三个典型场景
- 开题阶段发散出 20 多个方向，两周后只剩结论，没有思路。
- 同一问题换模型验证，对话散落在不同窗口。
- 想把过程交给团队，只能重新写一遍报告。

## 启示
找回的不是消息，而是**思路的路径**。因此产品必须以可视化节点而不是聊天列表来组织对话。`
    },
    {
      id: "r4", type: "IDEA", title: "以对话树为骨架的项目工作台",
      summary: "把每一次提问变成白板上的一个节点，分支、标记、框选、生成成果，形成可回顾的调研路径。",
      words: 980, updated: "10/28", starred: false, cover: "grid", sourceCard: null,
      body: `# 以对话树为骨架的项目工作台

## 一句话
让 AI 对话像思维导图一样生长，让成果像便签一样被拖出来。

## 关键交互
- 从任意节点创建分支，而不是覆盖上下文。
- 框选多张卡片，交给另一个模型做交叉验证。
- 选中卡片，一键生成调研文档、竞品报告、痛点观察或 IDEA。

## 价值
快速发散、快速验证、快速找回。`
    },
    {
      id: "r5", type: "PPT", title: "先有蛋 · 产品概念提案",
      summary: "面向团队评审的 12 页概念提案：问题、方案、交互演示与商业假设。",
      words: 1240, updated: "10/26", starred: true, cover: "dark", sourceCard: null,
      body: `# 先有蛋 · 产品概念提案

## 01 问题
对话太长、产出太散、思路找不回。

## 02 方案
AI 对话 + 无限白板 + 本地存储。

## 03 演示
从一句话开始，长出一张调研地图。

## 04 商业假设
个人工作者订阅 + 团队协作席位 + 本地部署版本。`
    }
  ];

  p.chats = [
    { id: "h1", cardId: "c2", title: "研究问题拆解", preview: "从土地制度、聚落形态与地方记忆三个维度展开…", model: "deepseek-v4-flash", rounds: 4, branches: 2, updated: "刚刚", group: "今天" },
    { id: "h2", cardId: "c1", title: "从土地研究到聚落传统", preview: "制度定边界，宗族定秩序，空间把两者固化下来。", model: "deepseek-v4-flash", rounds: 4, branches: 2, updated: "12 分钟前", group: "今天" },
    { id: "h3", cardId: "c10", title: "龙岩客家土楼呢？", preview: "如果换到龙岩，宗族结构与地形约束的权重会怎么变化？", model: "deepseek-v4-flash", rounds: 2, branches: 0, updated: "48 分钟前", group: "今天" },
    { id: "h4", cardId: null, title: "竞品对比：flowith vs heptabase", preview: "两者分别解决「生成」与「整理」，中间缺一个「发现」层。", model: "claude-4-5-sonnet", rounds: 16, branches: 3, updated: "昨天 21:04", group: "更早" },
    { id: "h5", cardId: null, title: "土楼田野笔记整理", preview: "把 12 条口述史整理成可引用的三级编码。", model: "qwen3-max", rounds: 6, branches: 1, updated: "昨天 15:38", group: "更早" },
    { id: "h6", cardId: null, title: "用 GPT-5 反向验证假设", preview: "如果宗族优先，那么朝向应该与房派分布显著相关。", model: "gpt-5", rounds: 9, branches: 0, updated: "10/30", group: "更早" }
  ];
})();

/* ---------------- 项目 2 / 3：轻量示例 ---------------- */
(function seedOtherProjects() {
  const p2 = DB.projects[1];
  p2.board.cards = [
    {
      id: "b1", type: "agent", x: 120, y: 140, w: 252, expand: 0, agent: "critic",
      kicker: "批判者", title: "这个玩法会不会太快腻？",
      desc: "从留存视角挑战「AI 唠嗑平台」的核心假设，并给出三个可测试的反例。",
      tags: [{ text: "进行中", tone: "live" }], meta: { rounds: 3, branches: 1 }, model: "gpt-5",
      messages: [
        { role: "user", text: "帮我从留存角度挑刺。", time: "昨天" },
        { role: "ai", text: "最大的风险不是不好玩，而是**好玩的成本太高**：每次都要重新配置 agent。留存的关键是把一次好玩的配置沉淀成可复用的模板。", time: "昨天" }
      ]
    },
    {
      id: "b2", type: "passage", x: 440, y: 170, w: 250, expand: 0,
      kicker: "对话片段", title: "让 Agent 组一辈子乐队",
      desc: "两个模型扮演不同角色，在同一块白板上互相接话，用户只负责搭台。",
      meta: { rounds: 6, branches: 2 }, model: "claude-4-5-sonnet",
      messages: []
    }
  ];
  p2.board.links = [{ id: "bl1", from: "b1", to: "b2" }];
  p2.results = [
    { id: "b_r1", type: "IDEA", title: "Agent 人格卡与乐队模板", summary: "把角色、语气、技能封装成可分享的人格卡。", words: 640, updated: "昨天", starred: false, cover: "grid", body: "# Agent 人格卡\n\n把角色、语气、技能封装成可分享的卡片。" }
  ];
  p2.chats = [
    { id: "b_h1", cardId: "b1", title: "这个玩法会不会太快腻？", preview: "最大的风险不是不好玩，而是好玩的成本太高。", model: "gpt-5", rounds: 3, branches: 1, updated: "昨天", group: "昨天" }
  ];

  const p3 = DB.projects[2];
  p3.board.cards = [
    {
      id: "t1", type: "note", x: 160, y: 160, w: 220, expand: 0,
      kicker: "便签", title: "城市漫游清单",
      desc: "泉州：开元寺—西街—蟳埔村；漳州：古城—埭美古村。",
      meta: { rounds: 0, branches: 0 }, model: "qwen3-max", messages: []
    }
  ];
  p3.board.links = [];
  p3.results = [];
  p3.chats = [];
})();
